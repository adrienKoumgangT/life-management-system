#!/usr/bin/env bash
# Creates .env from .env.example with random secrets. Never overwrites an existing .env.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && { echo ".env already exists, leaving it alone"; exit 0; }
cp .env.example .env
rand() { openssl rand -base64 "$1" | tr -d '=+/\n' | cut -c1-"$2"; }
sed -i.bak \
  -e "s|^POSTGRES_OWNER_PASSWORD=.*|POSTGRES_OWNER_PASSWORD=$(rand 32 32)|" \
  -e "s|^POSTGRES_APP_PASSWORD=.*|POSTGRES_APP_PASSWORD=$(rand 32 32)|" \
  -e "s|^APP_ENCRYPTION_KEY=.*|APP_ENCRYPTION_KEY=$(openssl rand -base64 32)|" \
  -e "s|^RUSTFS_ACCESS_KEY=.*|RUSTFS_ACCESS_KEY=$(rand 24 20)|" \
  -e "s|^RUSTFS_SECRET_KEY=.*|RUSTFS_SECRET_KEY=$(rand 48 40)|" \
  -e "s|^GRAFANA_ADMIN_PASSWORD=.*|GRAFANA_ADMIN_PASSWORD=$(rand 24 20)|" \
  -e "s|^METRICS_DB_PASSWORD=.*|METRICS_DB_PASSWORD=$(rand 32 32)|" .env
rm -f .env.bak
echo "Created .env with fresh secrets."
