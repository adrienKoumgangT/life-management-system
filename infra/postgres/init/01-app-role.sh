#!/bin/bash
# Runs once, on first initialisation of the data volume.
# Creates the role the API connects as. It gets NO table privileges: migrations grant it
# EXECUTE on the `api` schema functions/procedures and nothing else.
set -euo pipefail
psql -v ON_ERROR_STOP=1 -v app_pw="$APP_DB_PASSWORD" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'EOSQL'
CREATE ROLE app_api LOGIN PASSWORD :'app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE;
REVOKE ALL ON DATABASE life FROM PUBLIC;
GRANT CONNECT ON DATABASE life TO app_api;
EOSQL
