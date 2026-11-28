#!/usr/bin/env bash
# Backs up the database (pg_dump custom format) and the file storage volume into ./backups.
# Restore the database with scripts/restore.sh <dump>. Files: see docs/observability.md (Backups).
set -euo pipefail
cd "$(dirname "$0")/.."
ts=$(date +%Y%m%d-%H%M%S)
mkdir -p backups
docker compose exec -T postgres pg_dump -U life_owner -Fc life > "backups/db-$ts.dump"
docker run --rm -v life_rustfs-data:/data:ro -v "$PWD/backups":/out alpine tar czf "/out/files-$ts.tar.gz" -C /data .
echo "wrote backups/db-$ts.dump and backups/files-$ts.tar.gz"
# keep the 14 newest of each
ls -1t backups/db-*.dump 2>/dev/null | tail -n +15 | xargs -r rm -f
ls -1t backups/files-*.tar.gz 2>/dev/null | tail -n +15 | xargs -r rm -f
