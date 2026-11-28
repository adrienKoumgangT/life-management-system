#!/usr/bin/env bash
# Adds the observability variables to an existing .env (idempotent: never changes values that are already set).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] || { echo "No .env yet: run 'make env' first"; exit 1; }
rand() { openssl rand -base64 "$1" | tr -d '=+/\n' | cut -c1-"$2"; }
add() { grep -q "^$1=" .env || { echo "$1=$2" >> .env; echo "added $1"; }; }
add GRAFANA_ADMIN_PASSWORD "$(rand 24 20)"
add METRICS_DB_PASSWORD "$(rand 32 32)"
add LOG_FORMAT json
add ENABLE_API_DOCS true
