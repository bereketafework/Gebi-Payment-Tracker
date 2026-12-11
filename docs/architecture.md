# Architecture

## Components

| Component | Tech | Responsibility |
|---|---|---|
| Capture app | Android, Kotlin/Compose, Room, WorkManager | Receive bank SMS, parse with the rule bundle, store in an outbox, upload; offline SMS relay; act as the shop's SMS gateway |
| Staff app | same APK | Realtime feed, notifications, acks, cashier mode, receipt check |
| Web | React 19 PWA | Dashboard, cashier screen, members/rules, verification, admin |
| API | NestJS 12 (`APP_ROLE=api`) | REST `/api/v1`, Socket.IO `/rt`, auth, ingest |
| Worker | NestJS 12 (`APP_ROLE=worker`) | BullMQ: verification, fan-out, escalation, maintenance sweeps |
| PostgreSQL 17 | Prisma 7 + `pg` adapter | System of record (money as `DECIMAL(18,2)`, UUIDv7 keys) |
| Valkey 8 | AOF, `noeviction` | Queues, presence, Socket.IO adapter/emitter, throttling |
| Caddy 2 | | TLS, routing, APK downloads; keeps `/metrics` and `/health` private |

`APP_ROLE=all` runs API and worker in one process (small installs, development).

## The life of a payment

```
SMS ─▶ capture phone
        1. RuleEngine.parse(sender, body)            rules/bundle (signed, versioned)
        2. Room outbox (survives reboots/kill)       dedupe: hash(sender, body, minute)
        3. offline? → SMS to staff from own SIM      rules cached via capture-config
        4. POST /shops/:id/transactions/ingest       Idempotency-Key = clientId
                    │
API  ───────────────▼──────────────────────────────────────────────────────────
        5. dedupe key  ref:{provider}:{direction}:{reference} | cid:{clientId}
        6. flags: SPOOF_SUSPECT, UNKNOWN_FORMAT, LATE_CAPTURE, DUPLICATE_REFERENCE
        7. match shop account by suffix; INSERT (+ deviceDeliveries) in one tx
        8. enqueue verify (if provider has a verifier) and fan-out
        9. "waiting for payment" (expected) matched → cashier screen flips to PAID
                    │
Worker ─────────────▼──────────────────────────────────────────────────────────
       10. verify: official receipt URL rebuilt from the reference (never a user URL)
           → checks AMOUNT_MATCH · RECEIVER_ACCOUNT_MATCH · DATE_WINDOW · STATUS_COMPLETED · REFERENCE_UNUSED
           → VERIFIED | MISMATCH | NOT_FOUND | UNREACHABLE (retried) | …
       11. fan-out per member whose rule matches (direction, amount band, providers, accounts)
           REALTIME (online) + PUSH (FCM/UnifiedPush) at t0, field mask applied per member
       12. escalate: no DELIVERED ack after smsAfterSeconds → SMS (capture phone SIM, then gateway)
                     no SEEN ack after emailAfterSeconds    → email
           quiet hours and the shop's daily SMS cap respected
```

If a shop sets `verification.requireForNotify`, fan-out waits for step 10 (bounded: stuck verifications
are released after 20 minutes).

## Delivery guarantees

- **At-least-once with idempotent effects.** BullMQ job ids are deterministic (`fanout_{tx}`,
  `esc_{stage}_{tx}_{user}`), deliveries are unique per (transaction, user, channel), and every handler
  re-reads DB state before acting. A duplicate job is a no-op.
- **Self-healing.** The maintenance sweep re-enqueues fan-outs that never happened (enqueue failure,
  crash) and releases stuck verifications. Nothing depends on a job surviving in Redis alone.
- **Acks move forward only** (PENDING → SENT → DELIVERED → SEEN). An ack on any channel stops escalation
  on the others.
- **Presence** is a Redis set per user/device with a 120 s TTL refreshed by the socket gateway. It decides
  "online" for realtime and "send SMS immediately" for offline staff.

## Rule bundle

`rules/bundle/bundle.json` → seeded into the DB as version N → served **Ed25519-signed** to phones
(`GET /rules/bundle?currentVersion`). Publishing a new version runs every golden fixture first; a failing
fixture rejects the publish. Both engines (Kotlin and TypeScript) run the same fixtures in CI. Phones report
unknown formats as digit-masked skeletons (`POST /rules/unknown`), which admins turn into new patterns.

## Realtime

Socket.IO namespace `/rt`, authenticated in the handshake. Sockets join `user:{id}` and
`device:{id}` only; every event is addressed to individual users, computed from current membership at
emit time, so removing a member takes effect immediately. The worker publishes through
`@socket.io/redis-emitter`; API replicas share rooms through `@socket.io/redis-adapter`.
Sockets are disconnected when their access token expires.

## Scaling

- API: stateless. Run more replicas behind Caddy; sockets work across replicas via the Redis adapter.
  (Rate limiting is per process today: move the throttler to Redis storage before running several API replicas.)
- Worker: run more replicas; BullMQ distributes jobs. Verification concurrency is per worker (6).
- PostgreSQL: the hot paths are indexed (`shopId, createdAt DESC, id` for feeds; `provider, reference`
  for duplicate checks). A single server handles thousands of shops; read replicas are the next step.
- Bank endpoints are the real bottleneck. Receipts are cached (default 24 h) and failures retried with
  backoff, so a bank outage never blocks notifications.

## Data model (summary)

`User` · `RefreshToken` (rotating families) · `Shop` (settings JSON) · `ShopMember` (role + share rule
JSON) · `ShopAccount` · `Device` (capture binding, push token, health) · `Transaction` · `Delivery` ·
`SmsJob` · `Verification` · `ExpectedPayment` · `RuleBundleVersion` · `UnknownTemplate` · `AppRelease`
· `SystemConfig` (encrypted secrets) · `AuditLog`. See [backend/prisma/schema.prisma](../backend/prisma/schema.prisma).
