#!/bin/zsh
# Proves db/manual/ORDER.txt is complete, on THIS Mac's Postgres only (never a remote database):
#   1. a database built the way main is today (main's db/schema.ts, pushed by drizzle-kit),
#   2. the db/manual files that main doesn't have yet, applied in ORDER.txt's order (twice each),
#   3. compared with a database built from this branch's schemas.
# Run from the ERP folder:  zsh scripts/db-manual-proof.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
WORK="$(mktemp -d)"
BASE="postgres://$(whoami)@localhost:5432"
FROM=erp_proof_main
TO=erp_proof_branch
trap 'git worktree remove --force "$WORK/main" >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT

for d in $FROM $TO; do dropdb --if-exists -h localhost $d; createdb -h localhost $d; done

echo "1/5  main's schema"
git fetch -q origin main
git worktree add -q --detach "$WORK/main" origin/main
ln -s "$ROOT/node_modules" "$WORK/main/node_modules"
printf 'DATABASE_URL=%s\n' "$BASE/$FROM" > "$WORK/main/.env.local"
(cd "$WORK/main" && DATABASE_URL="$BASE/$FROM" DATABASE_URL_UNPOOLED="$BASE/$FROM" npx drizzle-kit push --force >/dev/null)
psql "$BASE/$FROM" -q -v ON_ERROR_STOP=1 -f "$WORK/main/lib/hrstudio/database/schema.sql" >/dev/null 2>&1

echo "2/5  db/manual files main doesn't have yet, in order (each run twice: the second run must change nothing)"
# main's schema already holds every file main's own ORDER.txt lists; only this branch's new files are applied.
git show origin/main:db/manual/ORDER.txt | grep -vE '^(#|$)' | sort > "$WORK/in-main.txt"
grep -vE '^(#|$)' db/manual/ORDER.txt | while read -r f; do
  if grep -qxF "$f" "$WORK/in-main.txt"; then echo "     (in main)  $f"; continue; fi
  for run in 1 2; do
    psql "$BASE/$FROM" -q -v ON_ERROR_STOP=1 -f "db/manual/$f" >/dev/null 2>"$WORK/err" || { echo "FAILED (run $run): $f"; cat "$WORK/err"; exit 1; }
  done
  echo "     ok  $f (twice)"
done
listed=$(grep -vE '^(#|$)' db/manual/ORDER.txt | sort)
present=$(ls db/manual/*.sql | xargs -n1 basename | sort)
[[ "$listed" == "$present" ]] || { echo "ORDER.txt and the folder differ:"; diff <(echo "$listed") <(echo "$present"); exit 1; }

echo "3/5  this branch's schema"
DATABASE_URL="$BASE/$TO" DATABASE_URL_UNPOOLED="$BASE/$TO" npx drizzle-kit push --force >/dev/null
psql "$BASE/$TO" -q -v ON_ERROR_STOP=1 -f lib/hrstudio/database/schema.sql >/dev/null 2>&1

echo "4/5  compare"
cat > "$WORK/sig.sql" <<'EOF'
\pset format unaligned
\pset tuples_only on
select 'COL '||table_schema||'.'||table_name||'.'||column_name||' '||data_type||'/'||coalesce(udt_name,'')||' null='||is_nullable||' def='||coalesce(column_default,'') from information_schema.columns where table_schema in ('public','hrstudio') order by 1;
select 'CON '||n.nspname||'.'||c.conrelid::regclass::text||' '||c.conname||' '||pg_get_constraintdef(c.oid) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname in ('public','hrstudio') order by 1;
select 'IDX '||schemaname||' '||indexdef from pg_indexes where schemaname in ('public','hrstudio') order by 1;
select 'ENUM '||t.typname||' '||string_agg(e.enumlabel,',' order by e.enumsortorder) from pg_type t join pg_enum e on e.enumtypid=t.oid group by t.typname order by 1;
select 'RLS '||relnamespace::regnamespace||'.'||relname||' '||relrowsecurity from pg_class where relkind='r' and relnamespace::regnamespace::text in ('public','hrstudio') order by 1;
EOF
psql "$BASE/$FROM" -f "$WORK/sig.sql" > "$WORK/from.txt"
psql "$BASE/$TO" -f "$WORK/sig.sql" > "$WORK/to.txt"
if diff "$WORK/from.txt" "$WORK/to.txt"; then
  echo "SAME: main + db/manual (in order) = this branch ($(wc -l < "$WORK/to.txt" | tr -d ' ') schema lines compared)"
else
  echo "DIFFERENT (lines above: < main + files, > this branch)"; exit 1
fi

echo "5/5  a new copy (db/fresh/erp-schema.sql, as npm run setup:fresh uses it)"
FRESH=erp_proof_fresh
dropdb --if-exists -h localhost $FRESH; createdb -h localhost $FRESH
{ echo "BEGIN;"; sed 's/--> statement-breakpoint//' db/fresh/erp-schema.sql; grep -vE '^\s*(BEGIN|COMMIT);\s*$' db/manual/2026-12-hrstudio.sql; echo "COMMIT;"; } \
  | psql "$BASE/$FRESH" -q -v ON_ERROR_STOP=1 >/dev/null
psql "$BASE/$FRESH" -f "$WORK/sig.sql" > "$WORK/fresh.txt"
if diff "$WORK/fresh.txt" "$WORK/to.txt"; then
  echo "SAME: db/fresh/erp-schema.sql = this branch"
  for d in $FROM $TO $FRESH; do dropdb -h localhost $d; done
else
  echo "DIFFERENT (lines above: < fresh file, > this branch). Re-make it with npm run db:fresh-sql"; exit 1
fi
