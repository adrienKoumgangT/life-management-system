#!/usr/bin/env bash
# Restores a database dump made by backup.sh into the running Postgres. DESTRUCTIVE: replaces current data.
set -euo pipefail
cd "$(dirname "$0")/.."
dump=${1:?usage: scripts/restore.sh backups/db-YYYYmmdd-HHMMSS.dump}
read -r -p "This replaces the current database with $dump. Type 'restore' to continue: " ok
[ "$ok" = "restore" ] || { echo "aborted"; exit 1; }
docker compose stop api web
docker compose exec -T postgres pg_restore -U life_owner -d life --clean --if-exists --no-owner < "$dump"
docker compose up -d api web
