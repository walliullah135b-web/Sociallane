#!/usr/bin/env bash
# Dumps the Postgres database (compressed), optionally encrypts it, keeps the last
# BACKUP_KEEP copies, and optionally copies it off the server with rclone.
#
# Settings (environment or /etc/sociallane/backup.env):
#   BACKUP_DIR            default /var/backups/sociallane
#   BACKUP_KEEP           number of local backups to keep (default 14)
#   BACKUP_PASSPHRASE_FILE  if set, backups are encrypted with gpg (AES-256)
#   BACKUP_RCLONE_REMOTE  e.g. "gdrive:sociallane-backups" (configure with `rclone config`)
#
# Video files are NOT included (too large for free off-site storage); see docs.
set -euo pipefail
cd "$(dirname "$0")"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/sociallane}"
KEEP="${BACKUP_KEEP:-14}"
umask 077
mkdir -p "$BACKUP_DIR"
ts="$(date -u +%Y%m%dT%H%M%SZ)"
out="$BACKUP_DIR/sociallane-db-$ts.dump"

docker compose -f docker-compose.yml exec -T db pg_dump -U sociallane -d sociallane --format=custom --compress=6 > "$out.partial"
[[ -s "$out.partial" ]] || { echo "backup: pg_dump produced no data" >&2; rm -f "$out.partial"; exit 1; }
mv "$out.partial" "$out"

if [[ -n "${BACKUP_PASSPHRASE_FILE:-}" ]]; then
  gpg --batch --yes --symmetric --cipher-algo AES256 --passphrase-file "$BACKUP_PASSPHRASE_FILE" -o "$out.gpg" "$out"
  rm -f "$out"
  out="$out.gpg"
fi

if [[ -n "${BACKUP_RCLONE_REMOTE:-}" ]] && command -v rclone >/dev/null; then
  rclone copy "$out" "$BACKUP_RCLONE_REMOTE" --quiet || echo "backup: off-site copy failed (local copy kept)" >&2
fi

ls -1t "$BACKUP_DIR"/sociallane-db-* 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm -f
echo "backup: wrote $out ($(du -h "$out" | cut -f1))"
