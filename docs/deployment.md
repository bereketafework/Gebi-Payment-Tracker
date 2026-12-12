# Deployment (single Ubuntu server)

Target: Ubuntu 24.04 LTS, 2 vCPU / 4 GB RAM / 40 GB SSD is plenty for hundreds of shops.
Everything runs in Docker; the only host software is Docker, a GitHub Actions runner and cron.

## 0. Try it first: LAN test install (no GitHub, no domain)

Builds the images on the server from a copy of this repo and serves everything over plain HTTP on port 80.
Phones use the **debug** APK (only debug builds allow HTTP) and must be on the same Wi-Fi.

```bash
# on the Ubuntu server, with the repo copied to ~/Gebi
curl -fsSL https://get.docker.com | sh && sudo usermod -aG docker $USER   # then log out and in
cd ~/Gebi && bash infra/scripts/local-test.sh 0911234567                  # your number becomes admin
```

It writes `infra/.env` (fresh secrets, `GEBI_DOMAIN=:80`, `GEBI_PUBLIC_URL=http://<server ip>`,
`SMS_PROVIDER=LOG` so gateway SMS are only logged), builds `gebi-api:local` and `gebi-web:local`, starts
the stack and prints the address. Re-run it after code changes. It refuses to touch an `.env` it did not create.

Then install `android/app/build/outputs/apk/debug/app-debug.apk` (`./gradlew assembleDebug`), enter
`http://<server ip>` on the login screen and follow §5. To test from mobile data instead, put the server
behind a domain or tunnel (§1) and use the normal HTTPS setup below.

## 1. Reachability: the phones must reach the server from mobile data

Capture phones upload over mobile data, so the server must be reachable from the internet with valid TLS.
Pick one:

| Option | When | Notes |
|---|---|---|
| Public domain + port forward 80/443 | Static/public IP at the shop or office | Caddy gets Let's Encrypt certificates automatically |
| Cloudflare Tunnel | No public IP / CGNAT (common on Ethio Telecom fixed lines) | Run `cloudflared` pointing to `http://caddy:80`; set `CADDY_TLS=tls internal` or serve HTTP inside |
| Tailscale Funnel | Small installs, quick start | Public HTTPS URL on `*.ts.net` |
| LAN test (`scripts/local-test.sh`, §0) | Trying it out | Plain HTTP, **debug APK only**, phones on the same Wi-Fi. (`tls internal` does not work for the app: Android apps ignore user-installed CAs) |

**Keep the server in Ethiopia.** telebirr and M-Pesa receipt pages only answer Ethiopian IPs, and
Proclamation 1321/2024 (personal data protection) favours local storage of customer payment data. A server
abroad needs `VERIFICATION_HTTP_PROXY` (an Ethiopian egress proxy) for those two verifiers.

## 2. Prepare the server

```bash
# Docker Engine + compose plugin (official repo)
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER            # re-login afterwards

sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw allow 443/udp && sudo ufw enable

sudo mkdir -p /opt/gebi /srv/gebi/downloads && sudo chown -R $USER /opt/gebi /srv/gebi
git clone https://github.com/<you>/gebi.git /opt/gebi/src && cp -r /opt/gebi/src/infra /opt/gebi/
cd /opt/gebi/infra
cp .env.example .env && ./scripts/gen-secrets.sh >> .env && nano .env   # remove the empty duplicates
chmod 600 .env
```

Set at least: `GEBI_DOMAIN`, `ADMIN_BOOTSTRAP_PHONE`, `GEBI_API_IMAGE` / `GEBI_WEB_IMAGE`
(`ghcr.io/<owner>/gebi-api`, lowercase), and the generated secrets.

Recommended: a fixed rule-signing key, so the Android app can pin it at build time:

```bash
echo "RULES_SIGNING_KEY=$(openssl genpkey -algorithm ed25519 -outform DER | base64 -w0)" >> .env
```

## 3. First start

```bash
cd /opt/gebi/infra
docker login ghcr.io             # only if the GHCR packages are private
./scripts/deploy.sh 1.0.0        # pull, migrate, start, wait for health
```

Open `https://$GEBI_DOMAIN`, register with the `ADMIN_BOOTSTRAP_PHONE` number; that account becomes
the administrator. Then in **Admin → System config** set the SMS gateway (AfroMessage/GeezSMS), SMTP, push.

Get the values the Android build pins:

```bash
curl -s https://$GEBI_DOMAIN/api/v1/rules/public-key    # → keyId, publicKey
```

## 4. CI/CD with a self-hosted runner

```
PR ─────────▶ CI (GitHub-hosted): backend typecheck + rule fixtures + tests + build, migration drift check,
              web lint/typecheck/tests/build, Android unit tests (Kotlin fixtures) + debug build
merge to main ▶ the same checks · images → GHCR as main-<sha> ·
              deploy job on the self-hosted runner (once backend, migrations, web and images pass)
              → backup → migrate → restart → health check → rollback on failure        (server only, no APK)
tag vX.Y.Z ─▶ Release: images → GHCR · signed APK → GitHub release ·
              the same deploy job → APK copied to /downloads and announced to phones (in-app update prompt)
```

