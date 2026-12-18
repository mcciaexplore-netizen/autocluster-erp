#!/bin/sh
# ERPOne's clock on the AWS server (the "scheduler" service in compose.yaml). It replaces Vercel Cron:
#   every 15 minutes          GET http://erp:3000/api/cron/every-15-minutes   (reminders, venue holds, payments)
#   daily at 21:00 UTC        GET http://erp:3000/api/cron/clean-up            (2:30 am in India)
# Each call carries "Authorization: Bearer <CRON_SECRET>", read from stdin by curl so it never shows in a process list.
# The calls stay inside the server (straight to the app, not through Caddy or the internet).
# One call at a time, never retried: the app finishes a job even if the answer is slow, and a retry could run it twice.
set -u
[ "${#CRON_SECRET}" -ge 16 ] || { echo "scheduler: CRON_SECRET is missing or too short; not starting" >&2; sleep 300; exit 1; }
APP="${APP_INTERNAL_URL:-http://erp:3000}"

call() {
  code=$(printf 'Authorization: Bearer %s' "$CRON_SECRET" | curl -s -o /dev/null -w '%{http_code}' --max-time 290 -H @- "$APP/api/cron/$1")
  echo "$(date -u +%FT%TZ) $1 -> $code"
}

echo "scheduler: started (every 15 minutes, and clean-up daily at 21:00 UTC)"
last=""
while :; do
  now=$(date -u +%H:%M)
  if [ "$now" != "$last" ]; then
    last="$now"
    min=${now#*:}
    case "$min" in 00|15|30|45) call every-15-minutes ;; esac
    [ "$now" = "21:00" ] && call clean-up
  fi
  sleep $((60 - $(date -u +%S | sed 's/^0//')))
done
