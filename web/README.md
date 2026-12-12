# Gebi web dashboard

React PWA for shop owners, managers and cashiers: live payment feed, transaction search, receipt
verification, "waiting for payment" cashier display, shop/member/rule management and the admin
console. It talks only to the Gebi backend, following [`docs/api-contract.md`](../docs/api-contract.md).

Stack: Vite 8, React 19, TypeScript 6 (strict), Tailwind CSS 4, TanStack Query 5, React Router,
socket.io-client, zustand, vite-plugin-pwa, Vitest + Testing Library, ESLint (flat config).

## Quick start

```bash
npm ci
npm run dev          # http://localhost:5173, proxies /api and /socket.io to GEBI_DEV_BACKEND (default http://localhost:3000)
npm run lint
npm test -- --run
npm run build        # tsc -b && vite build → dist/
npm run preview      # serve dist/ locally
npm run icons        # regenerate public/icons/* (pure Node, no image libraries)
```

Node ≥ 20.19 (CI and the Docker build use Node 22). `.npmrc` sets fetch retries for flaky networks.

### Configuration (build time, all optional)

| Variable | Default | Meaning |
|---|---|---|
| `VITE_API_URL` | `/api/v1` | REST base URL. Same origin by default. |
| `VITE_SOCKET_URL` | same origin | Socket.IO origin. The app connects to namespace `/rt` with path `/socket.io`. |
| `GEBI_DEV_BACKEND` | `http://localhost:3000` | Dev server proxy target only (not shipped). |

## Routes

| Path | Page | Who |
|---|---|---|
| `/login`, `/register` | Auth | anonymous |
| `/download` | Latest Android APK (`GET /app/android/latest`): download button, install steps, changelog, SHA-256. Linked from the auth pages, the sidebar and the empty Devices page | anyone |
| `/` | Dashboard: today's totals, live feed, spoof warnings | members |
| `/transactions` | Filters, infinite list, detail drawer (`?tx=<id>`), re-verify, manual add | members (manual add: owner/manager) |
| `/verify` | Manual receipt verification + history | members |
| `/expected` | Waiting payments | members |
| `/cashier` | Fullscreen cashier mode (outside the shell) | members |
| `/stats` | Charts by day and provider, verification mix | members |
| `/members` | Invite, roles, per-member share-rule editor | owner/manager |
| `/accounts` | Monitored accounts CRUD | owner/manager |
| `/devices` | Capture phone health | owner/manager |
| `/settings` | All `ShopSettings` incl. SMS template preview | owner/manager |
| `/shops/new` | Create shop (also shown inline when the user has no shop) | any user |
| `/invitations` | Accept / decline | any user |
| `/profile` | Profile, password, preferences (theme, calendar, language, sound, notifications) | any user |
| `/admin/config`, `/admin/rules`, `/admin/app` | System config, rule bundles + unknown formats, APK releases | `isAdmin` |

## How it works

- **Auth** (`src/lib/api/client.ts`): the access token lives in memory and the refresh token in
  `localStorage` (`gebi.refreshToken`). A 401 triggers one single-flight `POST /auth/refresh`
  shared by all concurrent requests (rotation-safe); a rejected refresh logs the user out, while a
  network failure keeps the session. Every request sends `X-Client: web/<version>`.
- **Realtime** (`src/realtime/manager.ts`): the socket `auth` is a callback, so every handshake
  uses the current token. Per contract §5, a rejected handshake (`connect_error` UNAUTHENTICATED)
  or a server-side disconnect after `error` UNAUTHENTICATED triggers a refresh followed by a
  **manual** `socket.connect()`. A refresh that fails offline is retried with backoff.
  `transaction.new` is acked `DELIVERED` immediately. `SEEN` is sent (batched via
  `POST /deliveries/ack`) only once the row is at least 50% visible in a foreground tab. On every
  (re)connect `GET /feed` backfills what was missed. `transaction.updated`, `expected.matched`,
  `member.invited` and `device.alert` patch the TanStack Query caches. Browser notifications
  (when the tab is hidden) and WebAudio chimes respect the user's preferences.
- **Money** (`src/lib/money.ts`): amounts stay decimal strings. Arithmetic uses BigInt cents and
  floats are used only for chart geometry.
- **Dates** (`src/lib/dates.ts`, `src/lib/ethiopian-calendar.ts`): everything is shown in
  Africa/Addis_Ababa (UTC+3, no DST). The optional Ethiopian calendar uses a JDN-based
  Gregorian↔Ethiopian conversion with unit tests (New Year, Pagume 6 in leap years, Genna,
  Timket, and round trips over 45 years).
- **SMS template preview** (`src/lib/sms-template.ts`) implements contract §8 exactly, plus a GSM-7/UCS-2 segment counter.
- **Charts** are hand-written SVG with a validated palette (light/dark), legends, tooltips,
  keyboard focus and a table view.
- **i18n**: English plus Amharic (partial; falls back to English per key).

## PWA

`vite-plugin-pwa` generates the manifest and a Workbox service worker that precaches the app
shell and assets. Navigations fall back to `index.html` offline. `/api`, `/socket.io`, `/health`
and `/metrics` are never served from cache: payment data is always live. The service worker
auto-updates. Icons in `public/icons` come from `scripts/generate-icons.mjs` (any, maskable,
Apple touch, notification badge).

## Docker

```bash
docker build -t gebi-web .                                   # same-origin API
docker build -t gebi-web --build-arg VITE_API_URL=https://api.example.com/api/v1 \
  --build-arg VITE_SOCKET_URL=https://api.example.com .
docker run -p 8080:8080 gebi-web
```

The build is multi-stage (`node:22-alpine` builds, `nginxinc/nginx-unprivileged` serves as UID
101 on **:8080**). `nginx.conf` provides:
- SPA fallback.
- `Cache-Control: immutable` (1 year) for hashed `/assets/*` and the Workbox runtime.
- `no-cache` for `index.html`, `sw.js` and the manifest.
- gzip, security headers (CSP, `X-Frame-Options: DENY`, `nosniff`, …) and `/healthz` for the container health check.

`/api` and `/socket.io` must be routed to the backend by the reverse proxy in front. This image
404s them instead of serving the SPA.

## Tests

`npm test -- --run` covers:
- money parsing, formatting and arithmetic
- Ethiopian calendar conversion
- Addis Ababa date helpers
- share-rule and shop-settings validation
- the SMS template renderer (§8)
- rule-bundle validation for the admin editor
- stats normalization
- the API client refresh logic: single flight, rotation, auth lost, network failure
- socket reauthentication: handshake rejection, server disconnect, offline backoff, logout race
- chart tick math
