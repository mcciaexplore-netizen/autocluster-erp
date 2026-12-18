#!/bin/bash
# Installs one fixed version of ERPOne on the AWS server (AWS-SETUP.md 12). The only way a new version reaches live:
# a push to GitHub builds images in ECR but never changes what this server runs.
#   sudo /opt/erpone/install-version.sh <40-character commit>     e.g. the commit GitHub's "Docker and S3 check" built
# 1. pulls erpone:<branch>-<commit> first (the app keeps running meanwhile), and stops if it doesn't exist;
# 2. keeps a copy of /opt/erpone/.env, writes the new ERP_IMAGE and runs start-erpone.sh (about 30 seconds away).
# Going back: run it again with the previous commit (printed below as "Was:").
# Any database update the version needs (db/manual) is run BEFORE this, from the matching tools image (Part 12).
set -euo pipefail
cd /opt/erpone
commit="${1:-}"
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "Give the full 40-character commit, e.g. install-version.sh 205d6c7a552f59275ae22deae0ca33820ec85462" >&2; exit 1; }

current="$(sed -n 's#^ERP_IMAGE=##p' .env)"
[[ "$current" =~ ^(.*/erpone):([a-z0-9._-]+)-[0-9a-f]{40}$ ]] || { echo "ERP_IMAGE in .env is not a fixed version: \"$current\". Fix it by hand first (AWS-SETUP.md 12)." >&2; exit 1; }
repo="${BASH_REMATCH[1]}"
branch="${BRANCH:-${BASH_REMATCH[2]}}" # BRANCH=main install-version.sh <commit> to switch branch
new="$repo:$branch-$commit"
[[ "$new" != "$current" ]] || { echo "Already on $new; nothing to do. (To restart, run start-erpone.sh.)"; exit 0; }

registry="${repo%%/*}"
aws ecr get-login-password --region ap-south-1 | docker login --username AWS --password-stdin "$registry" >/dev/null
echo "Pulling $new (the app keeps running)..."
docker pull --quiet "$new" >/dev/null || { echo "That version isn't in ECR: is GitHub's check for $commit green?" >&2; exit 1; }

cp -p .env ".env.before-$(date +%Y%m%d-%H%M%S)"
sed -i "s#^ERP_IMAGE=.*#ERP_IMAGE=$new#" .env
echo "Was: $current"
echo "Now: $new"
/opt/erpone/start-erpone.sh
