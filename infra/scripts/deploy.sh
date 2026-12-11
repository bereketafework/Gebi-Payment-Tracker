#!/usr/bin/env bash
# Zero-touch deploy on the Gebi server (used by the self-hosted GitHub runner, or by hand).
#   ./scripts/deploy.sh <version>            e.g. ./scripts/deploy.sh 1.4.0
# Pulls the images, takes a database backup, applies migrations, restarts services and waits
# until the API is healthy. Rolls back to the previous version if the health check fails.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="${1:?usage: deploy.sh <version>}"
STATE_FILE=.deployed-version
PREVIOUS="$(cat "$STATE_FILE" 2>/dev/null || echo "")"
compose() { GEBI_VERSION="$1" docker compose "${@:2}"; }

echo "==> Deploying Gebi $VERSION (previous: ${PREVIOUS:-none})"
compose "$VERSION" pull api worker migrate web

if [ -n "$PREVIOUS" ]; then
  ./scripts/backup.sh "pre-$VERSION"
fi

compose "$VERSION" up -d --remove-orphans postgres redis
compose "$VERSION" run --rm migrate
compose "$VERSION" up -d --remove-orphans api worker web caddy

echo "==> Waiting for the API to become healthy"
for i in $(seq 1 30); do
  if compose "$VERSION" exec -T api node -e "fetch('http://127.0.0.1:3000/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"; then
    echo "$VERSION" > "$STATE_FILE"
    echo "==> Gebi $VERSION is live"
    docker image prune -f >/dev/null || true
    exit 0
  fi
  sleep 5
done

echo "!! API not healthy after 150 s"
if [ -n "$PREVIOUS" ]; then
  echo "==> Rolling back application containers to $PREVIOUS (database migrations are NOT reverted)"
  compose "$PREVIOUS" up -d api worker web
fi
exit 1
