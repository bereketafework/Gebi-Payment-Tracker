#!/usr/bin/env bash
# Prints fresh secrets for infra/.env. Usage: ./scripts/gen-secrets.sh >> .env  (then remove the empty duplicates)
set -euo pipefail
rand() { openssl rand -base64 "$1" | tr -d '\n'; }
hex() { openssl rand -hex "$1"; }
echo "POSTGRES_PASSWORD=$(hex 24)"
echo "JWT_ACCESS_SECRET=$(rand 48)"
echo "DATA_ENCRYPTION_KEY=$(rand 32)"
echo "RELEASE_PUBLISH_TOKEN=$(hex 32)"
echo "GRAFANA_ADMIN_PASSWORD=$(hex 16)"
