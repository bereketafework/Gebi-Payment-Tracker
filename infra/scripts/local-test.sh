#!/usr/bin/env bash
# TEST install on a server in your LAN: builds the images from this checkout (no GitHub needed), starts the
# whole stack over plain HTTP on port 80, and prints the address to enter in the Gebi *debug* app.
# Not for production: no TLS, and phones can only reach it on the same Wi-Fi.
#
#   bash infra/scripts/local-test.sh 0911234567     # this phone number becomes the administrator
#   GEBI_LAN_IP=192.168.1.50 bash infra/scripts/local-test.sh 0911234567   # if the detected IP is wrong
#
# Re-run it after pulling new code: it rebuilds and restarts. It only edits an .env that it created itself.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(cd .. && pwd)"
ADMIN_PHONE="${1:?usage: local-test.sh <admin phone number, e.g. 0911234567>}"
MARKER="# created by scripts/local-test.sh"

command -v docker >/dev/null || { echo "Docker is missing. Install it: curl -fsSL https://get.docker.com | sh"; exit 1; }
docker info >/dev/null 2>&1 || { echo "Cannot talk to Docker. Run: sudo usermod -aG docker \$USER, then log out and in."; exit 1; }

IP="${GEBI_LAN_IP:-$(hostname -I | awk '{print $1}')}"
URL="http://$IP"

set_env() {
  if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi
}

if [ ! -f .env ]; then
  { echo "$MARKER"; cat .env.example; } > .env
  chmod 600 .env
  while IFS='=' read -r key value; do set_env "$key" "$value"; done < <(bash ./scripts/gen-secrets.sh)
  echo "==> Created infra/.env with fresh secrets"
elif ! head -n 1 .env | grep -qF "$MARKER"; then
  echo "infra/.env exists and was not created by this script (a real install?). Not touching it."
  exit 1
fi

set_env GEBI_DOMAIN ":80"
set_env CADDY_TLS ""
set_env GEBI_PUBLIC_URL "$URL"
set_env GEBI_API_IMAGE gebi-api
set_env GEBI_WEB_IMAGE gebi-web
set_env GEBI_VERSION local
set_env GEBI_DOWNLOADS_DIR ./downloads
set_env ADMIN_BOOTSTRAP_PHONE "$ADMIN_PHONE"
set_env SMS_PROVIDER LOG
mkdir -p downloads

echo "==> Building images from $ROOT (first build takes a few minutes)"
docker build -t gebi-api:local -f "$ROOT/backend/Dockerfile" "$ROOT"
docker build -t gebi-web:local "$ROOT/web"

echo "==> Starting the stack"
docker compose up -d --remove-orphans

echo "==> Waiting for the API"
for _ in $(seq 1 40); do
  if docker compose exec -T api node -e "fetch('http://127.0.0.1:3000/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null; then
    cat <<EOF

Gebi test server is running.
  Web dashboard:   $URL
  In the app:      tap the server address on the login screen and enter  $URL
  Admin account:   register with $ADMIN_PHONE

Phones must be on the same Wi-Fi. If they cannot connect: sudo ufw allow 80/tcp
Logs: cd infra && docker compose logs -f api worker      Stop: docker compose down
EOF
    exit 0
  fi
  sleep 5
done

echo "!! The API did not become healthy. Check: cd infra && docker compose ps && docker compose logs api migrate"
exit 1
