# Security and privacy

## Threats specific to payment confirmation, and the controls

| Threat | Control |
|---|---|
| **Fake SMS** sent from a personal number with bank-like text | Rule engine flags `SPOOF_SUSPECT` when a personal-number sender (`personalSenderPattern`) matches `spoofBodyPattern`; shops can reject numeric senders. Suspects are shown only to OWNER/MANAGER, never to cashiers, and are never auto-matched to "waiting for payment" |
| **Fake screenshot / edited receipt** shown at the counter | Cashier verifies the reference/QR/link in the app: the server fetches the bank's **official** record and checks amount, receiving account, date window and status |
| **Same receipt shown twice** (or at two shops) | `REFERENCE_UNUSED` check per shop; `DUPLICATE_REFERENCE` flag across shops; receipt SHA-256 stored |
| **Paid to someone else's account** | `RECEIVER_ACCOUNT_MATCH` against the shop's configured account suffixes |
| **Reversed / failed transfer** | `STATUS_COMPLETED` check fails on reversed/failed/pending status text |
| **Old receipt re-used** | `DATE_WINDOW` (±36 h of the SMS time) |
| **SSRF via receipt links** | The server never fetches a user-supplied URL. Adapters accept a link only if its host is on the bank's allowlist, extract the token, and rebuild the official URL; no redirects are followed; 10 MB response cap; per-request timeout |
| **SSRF via UnifiedPush endpoints** | https only, host allowlist (admin-configurable), IP literals / localhost / `.local` / `.internal` rejected |
| **Tampered parser rules** | Bundles are Ed25519-signed; phones verify against the pinned public key; publishing requires all golden fixtures to pass |
| **Stolen tokens** | 15 min access tokens; rotating refresh tokens with family revocation on reuse; argon2id passwords; disabling a user revokes all sessions; sockets are cut when the access token expires |
| **Brute force / abuse** | Throttling per user (per IP for anonymous routes), stricter on auth and verification (30/min); login takes constant work for unknown accounts |
| **Staff seeing too much** | Per-member field masks (balance, account, fee, …) applied server-side in every view, push payload, SMS and email; staff only see transactions their rule matches |
| **Secrets at rest** | SMS/SMTP credentials, proxy URL and the rule-signing key are AES-256-GCM encrypted in the DB (`DATA_ENCRYPTION_KEY`) and write-only through the admin API |
| **Malicious APK update** | Release URLs must be same-origin `/downloads/…`; devices verify SHA-256 and Android enforces the signing certificate on update |

## Privacy (Proclamation 1321/2024)

- Raw SMS bodies are **not stored** by default (`capture.storeRawSms=false`); parsed fields are.
- The capture phone's owner chooses which banks are sent (Settings → Banks to send). Transactions from other banks
  are parsed and kept on the phone only: not uploaded, not relayed by SMS, not reported as unknown formats, and not
  counted in the heartbeat's last-SMS time. The choice is made on the phone; the server only displays it.
- Unknown-format reports are digit-masked skeletons, sent only with the owner's consent.
- Verification records store account numbers masked (`****1234`).
- Logs redact authorization headers, cookies and release/idempotency tokens; URLs are logged without query strings.
- Host the server in Ethiopia (also required for telebirr/M-Pesa verification).
- Members can be removed at any time; their access ends immediately (events are computed per user at send time).

## Operational rules

- Never expose `/metrics`, `/health`, PostgreSQL or Valkey publicly (Caddy only routes `/api`, `/socket.io`,
  `/downloads` and the web app; compose publishes no database ports).
- The self-hosted runner's user is effectively root (docker group): never run untrusted workflows on it.
- Rotate `JWT_ACCESS_SECRET` to log everyone out. Do **not** lose `DATA_ENCRYPTION_KEY`: without it, stored
  secrets and the generated rule-signing key are unreadable.
- Google Play's SMS policy is why the app is sideloaded: keep the release keystore offline and backed up.
