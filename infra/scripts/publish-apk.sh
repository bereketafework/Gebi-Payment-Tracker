#!/usr/bin/env bash
# Publishes an Android APK on this server: copies it into the downloads folder served at /downloads/ and
# registers it as the latest version, so the /download page offers it and phones are offered the update.
# auto-deploy.sh runs it for each GitHub release (tag vX.Y.Z); run it by hand for any other APK.
#
#   ./scripts/publish-apk.sh <file.apk> <version> [version code] [changelog]
#   ./scripts/publish-apk.sh ~/gebi-1.2.0.apk 1.2.0                # version code 10200, as release.yml builds it
#   ./scripts/publish-apk.sh ~/app-debug.apk 1.0.0-debug 1         # a debug build (./gradlew assembleDebug)
#
# The version code must be the one the APK was built with: phones compare it with their own to decide
# whether to offer the update. Needs the stack running and RELEASE_PUBLISH_TOKEN in infra/.env.
set -euo pipefail

APK="${1:?usage: publish-apk.sh <file.apk> <version> [version code] [changelog]}"
VERSION="${2:?usage: publish-apk.sh <file.apk> <version> [version code] [changelog]}"
CODE="${3:-}"
NOTES="${4:-}"

[ -f "$APK" ] || { echo "no such file: $APK" >&2; exit 1; }
APK="$(cd "$(dirname "$APK")" && pwd)/$(basename "$APK")"
cd "$(dirname "$0")/.."

[[ "$VERSION" =~ ^[0-9A-Za-z._-]{1,40}$ ]] || { echo "version may only contain letters, digits, '.', '_' and '-'" >&2; exit 1; }
if [ -z "$CODE" ]; then
  [[ "$VERSION" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)$ ]] ||
    { echo "give the version as X.Y.Z, or pass the version code as the third argument" >&2; exit 1; }
  CODE=$(( 10#${BASH_REMATCH[1]} * 10000 + 10#${BASH_REMATCH[2]} * 100 + 10#${BASH_REMATCH[3]} ))
fi
[[ "$CODE" =~ ^[1-9][0-9]{0,8}$ ]] || { echo "version code must be a positive number" >&2; exit 1; }
[ "$(head -c 2 "$APK")" = "PK" ] || { echo "$APK is not an APK" >&2; exit 1; }

# The same folder Caddy serves (docker-compose.yml): GEBI_DOWNLOADS_DIR, relative paths from infra/.
DIR="$(sed -n 's/^GEBI_DOWNLOADS_DIR=//p' .env 2>/dev/null | tail -n 1 | tr -d '"'"'")"
DIR="${DIR:-./downloads}"
mkdir -p "$DIR" 2>/dev/null || true
if [ ! -w "$DIR" ]; then
  echo "$DIR is missing or not writable by $(id -un). Fix: sudo mkdir -p $DIR && sudo chown $(id -un): $DIR" >&2
  exit 1
fi

NAME="gebi-$VERSION.apk"
SHA="$(sha256sum "$APK" | cut -d' ' -f1)"
SIZE="$(stat -c %s "$APK")"
cp "$APK" "$DIR/.$NAME.part"
chmod 644 "$DIR/.$NAME.part"
mv -f "$DIR/.$NAME.part" "$DIR/$NAME"

# Registered through the API inside its container, with the API's own RELEASE_PUBLISH_TOKEN.
docker compose exec -T \
  -e "P_CODE=$CODE" -e "P_NAME=$VERSION" -e "P_URL=/downloads/$NAME" -e "P_SHA=$SHA" -e "P_SIZE=$SIZE" -e "P_NOTES=$NOTES" \
  api node -e '
    const e = process.env;
    if (!e.RELEASE_PUBLISH_TOKEN) {
      console.error("The API has no RELEASE_PUBLISH_TOKEN. Add one to infra/.env (echo RELEASE_PUBLISH_TOKEN=$(openssl rand -hex 32) >> .env), then: docker compose up -d api");
      process.exit(1);
    }
    const body = { versionCode: Number(e.P_CODE), versionName: e.P_NAME, url: e.P_URL, sha256: e.P_SHA, sizeBytes: Number(e.P_SIZE) };
    if (e.P_NOTES) body.changelog = e.P_NOTES.slice(0, 4000);
    fetch("http://127.0.0.1:3000/api/v1/app/android/releases", {
      method: "POST",
      headers: { "content-type": "application/json", "x-release-token": e.RELEASE_PUBLISH_TOKEN },
      body: JSON.stringify(body),
    }).then(async (r) => {
      const text = await r.text();
      if (!r.ok) { console.error("The API refused the release (HTTP " + r.status + "): " + text); process.exit(1); }
    }, (err) => { console.error("Could not reach the API: " + err.message); process.exit(1); });
  '

echo "Published $NAME (version code $CODE, $SIZE bytes) at /downloads/$NAME"
