#!/usr/bin/env bash
# Compressed logical backup of the Gebi database into infra/backups (keeps 14 days).
#   ./scripts/backup.sh [label]
# Cron (daily 02:30):  30 2 * * * /opt/gebi/infra/scripts/backup.sh nightly >> /var/log/gebi-backup.log 2>&1
# Copy infra/backups off the machine too (rclone/rsync): a backup on the same disk is not a backup.
set -euo pipefail
cd "$(dirname "$0")/.."
LABEL="${1:-manual}"
STAMP="$(date +%Y%m%d-%H%M%S)"
FILE="backups/gebi-$STAMP-$LABEL.dump"
mkdir -p backups
if [ ! -w backups ]; then
  echo "backup failed: $(pwd)/backups is not writable by $(id -un). Fix: sudo chown -R $(id -un): $(pwd)/backups" >&2
  exit 1
fi
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -Z 6' > "$FILE"
[ -s "$FILE" ] || { echo "backup failed: empty file" >&2; rm -f "$FILE"; exit 1; }
echo "backup written: $FILE ($(du -h "$FILE" | cut -f1))"
find backups -name 'gebi-*.dump' -mtime +14 -delete
