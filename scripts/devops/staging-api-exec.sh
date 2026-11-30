#!/usr/bin/env bash
# Runs on the OVH executor as root: pipes a module from stdin into the active,
# healthy API container, only if the active manifest matches the given SHA.
# Usage: sudo bash staging-api-exec.sh <40-char-sha> < script.mjs
set +x
set -euo pipefail
sha=${1:?}
[[ "$sha" =~ ^[a-f0-9]{40}$ ]]
source /etc/fbe-staging-backup/backup.env
[[ "$FBE_API_CONTAINER" =~ ^api-[A-Za-z0-9-]+$ ]]
[[ "$(jq -er .source_sha "$FBE_RELEASE_MANIFEST")" = "$sha" ]]
[[ "$(docker inspect --format '{{.Config.Image}} {{.State.Health.Status}}' "$FBE_API_CONTAINER")" = "$(jq -er .images.api "$FBE_RELEASE_MANIFEST") healthy" ]]
exec docker exec -i "$FBE_API_CONTAINER" node --input-type=module -
