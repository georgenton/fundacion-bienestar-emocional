#!/usr/bin/env bash
# Isolated restore of one operational FBE staging backup downloaded from R2.
# Usage: staging-restore-operational.sh REPO WORKDIR OBJECT_ID EXPECTED_SHA256 REVIEW_CASE_ID
set +x
set -euo pipefail
umask 077
export DOCKER_CONTEXT=desktop-linux
repo=${1:?}; work=${2:?}; id=${3:?}; expected=${4:?}; review=${5:?}
[[ "$id" =~ ^fbe-staging-[0-9]{8}T[0-9]{6}Z-[A-Za-z0-9]{8}$ && "$expected" =~ ^[a-f0-9]{64}$ && "$review" =~ ^[0-9a-f-]{36}$ ]]
[[ -d "$work" && "$(stat -f %Lp "$work")" = 700 && -z "$(ls -A "$work")" ]]
here=$(cd -- "$(dirname "$0")" && pwd)
custody="$HOME/Library/Application Support/FBE Staging Recovery"
db=fbe-restore-close-db; api=fbe-restore-close-api; net=fbe-restore-close-private; vol=fbe-restore-close-objects
cleanup() {
  docker rm -f "$api" "$db" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  docker volume rm "$vol" >/dev/null 2>&1 || true
  rm -rf -- "$work"/plain.tar "$work"/restored
}
trap cleanup EXIT
now() { date +%s; }
t0=$(now)
echo "restore_started_utc=$(date -u +%FT%TZ)"
remote=$(ssh -o BatchMode=yes syntavera-vps 'umask 077; mktemp -d /tmp/fbe-close-fetch.XXXXXXXX')
scp -q "$here/staging-r2-fetch.sh" "syntavera-vps:$remote/fetch.sh"
ssh -o BatchMode=yes syntavera-vps "sudo -n bash $remote/fetch.sh $id; rc=\$?; rm -rf -- $remote; exit \$rc" > "$work/object.gpg"
actual=$(shasum -a 256 "$work/object.gpg" | cut -d' ' -f1)
[[ "$actual" = "$expected" ]] || { echo "ciphertext_sha256=mismatch"; exit 1; }
echo "ciphertext_bytes=$(wc -c < "$work/object.gpg" | tr -d ' ') ciphertext_sha256=match downloaded_seconds=$(( $(now)-t0 ))"
# Custody passphrase goes from the login keychain straight to gpg; never printed.
security find-generic-password -s dev.syntavera.fbe.staging.recovery -w 2>/dev/null |
  gpg --homedir "$custody" --batch --pinentry-mode loopback --passphrase-fd 0 --decrypt --output "$work/plain.tar" "$work/object.gpg" 2>/dev/null
echo "decrypted_with_custody_key=true fingerprint=$(gpg --homedir "$custody" --with-colons --fingerprint 'FBE Staging Recovery' 2>/dev/null | awk -F: '/^fpr/{print $10; exit}')"
mkdir -m 700 "$work/restored"
python3 -I "$repo/scripts/devops/extract-staging-backup.py" "$work/plain.tar" "$work/restored"
ls "$work/restored" | tr '\n' ' ' | sed 's/^/bundle_entries=/'; echo
jq -r '"bundle_release_sha=" + .source_sha' "$work/restored/release.json"
dbhost=$(python3 -I -c 'import sys,urllib.parse
for line in open(sys.argv[1]):
    if line.startswith("DATABASE_URL="): print(urllib.parse.urlsplit(line.split("=",1)[1].strip()).hostname)' "$work/restored/api.env")
[[ "$dbhost" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]]
docker network create --internal --subnet 10.241.46.0/28 "$net" >/dev/null
echo "network_internal=$(docker network inspect -f '{{.Internal}}' "$net")"
POSTGRES_PASSWORD=$(openssl rand -hex 24) docker run --detach --name "$db" --network "$net" --network-alias "$dbhost" \
  --tmpfs /var/lib/postgresql:rw,nosuid,size=512m --env POSTGRES_PASSWORD --env POSTGRES_USER=fbe_restore_admin \
  --env POSTGRES_DB=fbe_staging postgres:18.7-bookworm >/dev/null
for attempt in {1..60}; do docker exec "$db" pg_isready -q -U fbe_restore_admin -d fbe_staging -h 127.0.0.1 && break; sleep 1; done
sql() { docker exec -i "$db" psql -XAtq -v ON_ERROR_STOP=1 -U fbe_restore_admin -d fbe_staging; }
sql < "$work/restored/roles.sql" >/dev/null
s1=$(now)
docker exec -i "$db" pg_restore --single-transaction --exit-on-error --role=fbe_migrate -U fbe_restore_admin -d fbe_staging < "$work/restored/database.dump"
t_sql=$(now)
echo "pg_restore_seconds=$(( t_sql-s1 )) since_start_seconds=$(( t_sql-t0 ))"
bash "$repo/scripts/devops/staging-verify-restored-attachments.sh" "$db" "$work/restored"
sql <<'SQL'
SELECT 'migrations_finished=' || count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) || ' failed=' || count(*) FILTER (WHERE rolled_back_at IS NOT NULL OR finished_at IS NULL) FROM _prisma_migrations;
SELECT 'foreign_keys_validated=' || count(*) FILTER (WHERE convalidated) || ' not_validated=' || count(*) FILTER (WHERE NOT convalidated) FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace;
SELECT 'people=' || (SELECT count(*) FROM "Person") || ' cases=' || (SELECT count(*) FROM "CareCase") || ' appointments=' || (SELECT count(*) FROM "Appointment")
 || ' consents=' || (SELECT count(*) FROM "ConsentRecord") || ' consents_withdrawn=' || (SELECT count(*) FROM "ConsentRecord" WHERE "withdrawnAt" IS NOT NULL)
 || ' notes_validated=' || (SELECT count(*) FROM "ClinicalNote" WHERE status='VALIDATED') || ' addenda=' || (SELECT count(*) FROM "ClinicalAddendum")
 || ' intern_notes_validated=' || (SELECT count(*) FROM "ClinicalNote" WHERE status='VALIDATED' AND "practiceId" IS NOT NULL AND "validatorId" <> "authorId")
 || ' shared_documents=' || (SELECT count(*) FROM "AttachmentShare");
