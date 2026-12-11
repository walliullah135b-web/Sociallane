#!/usr/bin/env bash
# Restores a backup made by backup.sh into the running database (replacing its contents).
#   sudo bash deploy/restore.sh /var/backups/sociallane/sociallane-db-<time>.dump[.gpg]
# The app's .env must contain the SAME TOKEN_ENCRYPTION_KEY as when the backup was made,
# otherwise stored platform connections can't be decrypted (users would reconnect them).
set -euo pipefail
cd "$(dirname "$0")"
file="${1:?usage: restore.sh <backup file>}"
tmp=""
if [[ "$file" == *.gpg ]]; then
  tmp="$(mktemp)"; trap 'rm -f "$tmp"' EXIT
  gpg --batch --yes --decrypt ${BACKUP_PASSPHRASE_FILE:+--passphrase-file "$BACKUP_PASSPHRASE_FILE"} -o "$tmp" "$file"
  file="$tmp"
fi
read -r -p "This replaces ALL data in the SocialLane database. Type 'restore' to continue: " ok
[[ "$ok" == "restore" ]] || exit 1
docker compose -f docker-compose.yml stop app
docker compose -f docker-compose.yml exec -T db pg_restore -U sociallane -d sociallane --clean --if-exists --no-owner < "$file"
docker compose -f docker-compose.yml start app
echo "Restored. Check the Admin page and /api/health?strict=1."
