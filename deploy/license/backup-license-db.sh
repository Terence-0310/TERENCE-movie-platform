#!/usr/bin/env bash
# Back up the license database (custom-format pg_dump, 14 daily copies kept).
#   deploy/license/backup-license-db.sh            # → backups/license/<UTC>.dump
# Restore (into an EMPTY database, after stopping license-server):
#   docker compose -f deploy/license/docker-compose.license.yml exec -T license-db \
#     pg_restore -U license -d terence_license --clean --if-exists < backups/license/<file>.dump
set -euo pipefail
cd "$(dirname "$0")/../.."
COMPOSE="docker compose -f deploy/license/docker-compose.license.yml --env-file deploy/license/.env.license"
OUT=backups/license
mkdir -p "$OUT"
FILE="$OUT/$(date -u +%Y%m%dT%H%M%SZ).dump"
$COMPOSE exec -T license-db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$FILE"
test -s "$FILE" || { echo "backup is empty" >&2; rm -f "$FILE"; exit 1; }
chmod 600 "$FILE"
ls -1t "$OUT"/*.dump | tail -n +15 | xargs -r rm -f
echo "backup written: $FILE"