SELECT 'obligations=' || (SELECT count(*) FROM "Obligation") || ' receipts=' || (SELECT count(*) FROM "MoneyReceipt") || ' applications=' || (SELECT count(*) FROM "PaymentApplication")
 || ' refunds_simulated=' || (SELECT count(*) FROM "PaymentRefund" WHERE stage='SIMULATED') || ' solidarity_approved=' || (SELECT count(*) FROM "SolidarityAward" WHERE "approvedAt" IS NOT NULL)
 || ' settlements_simulated=' || (SELECT count(*) FROM "Settlement" WHERE stage='SIMULATED') || ' payment_evidence=' || (SELECT count(*) FROM "PrivateAttachment" WHERE kind='PAYMENT_EVIDENCE')
 || ' reminder_jobs=' || (SELECT count(*) FROM "ReminderJob") || ' reminder_deliveries=' || (SELECT count(*) FROM "ReminderDelivery")
 || ' video_meetings=' || (SELECT count(*) FROM "VideoMeeting") || ' information_requests_delivered=' || (SELECT count(*) FROM "InformationRequest" WHERE status='DELIVERED')
 || ' audit_events=' || (SELECT count(*) FROM "AuditEvent") || ' non_synthetic_people=' || (SELECT count(*) FROM "Person" WHERE NOT synthetic)
 || ' non_synthetic_cases=' || (SELECT count(*) FROM "CareCase" WHERE NOT synthetic);
SQL
[[ "$(sql <<'SQL'
SELECT NOT has_schema_privilege('fbe_runtime','public','CREATE')
 AND NOT pg_has_role('fbe_runtime','fbe_migrate','SET') AND NOT pg_has_role('fbe_runtime','fbe_migrate','MEMBER')
 AND NOT (SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls FROM pg_roles WHERE rolname='fbe_runtime')
 AND has_table_privilege('fbe_runtime','public."PrivateAttachment"','SELECT')
 AND NOT has_table_privilege('fbe_runtime','public."ClinicalNote"','DELETE')
 AND NOT has_table_privilege('fbe_runtime','public."AuditEvent"','TRUNCATE')
 AND NOT has_column_privilege('fbe_runtime','public."ClinicalNote"','authorId','UPDATE');
SQL
)" = t ]] && echo "runtime_privileges=restricted_as_source"
image=$(jq -er '.images.api' "$work/restored/release.json")
docker pull -q --platform linux/amd64 "$image" >/dev/null
docker run -d --name "$api" --network "$net" --network-alias api --platform linux/amd64 \
  --mount "type=volume,source=$vol,target=/workspace/.local/private-attachments" \
  --env-file "$work/restored/api.env" "$image" >/dev/null
docker cp "$work/restored/attachments/." "$api:/workspace/.local/private-attachments"
docker exec -u 0 "$api" sh -ceu 'chown -R node:node /workspace/.local/private-attachments'
docker exec -i -e FBE_REVIEW_CASE="$review" "$api" node --input-type=module - < "$here/staging-restore-operational-check.mjs"
t_ok=$(now)
echo "restore_to_functional_check_seconds=$(( t_ok-t0 )) sql_to_functional_seconds=$(( t_ok-t_sql ))"
echo "restore_finished_utc=$(date -u +%FT%TZ)"
