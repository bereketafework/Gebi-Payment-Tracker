#!/usr/bin/env bash
# Deploys the latest `production` release on this server, without a GitHub runner, and publishes the
# Android app of the newest GitHub release.
#
# For every merge to main, CI pushes images tagged main-<sha> to GHCR and, once the checks pass, moves the
# `production` branch to that commit. A systemd timer runs this script every 2 minutes (install it once with
# sudo bash infra/scripts/install-auto-deploy.sh). When `production` points to a release that is not live
# yet, it downloads the images, checks out that commit (compose file, Caddyfile, scripts) and runs
# scripts/deploy.sh: backup → migrate → restart → health check → rollback on failure.
#
# For every tag vX.Y.Z, release.yml attaches the signed APK and SHA256SUMS to a GitHub release. When a newer
# release appears, this script downloads the APK, checks it and publishes it with scripts/publish-apk.sh:
# the /download page offers it and phones are offered the update.
#
# Test apps: with GEBI_TEST_BUILDS=true in infra/.env, the debug build of every merge to main (CI's rolling
# `test-build` prerelease, signed with the shared test key) is published the same way, once per build.
#
# Deploy right away instead of waiting for the timer:  bash infra/scripts/auto-deploy.sh
# A release that failed to deploy is not retried until `production` moves again. To retry it anyway:
#   rm .git/gebi-deploy-failed && bash infra/scripts/auto-deploy.sh
# The same for an APK that could not be published:
#   rm .git/gebi-apk-failed && bash infra/scripts/auto-deploy.sh      (test apps: .git/gebi-test-apk-failed)

# Reads KEY from .env in the current directory.
env_get() { sed -n "s/^$1=//p" .env | tail -n 1; }

# Removes this server's images of a repository except the given tags.
remove_images_except() {
  local name="$1" ref
  shift
  [[ -n "$name" ]] || return 0
  docker images "$name" --format '{{.Repository}}:{{.Tag}}' | while read -r ref; do
    case " $* " in
      *" ${ref##*:} "*) ;;
      *) docker image rm "$ref" >/dev/null 2>&1 || true ;;
    esac
  done
}

# Deploys the commit `production` points to, unless it is live already or failed before.
deploy_production() {
  local infra="$1" repo="$2" branch failed sha version current
  branch="${DEPLOY_BRANCH:-production}"
  failed="$repo/.git/gebi-deploy-failed"
  cd "$repo"

  if ! git fetch --quiet origin "+refs/heads/$branch:refs/remotes/origin/$branch"; then
    echo "Could not fetch '$branch' from GitHub (offline, or CI has not released anything yet). Will retry."
    return 0
  fi

  sha="$(git rev-parse "origin/$branch")"
  version="main-${sha:0:7}" # the tag CI gives this commit's images
  current="$(cat "$infra/.deployed-version" 2>/dev/null || true)"
  [[ "$current" == "$version" ]] && return 0
  [[ -f "$failed" && "$(<"$failed")" == "$version" ]] && return 0

  if [[ ! -f "$infra/.env" ]]; then
    echo "Missing $infra/.env (docs/deployment.md, §2)." >&2
    return 1
  fi

  echo "Deploying $version: $(git log -1 --format=%s "$sha")"
  cd "$infra"

  # Download first: a network failure changes nothing and is retried on the next run.
  if ! GEBI_VERSION="$version" docker compose pull --quiet api worker migrate web; then
    echo "Could not download the $version images. Will retry."
    return 0
  fi

  # The compose file, Caddyfile and scripts of this release. Untracked files (.env,
  # docker-compose.override.yml, backups/) are left alone.
  git -C "$repo" checkout --quiet --force --detach "$sha"

  # deploy.sh only backs up when it knows a previous version; cover the first automatic deploy too.
  if [[ -z "$current" ]] && docker compose ps --status running --services | grep -qx postgres; then
    ./scripts/backup.sh "pre-$version"
  fi

  if ! ./scripts/deploy.sh "$version"; then
    echo "$version" >"$failed"
    echo "!! $version was not deployed (see above). It is skipped until production moves again." >&2
    return 1
  fi
  rm -f "$failed"

  # Manual `docker compose` commands in infra/ use the live version from now on.
  if grep -q '^GEBI_VERSION=' .env; then
    sed -i "s|^GEBI_VERSION=.*|GEBI_VERSION=$version|" .env
  else
    echo "GEBI_VERSION=$version" >>.env
  fi

  # Keep this release and the one before it (for a manual rollback); remove older images.
  remove_images_except "$(env_get GEBI_API_IMAGE)" "$version" "$current" || true
  remove_images_except "$(env_get GEBI_WEB_IMAGE)" "$version" "$current" || true
  echo "Deployed $version."
}

