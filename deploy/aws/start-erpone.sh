#!/bin/bash
# Starts ERPOne on the AWS server (run by erpone.service at every boot, and by hand after a change):
#   1. reads the app's settings from AWS Secrets Manager (secret "erpone/app-env", a JSON of NAME -> value) with the
#      server's own role (no keys on the server), and writes them to /run/erpone/erpone.env: memory only (gone at
#      shutdown), readable by root only. Nothing is printed: no value ever reaches the screen or a log.
#   2. signs in to ECR with the same role, pulls the newest images and (re)starts the services.
#   sudo /opt/erpone/start-erpone.sh            start, or update to the newest image ("pull and restart")
set -euo pipefail
umask 077
REGION=ap-south-1
SECRET_ID="${SECRET_ID:-erpone/app-env}"
cd /opt/erpone

mkdir -p /run/erpone && chmod 700 /run/erpone
tmp="$(mktemp /run/erpone/.env.XXXXXX)"
aws secretsmanager get-secret-value --region "$REGION" --secret-id "$SECRET_ID" --query SecretString --output text \
  | python3 -c '
import json, sys
for k, v in json.load(sys.stdin).items():
    v = str(v)
    if "\n" in v: sys.exit(f"setting {k} has a line break; not allowed")
    print(f"{k}={v}")' > "$tmp"
mv -f "$tmp" /run/erpone/erpone.env

registry="$(sed -n 's#^ERP_IMAGE=\([^/]*\)/.*#\1#p' .env)"
aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$registry" >/dev/null
docker compose pull --quiet
docker compose up -d --remove-orphans
docker image prune -f >/dev/null
echo "ERPOne started: $(docker compose ps --format '{{.Service}} {{.State}}' | tr '\n' ' ')"
