#!/usr/bin/env bash
# Proves the app image checks the database's certificate in full (sslmode=verify-full), as on AWS RDS:
#
#   1. The image carries Amazon's RDS certificate bundle, Node loads it at start, and it holds the Mumbai
#      (ap-south-1) root certificates.
#   2. Against a Postgres that only speaks SSL, with a certificate from a throwaway authority for the name "pgtls":
#      a. the app's /api/health answers ok when that authority is given (NODE_EXTRA_CA_CERTS, as the RDS bundle is);
#      b. it refuses when only the RDS bundle is trusted (unknown authority), and
#      c. it refuses when the name doesn't match (reached as "pgalias"): so the check is real, not just "SSL on".
#   3. The tools image (setup:fresh, psql) connects with verify-full too.
#
#   IMAGE=erpone:ci TOOLS_IMAGE=erpone-tools:ci scripts/ssl-check.sh      (GitHub Actions: .github/workflows/docker-s3.yml)
#
# Needs Docker and openssl. Every key and password is made up here and thrown away.
set -euo pipefail

IMAGE="${IMAGE:-erpone:ci}"
TOOLS_IMAGE="${TOOLS_IMAGE:-erpone-tools:ci}"
NET="sslcheck-$$"
WORK="$(mktemp -d)"
PG="pgtls-$$"
APP="sslapp-$$"

fail() {
  echo "FAIL: $*" >&2
  [[ "${GITHUB_ACTIONS:-}" == true ]] && echo "::error title=ssl-check::$*"
  docker logs --tail 20 "$PG" 2>&1 | sed 's/^/  postgres: /' >&2 || true
  exit 1
}
cleanup() {
  docker rm -f "$APP" "$PG" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

echo "1/3 The RDS certificate bundle in $IMAGE"
docker run --rm "$IMAGE" node -e '
  const tls = require("node:tls"), { X509Certificate } = require("node:crypto"), fs = require("node:fs");
  const file = process.env.NODE_EXTRA_CA_CERTS;
  if (!file) { console.error("NODE_EXTRA_CA_CERTS is not set"); process.exit(1); }
  const pems = fs.readFileSync(file, "utf8").match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
  const mumbai = pems.map((p) => new X509Certificate(p).subject).filter((s) => s.includes("ap-south-1"));
  // Node 22.15+ can list what it actually loaded; older Node only reads the file.
  const loaded = typeof tls.getCACertificates === "function" ? tls.getCACertificates("extra").length : pems.length;
  console.log(`  ${pems.length} certificates in the bundle, ${loaded} loaded by Node, ${mumbai.length} for ap-south-1`);
  if (pems.length < 50 || loaded < pems.length || mumbai.length < 1) process.exit(1);
' || fail "the RDS certificate bundle is missing, unreadable or has no ap-south-1 certificate"

echo "2/3 A Postgres that only speaks SSL, with a certificate for the name pgtls"
cd "$WORK"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=ERPOne SSL check CA" -keyout ca.key -out ca.pem 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=pgtls" -keyout server.key -out server.csr 2>/dev/null
printf 'subjectAltName=DNS:pgtls\n' > san.ext
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 1 -extfile san.ext -out server.crt 2>/dev/null
chmod 644 ca.pem server.crt server.key
password="$(openssl rand -hex 16)"
[[ "${GITHUB_ACTIONS:-}" == true ]] && echo "::add-mask::$password"

docker network create "$NET" >/dev/null
# Postgres wants its key owned by itself and private: copy it in at start. hostssl only: plain connections are refused.
docker run -d --name "$PG" --network "$NET" --network-alias pgtls --network-alias pgalias \
  -e POSTGRES_PASSWORD="$password" -v "$WORK:/src:ro" --entrypoint bash postgres:16 -c '
    mkdir -p /certs && cp /src/server.crt /src/server.key /certs/ && chown postgres /certs/* && chmod 600 /certs/server.key
    printf "local all all trust\nhostssl all all all scram-sha-256\n" > /tmp/pg_hba.conf && chown postgres /tmp/pg_hba.conf
    exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/certs/server.crt -c ssl_key_file=/certs/server.key -c hba_file=/tmp/pg_hba.conf' >/dev/null
for _ in $(seq 1 60); do
  docker exec "$PG" pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$PG" pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1 || fail "the SSL test database didn't start"

# health <name> <host> <extra CA file in the container, or "" for the image's own RDS bundle> -> prints the HTTP code
health() {
  local host="$2" ca="$3" env_file="$WORK/app.env"
  umask 077
  {
    echo "DATABASE_URL=postgres://postgres:${password}@${host}:5432/postgres?sslmode=verify-full"
    echo "AUTH_SECRET=$(openssl rand -hex 32)"
    echo "CRON_SECRET=$(openssl rand -hex 16)"
    echo "APP_ENV=local"
    [[ -n "$ca" ]] && echo "NODE_EXTRA_CA_CERTS=$ca"
  } > "$env_file"
  docker rm -f "$APP" >/dev/null 2>&1 || true
  docker run -d --name "$APP" --network "$NET" --env-file "$env_file" -v "$WORK/ca.pem:/check/ca.pem:ro" "$IMAGE" >/dev/null
  rm -f "$env_file"
  local code=000
  for _ in $(seq 1 60); do
    code="$(docker exec "$APP" node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>console.log(r.status),()=>console.log('000'))" 2>/dev/null || echo 000)"
    [[ "$code" == 200 || "$code" == 503 ]] && break
    sleep 1
  done
  echo "$code"
}

code="$(health right pgtls /check/ca.pem)"
echo "  a. trusted authority, right name: health $code (want 200)"
[[ "$code" == 200 ]] || { docker logs --tail 20 "$APP" >&2 || true; fail "verify-full didn't connect with the right authority and name (health $code)"; }

code="$(health rds-only pgtls "")"
echo "  b. only the RDS bundle trusted:   health $code (want 503)"
[[ "$code" == 503 ]] || fail "the app connected although the database's authority isn't trusted (health $code)"

code="$(health wrong-name pgalias /check/ca.pem)"
echo "  c. trusted authority, wrong name: health $code (want 503)"
[[ "$code" == 503 ]] || fail "the app connected although the certificate's name doesn't match (health $code)"

echo "3/3 The tools image (psql and npm scripts) with verify-full"
docker run --rm --network "$NET" -e PGPASSWORD="$password" -e PGSSLROOTCERT=/check/ca.pem -v "$WORK/ca.pem:/check/ca.pem:ro" "$TOOLS_IMAGE" \
  psql "host=pgtls user=postgres dbname=postgres sslmode=verify-full" -tAc "select 'psql ssl=' || ssl from pg_stat_ssl where pid = pg_backend_pid()" \
  || fail "psql in the tools image didn't connect with verify-full"
docker run --rm --network "$NET" -e NODE_EXTRA_CA_CERTS=/check/ca.pem -v "$WORK/ca.pem:/check/ca.pem:ro" \
  -e DATABASE_URL="postgres://postgres:${password}@pgtls:5432/postgres?sslmode=verify-full" "$TOOLS_IMAGE" \
  npx tsx -e "import { createPool } from './db/client'; const p = createPool(process.env.DATABASE_URL!, 1); p.query('select ssl from pg_stat_ssl where pid = pg_backend_pid()').then((r) => { console.log('node ssl=' + r.rows[0].ssl); return p.end(); }).catch((e) => { console.error(e.message); process.exit(1); })" \
  || fail "the tools image's Node scripts didn't connect with verify-full"

echo "OK: the database certificate is checked in full (authority and name), and the RDS bundle is in the image."
