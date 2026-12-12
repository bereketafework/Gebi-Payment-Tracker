# Gebi API Contract (v1)

Single source of truth shared by `backend/` (NestJS), `web/` (React PWA) and `android/` (Kotlin).
Any change here must be reflected in all three. Breaking changes require a new version prefix.

- Base URL: `https://<host>/api/v1`
- Realtime: Socket.IO, path `/socket.io`, namespace `/rt`
- Content type: `application/json; charset=utf-8`
- Time: ISO-8601 UTC strings (`2026-12-10T08:15:00.000Z`). Display in `Africa/Addis_Ababa` (EAT, UTC+3); clients may also render the Ethiopian calendar.
- IDs: UUID strings (v7, time ordered).
- Money: **decimal strings** with 2 fraction digits (`"1500.00"`). Never floats on the wire.
- Enums are UPPER_SNAKE strings.

## 1. Conventions

### 1.1 Auth
`Authorization: Bearer <accessToken>` (JWT, 15 min). Refresh tokens are opaque, rotating, 30 days, single use.
A reused (already rotated) refresh token revokes the whole token family (theft detection).

### 1.2 Errors
Every non-2xx response:
```json
{ "error": { "code": "VALIDATION_FAILED", "message": "amount must be positive", "details": [{ "field": "amount", "issue": "min" }] }, "requestId": "01J..." }
```
Codes: `VALIDATION_FAILED`(400) `UNAUTHENTICATED`(401) `FORBIDDEN`(403) `NOT_FOUND`(404) `CONFLICT`(409) `PAYLOAD_TOO_LARGE`(413) `UNPROCESSABLE`(422) `RATE_LIMITED`(429) `UPSTREAM_UNAVAILABLE`(502) `INTERNAL`(500).

### 1.3 Pagination
Cursor based: `?limit=50&cursor=<opaque>` → `{ "items": [...], "nextCursor": "..." | null }`.

### 1.4 Idempotency
Mutations that a mobile client may retry accept `Idempotency-Key: <string ≤ 128>`. Same key + same route within 24 h returns the original response.

### 1.5 Headers sent by clients
`X-Client: android/1.0.0 (versionCode 1)` or `web/1.0.0`, `X-Installation-Id: <uuid>` (Android).

## 2. Enums

| Enum | Values |
|---|---|
| `Role` | `OWNER`, `MANAGER`, `CASHIER`, `VIEWER` |
| `MemberStatus` | `INVITED`, `ACTIVE`, `DECLINED`, `REMOVED` |
| `Direction` | `CREDIT` (money in), `DEBIT` (money out) |
| `TxType` | `TRANSFER`, `PAYMENT`, `DEPOSIT`, `WITHDRAWAL`, `AIRTIME`, `FEE`, `FALLBACK`, `OTHER` |
| `ParseSource` | `PATTERN`, `FALLBACK`, `MANUAL`, `SERVER` |
| `VerificationStatus` | `PENDING`, `VERIFIED`, `MISMATCH`, `NOT_FOUND`, `UNREACHABLE`, `UNSUPPORTED`, `SKIPPED`, `ERROR` |
| `TxFlag` | `SPOOF_SUSPECT` (bank-like text from a non-whitelisted sender), `DUPLICATE_REFERENCE`, `AMOUNT_MISMATCH`, `ACCOUNT_MISMATCH`, `LATE_CAPTURE` (> 10 min between SMS and capture), `UNKNOWN_FORMAT` |
| `Channel` | `REALTIME`, `PUSH`, `SMS`, `EMAIL` |
| `DeliveryStatus` | `PENDING`, `SENT`, `DELIVERED`, `SEEN`, `FAILED`, `SKIPPED`, `CANCELLED` |
| `SmsFallbackMode` | `OFF`, `DEVICE` (owner phone SIM), `GATEWAY` (server SMS provider), `DEVICE_THEN_GATEWAY` |
| `Platform` | `ANDROID`, `WEB`, `IOS` |
| `PushProvider` | `FCM`, `UNIFIEDPUSH`, `WEBPUSH`, `NONE` |
| `ExpectedStatus` | `OPEN`, `MATCHED`, `EXPIRED`, `CANCELLED` |

