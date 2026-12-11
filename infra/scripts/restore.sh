#!/usr/bin/env bash
# Restores a backup made by backup.sh. DESTRUCTIVE: replaces the current database contents.
#   ./scripts/restore.sh backups/gebi-20261211-023000-nightly.dump
set -euo pipefail
cd "$(dirname "$0")/.."
FILE="${1:?usage: restore.sh <backup.dump>}"
[ -f "$FILE" ] || { echo "no such file: $FILE" >&2; exit 1; }
read -r -p "Restore $FILE over the live database? Type 'restore' to continue: " ok
[ "$ok" = "restore" ] || { echo "aborted"; exit 1; }
docker compose stop api worker
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < "$FILE"
docker compose start api worker
echo "restored $FILE"