# Publishes the APK of the newest GitHub release, once. Called with `|| true`: it never stops a deploy.
publish_latest_apk() {
  local infra="$1" repo="$2" slug latest version failed tmp base status notes
  failed="$repo/.git/gebi-apk-failed"

  slug="$(github_slug "$repo")" || return 0

  # github.com/<repo>/releases/latest redirects to the newest published release (no API rate limit).
  latest="$(curl -fsIL --max-time 30 -o /dev/null -w '%{url_effective}' "https://github.com/$slug/releases/latest")" || return 0
  [[ "$latest" =~ /releases/tag/v([0-9]+\.[0-9]+\.[0-9]+)$ ]] || return 0 # no release yet
  version="${BASH_REMATCH[1]}"
  [[ "$(cat "$infra/.published-apk" 2>/dev/null)" == "$version" ]] && return 0
  [[ -f "$failed" && "$(<"$failed")" == "$version" ]] && return 0

  echo "Publishing the Android app $version from the GitHub release"
  tmp="$(mktemp -d)"
  base="https://github.com/$slug/releases/download/v$version"
  status="$(curl -sSL --max-time 900 -o "$tmp/gebi-$version.apk" -w '%{http_code}' "$base/gebi-$version.apk" || true)"
  if [[ "$status" == 404 ]]; then
    # gh publishes a release only after its files are uploaded, so the APK will not appear later.
    echo "$version" >"$failed"
    echo "The v$version release has no gebi-$version.apk: skipped until the next release."
    rm -rf "$tmp"
    return 0
  fi
  if [[ "$status" != 200 ]] || ! curl -fsSL --max-time 60 -o "$tmp/SHA256SUMS" "$base/SHA256SUMS"; then
    echo "Could not download the $version APK. Will retry."
    rm -rf "$tmp"
    return 0
  fi
  if ! (cd "$tmp" && sha256sum --check --ignore-missing --status SHA256SUMS); then
    echo "!! The downloaded $version APK does not match SHA256SUMS. Will retry." >&2
    rm -rf "$tmp"
    return 0
  fi

  # The release notes CI generated (best effort: needs python3; one API call per new release).
  notes="$(curl -fsSL --max-time 30 "https://api.github.com/repos/$slug/releases/tags/v$version" 2>/dev/null |
    python3 -c 'import json, sys; print((json.load(sys.stdin).get("body") or "").strip())' 2>/dev/null || true)"
  [[ -n "$notes" ]] || notes="Release notes: https://github.com/$slug/releases/tag/v$version"

  if bash "$infra/scripts/publish-apk.sh" "$tmp/gebi-$version.apk" "$version" "" "$notes"; then
    echo "$version" >"$infra/.published-apk"
    rm -f "$failed"
  else
    echo "$version" >"$failed"
    echo "!! The $version APK was not published (see above). Fix it, then: rm $failed" >&2
  fi
  rm -rf "$tmp"
}

# owner/repo of the origin remote (https://github.com/owner/repo.git or git@github.com:owner/repo.git), or "".
github_slug() {
  local slug
  slug="$(git -C "$1" remote get-url origin | sed -E 's#^(https?://[^/]+/|git@[^:]+:)##; s#\.git$##')"
  [[ "$slug" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] && echo "$slug"
}

# Publishes the test app of the newest merge to main, once, if this server opted in. Called with `|| true`.
publish_test_apk() {
  local infra="$1" repo="$2" slug base meta code name sha apk failed tmp notes
  [[ "$(sed -n 's/^GEBI_TEST_BUILDS=//p' "$infra/.env" 2>/dev/null | tail -n 1 | tr -d '"'"'"' ')" == "true" ]] || return 0
  slug="$(github_slug "$repo")" || return 0
  failed="$repo/.git/gebi-test-apk-failed"
  base="https://github.com/$slug/releases/download/test-build"

  # build.txt: code=, name=, sha256=, commit=, apk= (missing while CI replaces the release: retried).
  meta="$(curl -fsSL --max-time 30 "$base/build.txt" 2>/dev/null)" || return 0
  code="$(sed -n 's/^code=//p' <<<"$meta" | head -n 1)"
  name="$(sed -n 's/^name=//p' <<<"$meta" | head -n 1)"
  sha="$(sed -n 's/^sha256=//p' <<<"$meta" | head -n 1)"
  apk="$(sed -n 's/^apk=//p' <<<"$meta" | head -n 1)"
  [[ "$code" =~ ^[0-9]{1,9}$ && "$name" =~ ^[0-9A-Za-z._-]{1,40}$ && "$sha" =~ ^[0-9a-f]{64}$ && "$apk" =~ ^[0-9A-Za-z._-]{1,80}\.apk$ ]] || return 0
  [[ "$(cat "$infra/.published-test-apk" 2>/dev/null)" == "$code" ]] && return 0
  [[ -f "$failed" && "$(<"$failed")" == "$code" ]] && return 0

  echo "Publishing test app $name (version code $code)"
  tmp="$(mktemp -d)"
  if ! curl -fsSL --max-time 900 -o "$tmp/$apk" "$base/$apk"; then
    echo "Could not download test app $name. Will retry."
    rm -rf "$tmp"
    return 0
  fi
  if [[ "$(sha256sum "$tmp/$apk" | cut -d' ' -f1)" != "$sha" ]]; then
    echo "!! Test app $name does not match its checksum (replaced while downloading?). Will retry." >&2
    rm -rf "$tmp"
    return 0
  fi
  notes="$(curl -fsSL --max-time 30 "$base/notes.txt" 2>/dev/null | head -c 4000 || true)"
  if bash "$infra/scripts/publish-apk.sh" "$tmp/$apk" "$name" "$code" "$notes"; then
    echo "$code" >"$infra/.published-test-apk"
    rm -f "$failed"
  else
    echo "$code" >"$failed"
    echo "!! Test app $name was not published (see above). Fix it, then: rm $failed" >&2
  fi
  rm -rf "$tmp"
}

# Everything runs inside main() so bash has read the whole file before the checkout replaces it.
main() {
  set -euo pipefail

  local infra repo
  infra="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  repo="$(cd "$infra/.." && pwd)"

  # The timer and a manual run must not deploy at the same time.
  exec 9>"$repo/.git/gebi-auto-deploy.lock"
  if ! flock -n 9; then
    echo "Another deploy is already running."
    return 0
  fi

  deploy_production "$infra" "$repo"
  publish_latest_apk "$infra" "$repo" || true
  publish_test_apk "$infra" "$repo" || true
}

main "$@"
exit