## 3. Shared objects

### 3.1 User / PublicUser
```json
{ "id": "uuid", "fullName": "Abebe Kebede", "username": "abebe", "phone": "+251911223344", "email": "a@x.et",
  "isAdmin": false, "locale": "en", "createdAt": "..." }
```
PublicUser (search results): `{ "id", "fullName", "username", "phoneMasked": "+2519****3344" }`

### 3.2 Tokens
```json
{ "accessToken": "jwt", "refreshToken": "opaque", "expiresIn": 900 }
```

### 3.3 Shop
```json
{ "id": "uuid", "name": "Bole Mini Market", "description": null, "myRole": "OWNER", "createdAt": "...",
  "settings": ShopSettings }
```

### 3.4 ShopSettings (all optional on PATCH, deep-merged)
```json
{
  "timezone": "Africa/Addis_Ababa",
  "currency": "ETB",
  "escalation": {
    "smsAfterSeconds": 45,           // send SMS if not DELIVERED via realtime/push within N s
    "emailAfterSeconds": 300,        // send email if not SEEN within N s
    "smsImmediatelyWhenOffline": true // recipient has no live socket and no push token -> SMS at t0
  },
  "smsFallback": { "mode": "DEVICE_THEN_GATEWAY", "maxPerDay": 200 },
  "smsTemplate": "{dirSign}{amount} {currency} {bank} {fromTo} {counterparty}. Ref {reference}. {verification}{balanceText}",
  "verification": { "auto": true, "requireForNotify": false, "amountTolerance": "0.00" },
  "capture": { "silentAlertMinutes": 120, "storeRawSms": false, "lateCaptureMinutes": 10 },
  "fraud": { "rejectNumericSenders": true, "flagDuplicateReference": true },
  "sharing": {                       // rules for everyone in the shop (see below); this is the default: no limit
    "directions": ["CREDIT", "DEBIT"],
    "providers": [],                 // provider keys members may see; [] = every bank and wallet
    "minAmount": null, "maxAmount": null,
    "fields": { "showBalance": true, "showCounterparty": true, "showReason": true,
                "showReference": true, "showAccount": true, "showFee": true }
  }
}
```

`sharing` is a ceiling over every member's own ShareRule, for every role except `OWNER` (managers included).
The effective rule is the intersection: directions and banks intersect (a member left with no bank sees
nothing), the amount band is the narrower one, and a field is shown only if both allow it. For managers,
who otherwise see every transaction, it also limits the feed, history, detail and stats. Owners always see
everything. Only an owner may change `sharing`: a PATCH from a manager that changes it gets `403`.
`captureConfig.recipients[].rule` is already narrowed, so the phone's offline SMS fallback follows it too.

### 3.5 Member + ShareRule
```json
{ "id": "uuid", "shopId": "uuid", "user": PublicUser, "role": "CASHIER", "status": "ACTIVE",
  "invitedBy": "uuid", "createdAt": "...", "rule": ShareRule }
```
```json
ShareRule {
  "enabled": true,
  "directions": ["CREDIT"],          // subset of Direction; [] = none
  "minAmount": "500.00",             // null = no lower bound (inclusive)
  "maxAmount": null,                 // null = no upper bound (inclusive)
  "providers": [],                   // provider keys; [] = all
  "accountIds": [],                  // ShopAccount ids; [] = all
  "fields": { "showBalance": false, "showCounterparty": true, "showReason": true,
              "showReference": true, "showAccount": false, "showFee": false },
  "channels": { "REALTIME": true, "PUSH": true, "SMS": true, "EMAIL": false },
  "smsPhone": null,                  // override; defaults to user's phone
  "email": null,                     // override; defaults to user's email
  "quietHours": null                 // { "start": "22:00", "end": "06:00" } -> no SMS/EMAIL in window (EAT)
}
```
Owners/managers always see all fields of every shop transaction in lists (rules apply to *notifications* for them).
Cashiers/viewers see only transactions matching their rule, projected with their `fields` mask.

### 3.6 ShopAccount (monitored bank account/wallet)
```json
{ "id": "uuid", "provider": "cbe", "label": "Main CBE", "accountSuffix": "6171", "holderName": "ABEBE KEBEDE", "active": true }
```

