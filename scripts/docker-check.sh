#!/usr/bin/env bash
# Builds the ERPOne Docker image, starts it once with throwaway settings, checks it answers, then stops it.
#
#   DATABASE_URL='postgres://…' scripts/docker-check.sh            (or pass the address as the first argument)
#   PORT=3999 PLATFORM=linux/arm64 scripts/docker-check.sh '…'     (optional: another local port, another chip type)
#   SKIP_BUILD=1 IMAGE=erpone:ci scripts/docker-check.sh '…'         (optional: check an image built already, e.g. in CI)
#
# Needs Docker Desktop running. The database address is never printed. Use a test or empty database, not live:
# the check only reads (a "select 1" and the sign-in page), but it is a real connection.
# A database on this Mac (localhost) is reached from inside Docker as host.docker.internal, without SSL; your local
# Postgres must accept connections from Docker (listen_addresses and pg_hba.conf).
# Works on Linux too (GitHub Actions, .github/workflows/docker-s3.yml): there host.docker.internal is added by hand.
set -euo pipefail

cd "$(dirname "$0")/.."
IMAGE="${IMAGE:-erpone:check}"
NAME="erpone-check-$$"
PORT="${PORT:-3999}"
DB_URL="${1:-${DATABASE_URL:-}}"

fail() {
  echo "FAIL: $*" >&2
  # GitHub Actions: also as an error note on the run, readable from its summary (never holds secrets).
  if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
    local note
    note="$(printf '%s\n' "FAIL: $*" "${results[@]}"; docker logs --tail 15 "$NAME" 2>&1 | cut -c1-200)"
    note="${note//'%'/'%25'}"; note="${note//$'\n'/'%0A'}"; note="${note//$'\r'/}"
    echo "::error title=docker-check::${note}"
  fi
  exit 1
}
results=()
say() { echo "$*"; results+=("$*"); }
command -v docker >/dev/null 2>&1 || fail "Docker isn't installed (install Docker Desktop for Mac first)."
docker info >/dev/null 2>&1 || fail "Docker isn't running (open Docker Desktop and wait until it says it's running)."
[[ -n "$DB_URL" ]] || fail "Give a database address: DATABASE_URL='postgres://…' scripts/docker-check.sh"

# Linux (GitHub Actions): the container shares the machine's network, so "localhost" stays as it is.
# Mac (Docker Desktop): a database on this Mac is reached from inside the container as host.docker.internal.
HOST_NET=0
[[ "$(uname -s)" == Linux ]] && HOST_NET=1
if [[ "$DB_URL" =~ @(localhost|127\.0\.0\.1)([:/]) && "$HOST_NET" == 0 ]]; then
  DB_URL="$(printf '%s' "$DB_URL" | sed -E 's/@(localhost|127\.0\.0\.1)([:/])/@host.docker.internal\2/')"
  [[ "$DB_URL" == *sslmode=* ]] || { [[ "$DB_URL" == *\?* ]] && DB_URL="$DB_URL&sslmode=disable" || DB_URL="$DB_URL?sslmode=disable"; }
fi

ENV_FILE="$(mktemp "${TMPDIR:-/tmp}/erpone-check-env.XXXXXX")"
cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  rm -f "$ENV_FILE"
}
trap cleanup EXIT

# Throwaway settings, in a private file (not on the command line, where other programs could see them).
umask 077
{
  echo "DATABASE_URL=$DB_URL"
  echo "AUTH_SECRET=$(openssl rand -hex 32)"
  echo "CRON_SECRET=$(openssl rand -hex 16)"
  echo "APP_ENV=local"
  # With the machine's network the app listens straight on the check's port.
  [[ "$HOST_NET" == 1 ]] && echo "PORT=$PORT"
} > "$ENV_FILE"

if [[ "${SKIP_BUILD:-}" == 1 ]]; then
  echo "1/4 Using the image built already ($IMAGE)."
  docker image inspect "$IMAGE" >/dev/null 2>&1 || fail "there is no image called $IMAGE (build it first, or leave SKIP_BUILD out)."
else
  echo "1/4 Building the image ($IMAGE). The first build takes several minutes…"
  build_args=(build -t "$IMAGE")
  [[ -n "${PLATFORM:-}" ]] && build_args+=(--platform "$PLATFORM")
  docker "${build_args[@]}" . || fail "the image didn't build (see the messages above)."
fi

if [[ "$HOST_NET" == 1 ]]; then
  run_args=(run -d --name "$NAME" --network host --env-file "$ENV_FILE")
else
  run_args=(run -d --name "$NAME" -p "$PORT:3000" --env-file "$ENV_FILE")
fi

echo "2/4 Starting it on http://localhost:$PORT …"
docker "${run_args[@]}" "$IMAGE" >/dev/null || fail "the container didn't start."

echo "3/4 Waiting for /api/health (up to 90 seconds)…"
health=""
for _ in $(seq 1 90); do
  health="$(curl -s --max-time 4 "http://localhost:$PORT/api/health" || true)"
  [[ "$health" == '{"ok":true}' ]] && break
  if [[ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null)" != "true" ]]; then
    docker logs --tail 40 "$NAME" >&2 || true
    fail "the container stopped by itself (its last messages are above)."
  fi
  sleep 1
done

echo "4/4 Checking…"
ok=1
if [[ "$health" == '{"ok":true}' ]]; then say "  pass  /api/health answers {\"ok\":true} (app up, database reachable)"
else
  say "  FAIL  /api/health answered: ${health:-nothing}"; ok=0
  shallow="$(curl -s --max-time 4 "http://localhost:$PORT/api/health?shallow=1" || true)"
  [[ "$shallow" == '{"ok":true}' ]] && echo "        (the app itself is up: the database can't be reached from the container)"
fi
code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "http://localhost:$PORT/sign-in" || true)"
if [[ "$code" == "200" ]]; then say "  pass  /sign-in page opens (200)"; else say "  FAIL  /sign-in answered $code"; ok=0; fi
code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "http://localhost:$PORT/api/cron/every-15-minutes" || true)"
if [[ "$code" == "401" ]]; then say "  pass  scheduled-job address refuses a caller without the secret (401)"; else say "  FAIL  /api/cron/every-15-minutes answered $code (expected 401)"; ok=0; fi
uid="$(docker exec "$NAME" id -u 2>/dev/null || true)"
if [[ -n "$uid" && "$uid" != "0" ]]; then say "  pass  runs as a normal user (uid $uid), not root"; else say "  FAIL  runs as root"; ok=0; fi

if [[ "$ok" == 1 ]]; then echo "PASS: the image works."; else
  docker logs --tail 40 "$NAME" >&2 || true
  fail "see the lines above."
fi
