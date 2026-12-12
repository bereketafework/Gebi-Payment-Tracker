# Gebi — payment SMS → verified, shared, in real time

*Gebi (ገቢ) is Amharic for "incoming money", the word Ethiopian bank SMS use when an account is credited
("ገቢ ሆኗል"). Tagline: **Every payment, confirmed.***

Ethiopian shops receive mobile-payment confirmations (CBE, telebirr, BoA, Dashen, Awash, M-Pesa, …) as SMS
on the **owner's phone**. Cashiers can't see them, and fake "payment" screenshots and SMS are common.

Gebi turns the owner's phone into a **capture device**:

1. Bank SMS arrives → parsed on the phone (from, to, amount, reason, bank, balance, reference).
2. Uploaded to the shop's server → **checked against the bank's own receipt endpoint** (amount, receiving
   account, date, status, receipt reuse) → spoofed SMS from personal numbers are flagged.
3. Shared with staff according to **per-person rules** (credit/debit, "only above 500", hide balance, …)
   over the best available channel: **realtime socket → push → SMS → email**, with automatic escalation when
   a phone is offline. The capture phone itself can text staff from its own SIM when the internet is down.

```
 Owner phone (Android)                    Ubuntu server (Docker)                      Staff
 ┌───────────────────┐  HTTPS   ┌──────────────────────────────────────┐  socket  ┌──────────┐
 │ SMS receiver      │────────▶ │ Caddy ─▶ API (NestJS) ─▶ PostgreSQL  │────────▶ │ Android  │
 │ rule engine (v3)  │          │            │  ▲          Valkey      │  push    │ Web PWA  │
 │ Room outbox       │◀──────── │            ▼  │                      │────────▶ │ Cashier  │
 │ offline SMS relay │ commands │        Worker (BullMQ): verify,      │   SMS    │ screen   │
 └───────────────────┘          │        fan-out, escalate, sweeps ────┼────────▶ │ (any     │
                                 │            │                         │  email   │  phone)  │
                                 │            ▼ official receipt URLs   │────────▶ └──────────┘
                                 │   CBE · telebirr · BoA · Dashen · …  │
                                 └──────────────────────────────────────┘
```

## Repository

| Path | What |
|---|---|
| [android/](android/) | Kotlin + Jetpack Compose app: capture, rule engine, offline fallback, staff feed, cashier mode, self-update |
| [backend/](backend/) | NestJS 12 (ESM) + Prisma 7 + PostgreSQL + Valkey/BullMQ + Socket.IO: API and worker |
| [web/](web/) | React 19 PWA: dashboard, cashier mode, receipt verification, members & rules, admin console |
| [rules/](rules/) | **Single source of truth** for SMS parsing (bundle v3) + golden fixtures run against both engines |
| [infra/](infra/) | Docker Compose stack, Caddy, backups, deploy script, Prometheus/Loki/Grafana |
| [docs/](docs/) | [API contract](docs/api-contract.md) · [architecture](docs/architecture.md) · [deployment](docs/deployment.md) · [security](docs/security.md) · [bank verification](docs/verification.md) · [decisions](docs/adr/README.md) |

## Quick start (development)

```bash
docker compose -f infra/docker-compose.dev.yml up -d          # PostgreSQL, Valkey, Mailpit

cd backend && cp .env.example .env && npm ci
npx prisma migrate deploy && npm run dev                       # API + worker on :3000

cd ../web && npm ci && npm run dev                             # http://localhost:5173

cd ../android && ./gradlew installDebug                        # needs Android SDK; set the server URL in the app
```

Checks that CI runs:

```bash
cd backend && npm run typecheck && npm run rules:check && npm test && npm run build
cd web && npm run lint && npm run typecheck && npm test -- --run && npm run build
cd android && ./gradlew testDebugUnitTest assembleDebug
```

## Production

One Ubuntu server, Docker Compose, automatic HTTPS, deploys from GitHub through a self-hosted runner. See
**[docs/deployment.md](docs/deployment.md)**. Merge to `main` → checks pass → server deployed automatically.
Tag `vX.Y.Z` → images on GHCR, signed APK, deploy,
phones offered the update.
