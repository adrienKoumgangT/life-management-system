#!/usr/bin/env bash
# Creates (or updates the password of) the read-only monitoring role used by postgres-exporter.
# Needed because the Postgres init script only runs on a brand-new data volume.
set -euo pipefail
cd "$(dirname "$0")/.."
pw=$(grep -E '^METRICS_DB_PASSWORD=' .env | head -1 | cut -d= -f2- | awk '{print $1}')
[ -n "$pw" ] || { echo "METRICS_DB_PASSWORD missing in .env (run 'make obs-env')"; exit 1; }
docker compose exec -T postgres psql -U life_owner -d life -v ON_ERROR_STOP=1 -v pw="$pw" <<'SQL'
SELECT format('CREATE ROLE metrics LOGIN PASSWORD %L', :'pw') WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'metrics') \gexec
SELECT format('ALTER ROLE metrics PASSWORD %L', :'pw') \gexec
GRANT pg_monitor TO metrics;
SQL
echo "monitoring role ready"