### 3.7 Device
```json
{ "id": "uuid", "installationId": "uuid", "platform": "ANDROID", "name": "TECNO KI7", "model": "KI7",
  "osVersion": "14", "appVersion": "1.0.0", "pushProvider": "FCM", "hasPushToken": true,
  "captureShopId": "uuid|null", "capabilities": { "smsCapture": true, "smsSend": true },
  "health": DeviceHealth, "lastSeenAt": "..." }
```
```json
DeviceHealth { "smsPermission": true, "notificationPermission": true, "batteryOptimizationIgnored": true,
  "notificationListener": false, "lastSmsAt": "...", "pendingOutbox": 0, "simCount": 2, "oem": "TECNO",
  "uploadProviders": ["cbe", "telebirr"] }
```
`uploadProviders`: the banks (provider keys; `custom` = unknown senders) this phone sends, chosen on the phone. `null`,
or absent on older apps, means every bank. Transactions from other banks never leave the phone. Display only: the
server cannot set it. The heartbeat schema is strict, so the server must be deployed before an app that sends this field.

### 3.8 TransactionView (projected per viewer; hidden fields are `null` and listed in `hidden`)
```json
{
  "id": "uuid", "shopId": "uuid", "shopName": "Bole Mini Market",
  "provider": "cbe", "providerName": "Commercial Bank of Ethiopia",
  "direction": "CREDIT", "type": "TRANSFER",
  "amount": "1500.00", "currency": "ETB", "fee": null,
  "counterparty": "ABEBE KEBEDE", "counterpartyAccount": null,
  "reference": "FT24345ABCDE", "reason": "Payment for goods",
  "balance": null, "accountId": "uuid|null",
  "occurredAt": "...", "receivedAt": "...", "createdAt": "...",
  "parseSource": "PATTERN", "ruleVersion": 3,
  "verification": VerificationSummary,
  "flags": ["LATE_CAPTURE"],
  "hidden": ["balance", "counterpartyAccount"],
  "summary": "+1,500.00 ETB CBE from ABEBE KEBEDE · Ref FT24345ABCDE",
  "capturedBy": { "deviceId": "uuid", "deviceName": "TECNO KI7" },
  "cursor": "opaque"
}
```
```json
VerificationSummary { "status": "VERIFIED", "checkedAt": "...", "payerName": "ABEBE KEBEDE",
  "receiverName": "BOLE MINI MARKET", "verifiedAmount": "1500.00", "sourceUrl": "https://...",
  "checks": [{ "name": "AMOUNT_MATCH", "ok": true, "detail": null }] }
```

### 3.9 Delivery
```json
{ "id": "uuid", "transactionId": "uuid", "userId": "uuid", "channel": "SMS", "status": "SENT",
  "attempts": 1, "provider": "DEVICE", "error": null, "createdAt": "...", "updatedAt": "..." }
```

## 4. REST endpoints

### 4.1 Auth & profile
| Method | Path | Body → Response |
|---|---|---|
| POST | `/auth/register` | `{ fullName, phone, password, email?, username? }` → `{ user, tokens }` |
| POST | `/auth/login` | `{ identifier, password }` (identifier = phone/email/username) → `{ user, tokens }` |
| POST | `/auth/refresh` | `{ refreshToken }` → `{ tokens }` |
| POST | `/auth/logout` | `{ refreshToken }` → 204 |
| GET | `/me` | → `User` |
| PATCH | `/me` | `{ fullName?, email?, username?, locale? }` → `User` |
| POST | `/me/password` | `{ currentPassword, newPassword }` → 204 |
| GET | `/users/search?q=` | q = exact phone / exact email / username prefix (≥ 3 chars) → `PublicUser[]` (max 10) |

Phone numbers are normalized to E.164 (`0911…`, `911…`, `251911…` → `+251911…`). Password ≥ 8 chars.

