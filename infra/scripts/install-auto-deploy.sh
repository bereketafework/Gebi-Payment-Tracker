#!/usr/bin/env bash
# Turns on automatic deploys without a GitHub runner: a systemd timer runs infra/scripts/auto-deploy.sh every
# 2 minutes, which deploys each `production` release from CI using the images on GHCR, and publishes the APK
# of each GitHub release on the /download page.
#
#   sudo bash infra/scripts/install-auto-deploy.sh
#
# Follow it:   journalctl -u gebi-auto-deploy -f
# Turn it off: sudo systemctl disable --now gebi-auto-deploy.timer

# Sets KEY=VALUE in an .env file as its owner, so the file keeps its owner and permissions.
set_env() {
  local file="$1" owner="$2" key="$3" value="$4"
  if grep -q "^$key=" "$file"; then
    sudo -u "$owner" sed -i "s|^$key=.*|$key=$value|" "$file"
  else
    echo "$key=$value" | sudo -u "$owner" tee -a "$file" >/dev/null
  fi
}

main() {
  set -euo pipefail

  if [[ $EUID -ne 0 ]]; then
    echo "Run this with sudo: sudo bash infra/scripts/install-auto-deploy.sh" >&2
    return 1
  fi

  local infra repo user owner
  infra="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  repo="$(cd "$infra/.." && pwd)"
  user="${SUDO_USER:-}"
  if [[ -z "$user" || "$user" == root ]]; then
    echo "Run this with sudo from the account that owns $repo, not as root." >&2
    return 1
  fi
  if ! id -nG "$user" | grep -qw docker; then
    echo "$user is not in the docker group. Run: sudo usermod -aG docker $user (then log out and in)" >&2
    return 1
  fi
  if [[ ! -f "$infra/.env" ]]; then
    echo "Missing $infra/.env. Set the server up first (docs/deployment.md, §2)." >&2
    return 1
  fi

  # CI pushes the images to GHCR under the repository owner's name (lowercase).
  owner="$(sudo -u "$user" git -C "$repo" remote get-url origin |
    sed -E 's#^(https?://[^/]+/|git@[^:]+:)([^/]+)/.*#\2#' | tr '[:upper:]' '[:lower:]')"
  if [[ -z "$owner" || "$owner" == *[/:]* ]]; then
    echo "Could not read the GitHub owner from the origin remote of $repo." >&2
    return 1
  fi
  set_env "$infra/.env" "$user" GEBI_API_IMAGE "ghcr.io/$owner/gebi-api"
  set_env "$infra/.env" "$user" GEBI_WEB_IMAGE "ghcr.io/$owner/gebi-web"

  # Folders the deploy writes to as $user: backups, and the APK downloads Caddy serves. Docker creates a
  # missing bind-mount folder owned by root, which would then block both.
  local downloads dir
  downloads="$(sed -n 's/^GEBI_DOWNLOADS_DIR=//p' "$infra/.env" | tail -n 1 | tr -d '"'"'")"
  downloads="${downloads:-./downloads}"
  [[ "$downloads" == /* ]] || downloads="$infra/${downloads#./}"
  for dir in "$infra/backups" "$downloads"; do
    mkdir -p "$dir"
    chown "$user:" "$dir"
  done

  cat >/etc/systemd/system/gebi-auto-deploy.service <<EOF
[Unit]
Description=Deploy the latest Gebi release
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
User=$user
WorkingDirectory=$repo
ExecStart=/bin/bash "$infra/scripts/auto-deploy.sh"
TimeoutStartSec=40min
EOF

  cat >/etc/systemd/system/gebi-auto-deploy.timer <<EOF
[Unit]
Description=Check for a new Gebi release every 2 minutes

[Timer]
OnActiveSec=30s
OnUnitActiveSec=2min

[Install]
WantedBy=timers.target
EOF

  systemctl daemon-reload
  systemctl enable --now gebi-auto-deploy.timer

  echo
  echo "Automatic deployment is on (images from ghcr.io/$owner). The server checks GitHub every 2 minutes."
  echo "The Android app of each GitHub release (tag vX.Y.Z) is published on /download the same way."
  echo "Follow deploys with:  journalctl -u gebi-auto-deploy -f"
}

main "$@"
exit
