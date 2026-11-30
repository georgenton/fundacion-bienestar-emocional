#!/usr/bin/env bash
# Runs on the OVH executor as root. Streams one existing FBE backup object
# (ciphertext only) to stdout using a fresh prefix-scoped issuer session.
set +x
set -euo pipefail
umask 077
id=${1:?}
[[ "$id" =~ ^fbe-staging-[0-9]{8}T[0-9]{6}Z-[A-Za-z0-9]{8}$ ]]
source /etc/fbe-staging-backup/backup.env
[[ "$FBE_BACKUP_S3_PREFIX" =~ ^s3://[a-z0-9][a-z0-9.-]+/fbe/staging/?$ ]]
[[ "$FBE_BACKUP_S3_ENDPOINT" =~ ^https://[A-Za-z0-9.-]+$ ]]
state=/var/lib/fbe-staging-backup
scratch=$(mktemp -d /run/fbe-close-fetch.XXXXXXXX)
trap 'find "$scratch" -depth -delete' EXIT
env -i HOME="$scratch" PATH="$state/bin:/usr/bin:/bin" FBE_R2_ISSUER_URL="$FBE_R2_ISSUER_URL" \
  FBE_R2_ISSUER_HEADER=/etc/fbe-staging-backup/issuer-header \
  /bin/bash /opt/fbe-staging/scripts/devops/staging-r2-credentials.sh > "$scratch/session.json"
printf '[profile fbe-staging]\nregion = auto\ncredential_process = /bin/cat %s/session.json\n' "$scratch" > "$scratch/aws-config"
env -i HOME="$scratch" PATH="$state/bin:/usr/bin:/bin" TMPDIR="$scratch" AWS_PROFILE=fbe-staging \
  AWS_CONFIG_FILE="$scratch/aws-config" AWS_SHARED_CREDENTIALS_FILE=/dev/null AWS_EC2_METADATA_DISABLED=true \
  AWS_MAX_ATTEMPTS=1 AWS_CLI_AUTO_PROMPT=off "$state/bin/aws" --endpoint-url "$FBE_BACKUP_S3_ENDPOINT" \
  s3 cp "${FBE_BACKUP_S3_PREFIX%/}/$id.gpg" "$scratch/object.gpg" --only-show-errors >/dev/null 2>&1
size=$(wc -c < "$scratch/object.gpg")
[[ "$size" -gt 0 && "$size" -le 262144 ]]
cat -- "$scratch/object.gpg"