### 4.2 Devices
| Method | Path | Body → Response |
|---|---|---|
| POST | `/devices` | upsert by installationId: `{ installationId, platform, name?, model?, osVersion?, appVersion?, pushProvider?, pushToken?, capabilities? }` → `Device` |
| GET | `/devices` | my devices → `Device[]` |
| PATCH | `/devices/:id` | `{ name?, pushProvider?, pushToken?, captureShopId? (OWNER/MANAGER of that shop only), capabilities? }` → `Device` |
| DELETE | `/devices/:id` | → 204 |
| POST | `/devices/:id/heartbeat` | `DeviceHealth & { appVersion? }` → `{ serverTime, ruleBundleVersion, latestAppVersionCode }` |
| POST | `/devices/:id/sms-jobs/:jobId/result` | `{ status: "SENT"\|"FAILED", error? }` → 204 |

### 4.3 Shops, members, rules, accounts
| Method | Path | Notes |
|---|---|---|
| POST | `/shops` | `{ name, description? }` → `Shop` (caller = OWNER, gets default rule: all directions, all fields) |
| GET | `/shops` | → `Shop[]` (ACTIVE memberships) |
| GET | `/shops/:shopId` | → `Shop` |
| PATCH | `/shops/:shopId` | OWNER/MANAGER: `{ name?, description?, settings?: Partial<ShopSettings> }` |
| DELETE | `/shops/:shopId` | OWNER only |
| GET | `/shops/:shopId/members` | → `Member[]` |
| POST | `/shops/:shopId/members` | OWNER/MANAGER: `{ userId, role, rule?: Partial<ShareRule> }` → `Member` (status INVITED). MANAGER cannot invite OWNER/MANAGER. |
| PATCH | `/shops/:shopId/members/:memberId` | `{ role? }` → `Member` |
| DELETE | `/shops/:shopId/members/:memberId` | remove (status REMOVED). Members may remove themselves (leave). |
| GET | `/shops/:shopId/members/:memberId/rule` | → `ShareRule` |
| PUT | `/shops/:shopId/members/:memberId/rule` | full `ShareRule` → `ShareRule` |
| GET | `/me/invitations` | → `Member[]` with `shop` embedded |
| POST | `/invitations/:memberId/accept` | → `Member` |
| POST | `/invitations/:memberId/decline` | → 204 |
| GET/POST | `/shops/:shopId/accounts` | `ShopAccount` CRUD |
| PATCH/DELETE | `/shops/:shopId/accounts/:accountId` | |
| GET | `/shops/:shopId/capture-config` | for the capture phone's **offline fallback**: `{ shopId, settings, accounts, recipients: [{ userId, fullName, smsPhone, rule }], ruleBundleVersion, updatedAt }` (OWNER/MANAGER only) |
| GET | `/shops/:shopId/devices` | capture devices + health (OWNER/MANAGER) |
| GET | `/shops/:shopId/stats?from&to` | `{ totals: { credit, debit, count }, byProvider: [...], byDay: [...], verification: {...} }` |

### 4.4 Transactions
| Method | Path | Notes |
|---|---|---|
| POST | `/shops/:shopId/transactions/ingest` | capture device only: the caller must be OWNER/MANAGER and `deviceId` must be one of the caller's devices with `captureShopId == shopId` (set via `PATCH /devices/:id`), else 403. Optional fields are omitted, never `null`. `deviceDeliveries` are merged even when the ingest is a duplicate. Header `Idempotency-Key`. Body `IngestTransaction` → `{ id, duplicate, verificationStatus, flags }` |
| POST | `/shops/:shopId/transactions/ingest/batch` | `{ items: IngestTransaction[] }` (≤ 50) → `{ results: [{ clientId, id, duplicate, error? }] }` |
| GET | `/shops/:shopId/transactions` | filters: `direction, provider, status (VerificationStatus), from, to, q, minAmount, maxAmount, cursor, limit` → page of `TransactionView` |
| GET | `/shops/:shopId/transactions/:id` | → `TransactionView` (+ `deliveries: Delivery[]` for OWNER/MANAGER) |
| POST | `/shops/:shopId/transactions/:id/verify` | re-run verification → `TransactionView` |
| POST | `/shops/:shopId/transactions/manual` | OWNER/MANAGER: `{ provider, direction, amount, reference?, counterparty?, reason?, occurredAt? }` (cash or forgotten SMS). Use provider `"cash"` for cash sales. |
| GET | `/feed?cursor&limit` | everything visible to me across shops, newest first; used for resync after reconnect |
| POST | `/deliveries/ack` | `{ acks: [{ deliveryId?, transactionId?, state: "DELIVERED"\|"SEEN", channel }] }` → 204. Idempotent; `transactionId` form acks all my deliveries for that tx. |

