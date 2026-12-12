# Gebi Android

The phone app for Gebi. It has two roles, and one install can do both:

- **Capture phone** (owner or the shop's main phone). It reads bank and wallet SMS, parses them on the phone with the shared rule bundle, saves them to a local outbox, and uploads them to the server. If the server can't be reached, it texts staff directly. It can also act as the shop's SMS gateway.
- **Staff phone.** It gets live payment notifications (Socket.IO while open, FCM in the background), and shows the feed, transaction details, payment checks and expected payments.

Stack: Kotlin 2.1, Jetpack Compose (Material 3), Hilt, Room, WorkManager, DataStore, Retrofit/OkHttp with kotlinx-serialization, socket.io-client, Google Tink and Firebase Messaging. minSdk 26, target/compileSdk 35, JDK 17.

## Build

```bash
cd android
./gradlew testDebugUnitTest assembleDebug          # JVM tests + debug APK (app/build/outputs/apk/debug)
./gradlew assembleRelease -Pgebi.versionCode=12 -Pgebi.versionName=1.2.0   # what CI runs
```

You need JDK 17 and the Android SDK (platform 35, build-tools 35). Point `local.properties` (`sdk.dir=...`) or `ANDROID_HOME` at the SDK.

Debug builds use the application id `et.gebi.app.debug`, so they can be installed next to a release build.

### Rule bundle

`../rules/bundle/bundle.json` is copied into the APK's generated assets (`assets/rules/bundle.json`) at build time by the `copyRuleBundle` task, so every build ships the current bundle. At runtime the app also downloads newer **signed** bundles from `GET /api/v1/rules/bundle` (key pinning is described under Configuration).

### Configuration

Each value is read from a Gradle property (`-P...` or `gradle.properties`) first, then from an environment variable, then a default:

| Gradle property | Env var | Purpose |
|---|---|---|
| `gebi.versionCode` / `gebi.versionName` | `GEBI_VERSION_CODE` / `GEBI_VERSION_NAME` | Version (default 1 / 1.0.0) |
| `gebi.serverUrl` | `GEBI_SERVER_URL` | Default server base URL. Users can change it on the login screen and in Settings. |
| `gebi.keystorePath` | `GEBI_KEYSTORE_PATH` | Release keystore. If it's missing, release builds are signed with the debug key. |
| `gebi.keystorePassword` | `GEBI_KEYSTORE_PASSWORD` | |
| `gebi.keyAlias` | `GEBI_KEY_ALIAS` | |
| `gebi.keyPassword` | `GEBI_KEY_PASSWORD` | |
| `gebi.firebaseAppId` | `FIREBASE_APP_ID` | Firebase is set up in code from these four values. No `google-services.json` is needed. |
| `gebi.firebaseApiKey` | `FIREBASE_API_KEY` | If any of the four is blank, push is turned off. The app still builds and runs, using Socket.IO and polling only. |
| `gebi.firebaseProjectId` | `FIREBASE_PROJECT_ID` | |
| `gebi.firebaseSenderId` | `FIREBASE_SENDER_ID` | |
| `gebi.rulesPublicKey` | `GEBI_RULES_PUBLIC_KEY` | Optional. Pins the rule-signing key (base64 raw 32-byte Ed25519) at build time. |
| `gebi.rulesKeyId` | `GEBI_RULES_KEY_ID` | Optional. The keyId that goes with the pinned key. |

If no build-time key is set, the app pins the key from `GET /rules/public-key` the first time it syncs (trust on first use). After that, bundles signed with any other keyId are rejected until the user picks **Settings → Rules → Reset trusted key**.

## Tests

All tests are plain JVM tests (`app/src/test`). They don't need an emulator or Robolectric.

| Test | Covers |
|---|---|
| `parser/RuleFixturesTest` | Runs **every** case in `../rules/fixtures/*.json` against the Kotlin rule engine. It checks only the keys listed in each case's `expect`, and `expect: null` means the SMS must not parse. These are the same golden files the TypeScript engine on the backend must pass. |
| `parser/BundleSignatureVerifierTest` | Ed25519 bundle signatures: a valid signature passes; tampered text, a wrong key and malformed input are rejected. |
| `domain/ShopDomainTest` | ShareRule matching, quiet hours, field masks and SMS template rendering. Mirrors `backend/test/domain.test.ts`. |
| `capture/FallbackPlannerTest` | Offline SMS fallback: which members get a text, plus mode, spoof/late skips, daily cap, one SMS per phone number and account matching. |
| `capture/CaptureDedupeAndIngestTest` | Outbox dedupe keys, anonymized skeletons, and the ingest payload (clientId and reference sent exactly as parsed; optional fields left out rather than sent as null). |
| `core/FormattersTest` | Phone normalization, money formatting, Ethiopian calendar. |

## How capture works

1. `SmsReceiver` (declared in the manifest, so it fires even if the app was killed) groups the parts of a multipart SMS and inserts a row into the Room **outbox**. Duplicates are dropped by a unique key built from sender, normalized body and a 5-minute time bucket. It then enqueues an **expedited, unique** WorkManager job. The receiver uses `goAsync`, so no work runs on the main thread.
2. `CaptureWorker` parses the SMS with the rule engine. It flags `SPOOF_SUSPECT` (a bank-like SMS from a personal number), `UNKNOWN_FORMAT` and `LATE_CAPTURE`. It saves a local transaction, notifies the phone owner, then queues the upload and a fallback check — but only for banks the user sends (see below).

**Banks to send** (Settings → Capture → Banks to send; `UploadPolicy`): *All banks* (the default, and it includes banks added by later rule bundles) or *Only the banks I choose*, plus an *Other senders* entry for payment-like SMS from unknown senders. Every SMS is still parsed and shown on the phone, but a transaction from a bank that isn't selected is saved as `NOT_REQUIRED` and labelled "On this phone only". It is never uploaded, never texted to staff by the offline fallback, never sent as an unknown-format report, and doesn't update the "last bank SMS" time in the heartbeat. The uploader and the fallback check the setting again before acting, so a bank deselected while its messages are still waiting (offline) keeps them back too. Messages already uploaded stay on the server. The heartbeat reports the choice as `uploadProviders` (null = all), which the web Devices page shows; the server can't change it.
3. `UploadWorker` sends `POST /transactions/ingest` with `Idempotency-Key: <clientId>`. Network and 5xx errors are retried with exponential backoff. 4xx errors are marked FAILED, and the user can retry them from Devices.
4. If the upload hasn't succeeded within the fallback window (60 s by default, set in Settings) and the shop's `smsFallback.mode` is `DEVICE` or `DEVICE_THEN_GATEWAY`, the phone texts the matching members itself. It uses the cached capture config, which includes each member's ShareRule and the shop's SMS template. Those sends are reported later in `deviceDeliveries`, so the server won't text the same people again. Upload and fallback can't run on the same transaction at once because of compare-and-set state columns.
5. Every 15 minutes, `ReconcileWorker` scans the SMS inbox for financial messages the receiver missed (for example after a reboot or an OEM kill) and feeds them through the same pipeline. A message already captured within ±10 minutes is matched by body hash, so it isn't captured twice.
6. Every 15 minutes, `HeartbeatWorker` reports device health: permissions, battery optimization, the last SMS seen, app version, SIMs and the banks it sends. The rules sync runs every 12 hours and whenever the server sends `rules.updated`.

**SMS gateway:** when the server sends `device.sms.send` (over Socket.IO or FCM), the phone sends the SMS from the chosen SIM and reports the result to `POST /devices/{id}/sms-jobs/{jobId}/result`. It can be turned off in Settings.

## Permissions and OEM setup (shown in the onboarding wizard)

- **SMS** (`RECEIVE_SMS`, `READ_SMS`; plus `SEND_SMS` for fallback and gateway). On **Android 13+**, a sideloaded APK hits *restricted settings*: SMS permissions stay greyed out until the user opens **App info → ⋮ → Allow restricted settings**. The wizard detects sideloaded installs and walks the user through it. **Android 15** adds an extra confirmation step, which the wizard also explains.
- **Notifications** (`POST_NOTIFICATIONS`, Android 13+).
- **Battery:** the wizard opens `ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS` so the user can choose "Don't optimize". On most phones capture doesn't work reliably without this.
- **OEM autostart and background limits:** there are step-by-step guides with deep links (where the OEM has one) for Tecno, Infinix and itel (Phone Master / auto-start), Samsung (Never sleeping apps), Xiaomi (Autostart + no restrictions), Huawei (App launch → manage manually), and OPPO/vivo. The wizard also suggests **locking Gebi in Recents**.
- **Phone state** (`READ_PHONE_STATE`) is used only to list SIMs, so the user can choose which SIMs to capture from and which to send from.
- **Camera** is used only to scan receipt QR codes on the Verify screen.

## Other features

- Sign in, sign up and token refresh. Tokens are stored encrypted with Tink AEAD, using a key held in the Android Keystore. When a refresh fails, the user is signed out.
- Feed with verification badges, flags (a red warning banner for `SPOOF_SUSPECT`), pull to refresh, and catch-up via `GET /feed` after reconnecting. Staff phones acknowledge deliveries: DELIVERED over socket or push, and SEEN when the transaction is opened or the feed has been on screen for 2 seconds (one batched ack). Opening a payment clears its notification; the feed on screen clears all payment notifications, and with them the launcher badge count. Alerts, invitations and update notices stay until handled.
- Personal use, without a shop: every payment SMS is still parsed, listed and notified on the phone. **Share** (on the payment screen, and as a notification action) sends a plain-text summary through any app: amount, bank, the other party, reference, time, "verified" when it is, and the official receipt link. It never includes the balance, and leaves out fields a share rule hides. **Verify with the bank** checks a payment that never reached a shop (personal, or a bank kept on this phone) through `POST /verification/verify` with its direction and time; the payment itself is not uploaded. Needs an account.
- Airtime: telebirr "You have recharged ETB … airtime for 09…" is a money-out payment of type `AIRTIME` ("Airtime for 09…"). "You received … airtime" notices are not money and are ignored.
- Manual check by reference, account suffix, phone, receipt link or QR. "Waiting for 1,500 ETB" expected payments with a large PAID screen.
- Shop management: members, invitations, roles, an editor for each member's ShareRule (every field), accounts, and the shop settings editor (every field, with an SMS preview). Owners also set the **rules for everyone in this shop** (`settings.sharing`): money in/out, minimum and maximum amount, which banks, and which details members may see. It binds every member except owners; the server enforces it.
- Devices and capture health. Settings: server URL, capture SIMs, banks to send, notification toggles, PIN or biometric lock, Ethiopian calendar, theme, and language (English / አማርኛ).
- Self-hosted updates. `GET /app/android/latest` → download → check the SHA-256 → system install prompt (`REQUEST_INSTALL_PACKAGES`).
