#!/bin/bash
# Starts ERPOne on the AWS server (run by erpone.service at every boot, and by hand after a change):
#   1. reads the app's settings from AWS Secrets Manager (secret "erpone/app-env", a JSON of NAME -> value) with the
#      server's own role (no keys on the server), and writes them to /run/erpone/erpone.env: memory only (gone at
#      shutdown), readable by root only. Nothing is printed: no value ever reaches the screen or a log.
#   2. signs in to ECR with the same role, pulls the images and (re)starts the services.
#   sudo /opt/erpone/start-erpone.sh            start, or restart (also after a changed setting)
#
# Live always runs ONE fixed version: ERP_IMAGE in /opt/erpone/.env must name a per-commit tag
# (erpone:<branch>-<40-character commit>), never a branch tag like erpone:erp-modules, which moves with every push.
# Otherwise any restart (a reboot, AWS moving the server, a changed setting) would install whatever was pushed last,
# before its database update. A new version is installed only on purpose, with install-version.sh (AWS-SETUP.md 12).
set -euo pipefail
umask 077
REGION=ap-south-1
SECRET_ID="${SECRET_ID:-erpone/app-env}"
cd /opt/erpone

image="$(sed -n 's#^ERP_IMAGE=##p' .env)"
if ! [[ "$image" =~ :[a-z0-9._-]+-[0-9a-f]{40}$ ]]; then
  echo "Refusing to start: ERP_IMAGE in /opt/erpone/.env is \"${image:-not set}\"." >&2
  echo "It must be a fixed version, erpone:<branch>-<40-character commit>. Install one with install-version.sh <commit>." >&2
  exit 1
fi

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
# ECR keeps only the last 10 versions of each branch (AWS-SETUP.md 8): after many pushes without an install, the version
# pinned here may be gone from ECR. Then start the copy already on this server instead of not starting at all.
docker compose pull --quiet --ignore-pull-failures || true
if ! docker image inspect "$image" >/dev/null 2>&1; then
  echo "Refusing to start: $image is neither in ECR nor on this server. Install a version that is (install-version.sh)." >&2
  exit 1
fi
docker compose up -d --remove-orphans
docker image prune -f >/dev/null
echo "ERPOne started: $(docker compose ps --format '{{.Service}} {{.State}}' | tr '\n' ' ')"