```json
IngestTransaction {
  "clientId": "uuid",                 // device-generated, stable across retries
  "deviceId": "uuid",
  "provider": "cbe", "direction": "CREDIT", "type": "TRANSFER",
  "amount": "1500.00", "currency": "ETB",
  "counterparty": "ABEBE KEBEDE", "counterpartyAccount": "1****6171",
  "reference": "FT24345ABCDE", "receiptUrl": "https://apps.cbe.com.et:100/?id=FT24345ABCDE12345678",
  "reason": null, "balance": "23500.75", "fee": null,
  "accountSuffix": "6171",
  "occurredAt": "...", "receivedAt": "...",
  "sender": "CBE",                    // raw originating address
  "simSlot": 0,
  "rawBody": null,                    // only when settings.capture.storeRawSms = true
  "parse": { "source": "PATTERN", "ruleVersion": 3, "patternId": "cbe.credit.v1", "confidence": 0.95 },
  "deviceFlags": ["SPOOF_SUSPECT"],
  "deviceDeliveries": [ { "userId": "uuid", "channel": "SMS", "status": "SENT", "at": "..." } ]  // SMS already sent by phone while offline
}
```
Server dedupe key (unique per shop): `ref:{provider}:{direction}:{reference}` when a reference is present, else `cid:{clientId}`. A duplicate ingest returns the existing transaction with `duplicate: true`.

### 4.5 Verification
| Method | Path | Notes |
|---|---|---|
| GET | `/verification/providers` | → `[{ id, name, type, status: "WORKING"\|"BETA"\|"GEO_RESTRICTED"\|"DISABLED", requiresAccount, accountDigits, requiresPhone, inputHint }]` |
| POST | `/verification/verify` | `{ provider?, reference?, receiptUrl?, qrData?, accountSuffix?, phoneNumber?, shopId?, expectedAmount?, direction?, occurredAt? }` → `VerificationResult`. Provider auto-detected from URL/QR if omitted (a rule-bundle key such as `telebirr` also works). `direction` and `occurredAt` describe a payment from the caller's own SMS (personal use): money out is not checked against a shop account, and the date check uses `occurredAt`. Without `shopId`, `direction` defaults to none. Rate limited (30/min/user). |
| GET | `/verification/:id` | → `VerificationResult` |
| GET | `/shops/:shopId/verifications?cursor` | history for the shop |

```json
VerificationResult {
  "id": "uuid", "status": "VERIFIED", "provider": "cbe", "reference": "FT24345ABCDE",
  "amount": "1500.00", "currency": "ETB",
  "payerName": "ABEBE KEBEDE", "payerAccount": "1****1234",
  "receiverName": "BOLE MINI MARKET", "receiverAccount": "1****6171",
  "date": "2026-12-10T08:15:00.000Z", "reason": "Payment",
  "sourceUrl": "https://...", "receiptSha256": "hex", "cached": false, "durationMs": 812,
  "checks": [ { "name": "AMOUNT_MATCH", "ok": true }, { "name": "RECEIVER_ACCOUNT_MATCH", "ok": true },
              { "name": "REFERENCE_UNUSED", "ok": false, "detail": "Already used by tx 0193..." } ],
  "error": null, "createdAt": "..."
}
```
Security: server **never fetches user-supplied URLs**; it extracts provider + reference from them and rebuilds the official URL.

### 4.6 Expected payments ("waiting for payment")
| Method | Path | Notes |
|---|---|---|
| POST | `/shops/:shopId/expected-payments` | `{ amount, tolerance?: "0.00", provider?, note?, expiresInMinutes?: 30 }` → `ExpectedPayment` |
| GET | `/shops/:shopId/expected-payments?status=OPEN` | |
| DELETE | `/shops/:shopId/expected-payments/:id` | cancel |

`ExpectedPayment { id, shopId, amount, tolerance, provider, note, status, createdBy, matchedTransactionId, expiresAt, createdAt }`.
Matching: first OPEN item (oldest first) with same provider (or null) and `|amount - tx.amount| ≤ tolerance`, CREDIT only.

