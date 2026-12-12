# Architecture decision records

Short records of the decisions that shape Gebi. Each one gives the context, the decision and its consequences.

## ADR-001: Native Android capture app, sideloaded

**Context.** Reading SMS in the background reliably needs a manifest broadcast receiver,
`RECEIVE_SMS`/`READ_SMS`, and survival against aggressive OEM battery managers (Tecno, Infinix, itel, Samsung).
Google Play only grants SMS permissions to default SMS apps.
**Decision.** Kotlin + Jetpack Compose, distributed as a signed APK from our own server with in-app updates.
**Consequences.** Android 13+ "restricted settings" step during onboarding; we own update delivery and the
signing key. iOS cannot be a capture device (no SMS access); iPhone staff use the web PWA.

## ADR-002: One rule bundle, two engines, golden fixtures

**Context.** Parsing must work offline on the phone and be re-runnable and auditable on the server.
**Decision.** A JSON regex bundle (`rules/bundle`) is the single source of truth. A Kotlin and a TypeScript
engine implement the same algorithm, and the golden fixtures run against both in CI. Bundles are versioned,
Ed25519-signed and hot-updated on phones; publishing requires all fixtures to pass.
**Consequences.** Format changes by banks are fixed without an app release. Any engine change must keep both
implementations in lockstep.

## ADR-003: Shops with members and per-member share rules

**Context.** The owner decides who sees what: cashiers see incoming payments above a threshold without the
balance; managers see everything.
**Decision.** Shop → members (OWNER/MANAGER/CASHIER/VIEWER, invite → accept) → a share rule per member
(directions, amount band, providers, accounts, field visibility, channels, quiet hours). The server applies
the rule and field mask for every view, push, SMS and email.
**Consequences.** Visibility is enforced server-side. The capture phone caches recipients and rules for its
offline SMS fallback.

## ADR-004: Realtime first, escalate to SMS, then email

**Context.** Staff phones are often offline or have data turned off, but SMS always arrives.
**Decision.** At t0, realtime socket and push in parallel. With no DELIVERED ack after `smsAfterSeconds`, send
SMS (immediately if the user is known to be offline and unpushable). With no SEEN ack after
`emailAfterSeconds`, send email. SMS goes from the capture phone's SIM first (free, works without
internet on the staff side), then a gateway (AfroMessage/GeezSMS).
**Consequences.** Needs acks from clients, presence tracking, and idempotent escalation jobs, all built.

## ADR-005: Verify against official receipt endpoints; never fetch user URLs

**Context.** Fake SMS and edited screenshots are the main fraud vector. Banks expose public receipt pages.
**Decision.** Provider adapters rebuild official URLs from references and tokens, then parse and cross-check
them (amount, receiver account, date, status, reuse). Hosts, TLS and enablement are admin-overridable.
**Consequences.** These are undocumented endpoints that can break; they are monitored by alert. The server
should run in Ethiopia (telebirr/M-Pesa are geo-restricted).

## ADR-006: NestJS 12 (ESM) + Prisma 7 + PostgreSQL + Valkey/BullMQ, one domain module

**Context.** A transactional core (money, dedupe, audit) plus background work (verification, escalation).
**Decision.** NestJS 12 is ESM-only, so the backend is native ESM. Relative imports use `.ts` extensions,
which `tsc` rewrites, so pure modules (the rule engine) also run directly under Node for CI parity checks.
Prisma 7 uses the `pg` driver adapter. One `DomainModule` holds all services; `APP_ROLE` selects api, worker
or both. Every constructor uses an explicit `@Inject` token (no decorator metadata), which avoids ESM
circular-import pitfalls.
**Consequences.** One image for every role; workers scale independently. Vitest replaces Jest.

## ADR-007: Single-server Docker Compose, self-hosted runner, no Watchtower

**Context.** The deployment target is one Ubuntu server on site; the team is small.
**Decision.** Compose stack (Caddy, API, worker, web, PostgreSQL, Valkey; optional Prometheus, Loki, Alloy
and Grafana). Every merge to `main` deploys the server once its checks pass (GHCR images tagged
`main-<sha>`); app releases are tag-driven (`vX.Y.Z`: images, signed APK, deploy). Both deploy through a
self-hosted GitHub runner with a backup, migrations, a health gate and rollback. Watchtower (archived) and
Promtail (EOL) are not used.
**Consequences.** Deploys are auditable: each one is a CI run tied to a commit. `main` must stay deployable,
and migrations additive. The runner host must be protected (no fork PRs).