Every merge to `main` reaches the server a few minutes later. Merges queue in commit order: a deploy in
progress is never cancelled, and a newer merge replaces an older one still waiting. Android tests do not block
a server deploy, because the APK only ships from tags, so phones are not prompted on every merge.

Runner setup (on the server, as a dedicated user that is in the `docker` group):

1. GitHub → repo → Settings → Actions → Runners → *New self-hosted runner* → Linux; follow the commands
   in `/opt/gebi/runner`; add the label **`gebi`**; install as a service (`sudo ./svc.sh install && sudo ./svc.sh start`).
   Register **one** runner with this label: it runs one job at a time, so deploys from `main` and from tags
   never overlap on the server.
2. The runner only executes the `deploy` jobs of `ci.yml` (pushes to `main`) and `release.yml` (tags and
   manual dispatches). **Never let pull requests from forks run on it**: the docker group is root-equivalent.
   Keep the repository private, or set *Require approval for all outside collaborators*.
3. Create the `production` environment (Settings → Environments), and add the values below. Required
   reviewers there make every deploy, including each merge to `main`, wait for an approval click.

| Kind | Name | Value |
|---|---|---|
| secret | `GEBI_KEYSTORE_BASE64` | `base64 -w0 release.jks` |
| secret | `GEBI_KEYSTORE_PASSWORD`, `GEBI_KEY_ALIAS`, `GEBI_KEY_PASSWORD` | keystore credentials |
| secret | `RELEASE_PUBLISH_TOKEN` | same value as in the server `.env` |
| variable | `GEBI_SERVER_URL` | `https://gebi.example.com` (baked into the APK as the default server) |
| variable | `GEBI_RULES_PUBLIC_KEY`, `GEBI_RULES_KEY_ID` | from `/rules/public-key` |
| **repository** variable | `GEBI_AUTO_DEPLOY` | `true` to deploy every merge to `main` and every release through the runner. Set it under Settings → Secrets and variables → Actions → *Variables* (not on the environment: the job's `if` cannot see environment variables). Set it once the runner is online (a deploy job with no runner waits up to a day and holds back later merges); anything else turns it off |
| variable | `GEBI_HOME`, `GEBI_DOWNLOADS_DIR` | optional; default `/opt/gebi`, `/srv/gebi/downloads` |
| variable | `FIREBASE_APP_ID`, `FIREBASE_API_KEY`, `FIREBASE_PROJECT_ID`, `FIREBASE_SENDER_ID` | optional; enables FCM push in the APK (pair with `firebase.json` on the server) |

Create the keystore once and **back it up**: a lost key means users must uninstall to update.

```bash
keytool -genkeypair -v -keystore release.jks -alias gebi -keyalg RSA -keysize 4096 -validity 10000
```

Release: `git tag v1.1.0 && git push origin v1.1.0`. Redeploy an existing version: *Actions → Release →
Run workflow → version*. Redeploy a `main` build: re-run its *Deploy to the server* job in the CI run, or on the
server `infra/scripts/deploy.sh main-<sha>`. The server's current version is in `infra/.deployed-version`.

### Without a runner (public repository, home server)

A self-hosted runner on a public repository is a risk (see step 2 above). Instead, the server can fetch each
release itself. When every check passes on `main`, CI's *Release to production* job moves the `production`
branch to that commit. A systemd timer on the server checks that branch every 2 minutes, downloads the
`main-<sha>` images and runs `deploy.sh` (backup, migrate, restart, health check, rollback). No inbound access
and no GitHub secrets are needed on the server, as long as the GHCR packages are public; for private packages,
run `docker login ghcr.io` once as the server user with a token that has `read:packages`.

On the server, in a clone of this repository that has `infra/.env`:

```bash
git pull
sudo bash infra/scripts/install-auto-deploy.sh     # sets GEBI_API_IMAGE/GEBI_WEB_IMAGE to GHCR, starts the timer
journalctl -u gebi-auto-deploy -f                  # follow deploys
```

The clone then follows `production` (detached HEAD), so don't edit tracked files there. Untracked files such as
`infra/.env` and `infra/docker-compose.override.yml` are kept. A release that fails to deploy is rolled back and
skipped until `production` moves again; retry it with `rm .git/gebi-deploy-failed && bash infra/scripts/auto-deploy.sh`.
Leave `GEBI_AUTO_DEPLOY` unset so the runner jobs stay off.

**The Android app.** The same timer publishes the APK of the newest GitHub release. Push a tag
(`git tag v1.1.0 && git push origin v1.1.0`): *Release* builds the signed APK and attaches it to the GitHub
release, with `SHA256SUMS`. Within 2 minutes of the release appearing, the server downloads the APK, checks it,
copies it to the downloads folder and registers it with the release notes. The `/download` page then offers it,
and phones are offered the update. This needs the keystore secrets and `GEBI_SERVER_URL` from the table above.
The GitHub secret `RELEASE_PUBLISH_TOKEN` is not needed: the server uses the one in its own `.env`.
An APK that could not be published is skipped until the next release; retry it with
`rm .git/gebi-apk-failed && bash infra/scripts/auto-deploy.sh`.

Publish any other APK by hand, for example a test build (the version code must be the one it was built with:
`X.Y.Z` → `X*10000 + Y*100 + Z`, and a plain `./gradlew assembleDebug` build has version code 1):

```bash
bash infra/scripts/publish-apk.sh ~/gebi-1.1.0.apk 1.1.0          # a release APK
bash infra/scripts/publish-apk.sh ~/app-debug.apk 1.0.0-debug 1   # a debug APK, for an http:// test server
```

A release APK only connects over HTTPS. On a LAN test server (`http://<ip>`, §0) phones need the debug APK.

**Test apps on every merge.** CI builds the debug app of every merge to `main` as `test-<run>-debug`
(version code 1000 + run number, so each one is an update of the last) and puts it on the rolling GitHub
prerelease `test-build`, after the server release. A server with `GEBI_TEST_BUILDS=true` in `infra/.env` then
publishes it on `/download` within 2 minutes, with the merge's commit message as release notes, and test
phones are offered the update. Release APKs from tags are unaffected (`/releases/latest` ignores prereleases).

A phone only installs an update signed with the same key as the app it has, so CI signs test apps with one
shared debug keystore. Use the one your own builds already use, so the test app on your phones keeps updating:

1. On the PC that built the installed test app, copy the keystore as base64 (PowerShell):
   `[Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:USERPROFILE\.android\debug.keystore")) | Set-Clipboard`
   (Linux/macOS: `base64 -w0 ~/.android/debug.keystore`).
2. GitHub → Settings → Secrets and variables → Actions → *New repository secret*: `GEBI_DEBUG_KEYSTORE_BASE64`.
3. On the server: `echo GEBI_TEST_BUILDS=true >> ~/gebi/infra/.env` (path of your clone).

Without the secret, CI still runs and warns "Test app not published". Anyone holding this keystore can sign an
update of the **test** app (`et.gebi.app.debug`), so keep it to test phones; release builds use their own key.
Retry a test app that could not be published: `rm .git/gebi-test-apk-failed && bash infra/scripts/auto-deploy.sh`.

## 5. Android installation (sideloaded)

The app needs `RECEIVE_SMS`/`READ_SMS`/`SEND_SMS`, which Google Play only grants to default SMS apps, so
Gebi is distributed as a signed APK from `https://$GEBI_DOMAIN/downloads/` and updates itself.

On each capture phone:

1. Install the APK and allow "install unknown apps" for the browser.
2. **Android 13+ restricted settings:** sideloaded apps can't get SMS permission at first. Settings → Apps →
   Gebi → ⋮ → *Allow restricted settings*, then grant SMS and notifications. The in-app onboarding walks
   through this.
3. Disable battery optimization for Gebi, and on Tecno/Infinix/itel/Xiaomi/Samsung also enable autostart
   and "no restrictions" (the onboarding wizard opens the right screens). Otherwise the OS kills the app and
   payments are missed; the server alerts managers when a capture phone stops checking in (`device.alert`).
4. Log in, choose **This phone captures payments for → shop**.

Staff phones only need notifications (no SMS permission), or they can use the web PWA.

## 6. Backups and restore

```bash
crontab -e
30 2 * * * /opt/gebi/infra/scripts/backup.sh nightly >> /var/log/gebi-backup.log 2>&1
```

Backups land in `/opt/gebi/infra/backups` (14 days kept). **Copy them off the machine** (rclone to
cloud storage or rsync to another box). Every deploy also takes a `pre-<version>` backup.
Restore: `./scripts/restore.sh backups/<file>.dump` (stops api/worker, restores, starts them).

Also back up: `infra/.env` (without `DATA_ENCRYPTION_KEY` stored secrets can't be decrypted), the APK
keystore, `infra/secrets/`.

## 7. Monitoring

```bash
docker compose --profile observability up -d
```

Grafana at `https://$GEBI_DOMAIN/grafana/` (LAN only by default). Prometheus scrapes `api:3000/metrics` and
`worker:9464/metrics`; Alloy ships all container logs to Loki. Alerts (in `infra/observability/alerts.yml`):
API or worker down, 5xx rate, bank endpoint unreachable for 30 min, SMS fallback failing.

Useful metrics: `gebi_ingest_total`, `gebi_verification_total{provider,status}`,
`gebi_verification_duration_seconds`, `gebi_delivery_total{channel,status}`, `gebi_http_request_duration_seconds`.

## 8. Upgrades and rollback

`deploy.sh` takes a backup, runs `prisma migrate deploy`, restarts and waits for `/health/ready`. If the
API is not healthy within 150 s it starts the previous version's containers again. **Migrations are not
rolled back**, so keep them additive (add columns and tables; drop in a later release).

Updating the parser without an app release: Admin → Rules → publish a new bundle (fixtures must pass);
phones fetch it on their next heartbeat and verify the signature.