### 4.7 Rules (parser bundle)
| Method | Path | Notes |
|---|---|---|
| GET | `/rules/bundle?currentVersion=N` | 204 if not newer; else `{ version, minAppVersion, createdAt, expiresAt, keyId, bundle: "<json string>", signature: "<base64 Ed25519 of UTF-8 bundle string>" }` |
| GET | `/rules/public-key` | `{ keyId, algorithm: "Ed25519", publicKey: "<base64 raw 32 bytes>" }` |
| POST | `/rules/unknown` | consented unknown-format report: `{ sender, skeleton, skeletonHash, providerGuess? }` → 202 |
| POST | `/admin/rules/bundles` | admin: `{ bundle: object, notes? }` → publishes version N+1 (server validates against fixtures first) |
| GET | `/admin/rules/unknown` | admin: clustered unknown templates |
| GET | `/admin/rules/current` | admin: `{ version, createdAt, keyId, bundle: object }` of the live bundle |
| GET | `/admin/rules/bundles` | admin: version history `[{ version, createdAt, createdBy, notes, keyId }]` |

### 4.8 App updates (self-hosted APK)
`GET /app/android/latest` → `{ versionCode, versionName, url, sha256, sizeBytes, minSupportedVersionCode, changelog, publishedAt }`
| Method | Path | Notes |
|---|---|---|
| GET | `/app/android/latest` | public; 404 when nothing is published. `url` is absolute (served by Caddy from `/downloads/`) |
| GET | `/admin/app/android` | admin: last 50 releases, newest first |
| POST | `/admin/app/android` | admin: `{ versionCode, versionName, url, sha256, sizeBytes?, minSupportedVersionCode?, changelog? }`. `url` must be `/downloads/...` on this server. Same versionCode = update |
| POST | `/app/android/releases` | CI only: same body, header `X-Release-Token: $RELEASE_PUBLISH_TOKEN` |

### 4.9 Admin & ops
| Method | Path | Notes |
|---|---|---|
| GET/PUT | `/admin/config` | system config (SMS gateway, SMTP, push, verification overrides). PUT deep-merges a partial object. Secrets are write-only: GET returns them masked (`••••1234`); sending the masked value back keeps the stored secret. To remove a verification provider override, PUT `{ "verification": { "providers": { "cbe": null } } }`. |
| GET | `/admin/stats` | `{ users, shops, captureDevices: { total, online, silent }, last24h: { transactions, verifications[], deliveries[], sms[] }, unknownTemplates, queues }` |
| GET | `/admin/users?q&limit` | admin: search users (phone masked) |
| PATCH | `/admin/users/:id` | admin: `{ disabled?, isAdmin? }`; disabling revokes all refresh tokens and cuts live sockets within the access-token TTL |
| GET | `/health/live`, `/health/ready` | no auth |
| GET | `/metrics` | Prometheus; only from internal network (Caddy blocks it publicly) |

## 5. Realtime (Socket.IO)

Connect: `io("https://<host>/rt", { path: "/socket.io", auth: { token: accessToken, deviceId? }, transports: ["websocket"] })`.
Auth is checked in the handshake. A bad/expired token rejects the connection: the client gets `connect_error` with `err.message === "UNAUTHENTICATED"` (`err.data = { code, message }`). A connected socket is disconnected by the server when its access token expires: it first receives `error` `{ code: "UNAUTHENTICATED" }`. In both cases the client refreshes the token and reconnects **manually** (Socket.IO does not auto-reconnect after a server-side disconnect).

Rooms joined automatically: `user:<userId>` and `device:<deviceId>` (if `auth.deviceId` is one of the caller's devices). Every event is addressed to individual users, so membership/rule changes apply immediately.

### Server → client
| Event | Payload |
|---|---|
| `transaction.new` | `{ deliveryId, transaction: TransactionView }` → client MUST ack (below) |
| `transaction.updated` | `{ transaction: TransactionView }` (e.g. verification finished) |
| `expected.matched` | `{ expectedPayment: ExpectedPayment, transaction: TransactionView }` |
| `member.invited` | `{ member: Member, shop: Shop }` |
| `device.sms.send` | `{ jobId, to, body, deliveryId }` — only to capture devices acting as SMS gateway |
| `device.alert` | `{ shopId, deviceId, type: "CAPTURE_SILENT"\|"PERMISSION_LOST", detail }` |
| `rules.updated` | `{ version }` |

### Client → server
| Event | Payload | Ack |
|---|---|---|
| `ack` | `{ deliveryId, state: "DELIVERED"\|"SEEN" }` | callback `{ ok: true }` |
| `sync` | `{ cursor }` | callback `{ items: TransactionView[], nextCursor }` |
| `ping` | `{}` | callback `{ serverTime }` |

Presence = at least one connected socket for the user (Redis set, TTL refreshed by heartbeats).

## 6. Push payload (FCM data message, high priority, ≤ 4 KB)
```json
{ "type": "transaction.new", "deliveryId": "uuid", "transactionId": "uuid", "shopId": "uuid",
  "title": "+1,500.00 ETB · CBE", "body": "From ABEBE KEBEDE · Ref FT24345ABCDE · Verified ✓",
  "direction": "CREDIT", "amount": "1500.00", "provider": "cbe", "verification": "VERIFIED", "sentAt": "..." }
```
Other types: `transaction.updated`, `device.sms.send` (`jobId,to,body,deliveryId`), `device.alert` (`alertType: "CAPTURE_SILENT"|"PERMISSION_LOST", shopId, deviceId, detail, title`), `rules.updated`.
All values are strings (FCM data). The socket `device.alert` event carries the alert kind in `type` (§5); the push uses `type: "device.alert"` + `alertType`.
Client shows a notification with id derived from `transactionId` (duplicates replace, never stack) and POSTs `/deliveries/ack` with `channel: "PUSH"`.

## 7. Delivery escalation (server)
For each (transaction × recipient) passing the recipient's ShareRule:
1. t0: emit `transaction.new` to `user:<id>` (REALTIME) **and** send push (PUSH) in parallel, if those channels are enabled.
2. If the recipient is offline (no socket) **and** has no push token and `smsImmediatelyWhenOffline` → SMS at t0.
3. t0 + `smsAfterSeconds`: if no `DELIVERED` ack for the transaction → SMS (via `smsFallback.mode`: DEVICE = command the shop's capture phone to send from its SIM; GATEWAY = AfroMessage/GeezSMS; DEVICE_THEN_GATEWAY = device first, gateway if the device does not report SENT within 60 s).
4. t0 + `emailAfterSeconds`: if not `SEEN` → email.
5. Quiet hours suppress SMS/EMAIL (not REALTIME/PUSH). Daily SMS cap per shop.
6. If the capture phone already SMS-ed a recipient while offline (`deviceDeliveries`), the server marks that SMS delivery `SENT` and never sends a second SMS.

All timers are delayed jobs that re-check delivery state before acting (at-least-once, idempotent by `deliveryId`).

## 8. SMS template rendering (server gateway SMS **and** the capture phone's offline SMS)
`ShopSettings.smsTemplate` placeholders: `{dirSign}` (+/-), `{direction}` (IN/OUT), `{amount}` (1,500.00), `{currency}`,
`{bank}` (provider shortName), `{fromTo}` ("from" for CREDIT / "to" for DEBIT, empty if no counterparty), `{counterparty}`,
`{reference}` ("-" if hidden/null), `{reason}`, `{balance}`, `{balanceText}` (" Bal 23,500.75" or empty), `{fee}`,
`{time}` (`dd/MM, HH:mm` in shop timezone), `{verification}` ("Verified. " | "" when PENDING | "Check: <STATUS>. "), `{status}`, `{shop}`.
Rules: apply the recipient's `fields` mask first (hidden → null → empty), unknown placeholders → empty, then collapse
whitespace runs to one space, remove whitespace before `.`/`,`, trim. Amounts use thousands separators and 2 decimals.

## 9. Rule bundle format (v3) — shared by Kotlin and TypeScript engines
See `rules/README.md`. Backward compatible with the v2 bundle of `ethio-sms-tracker`. Golden fixtures in `rules/fixtures/*.json` must pass in **both** engines in CI.
