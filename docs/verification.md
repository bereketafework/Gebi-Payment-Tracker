# Bank receipt verification

Ethiopian banks and wallets publish a public receipt page or API for each transfer, linked from the
confirmation SMS. Gebi fetches the **official** record and cross-checks it. The code lives in
[backend/src/verification/](../backend/src/verification/).

## How it works

1. **Input**: a reference (`FT24345ABCDE`), a receipt link or QR payload, plus what the bank needs
   (account digits, payer phone). Captured transactions supply this automatically from the parsed SMS
   and the shop's account settings.
2. **Plan**: the provider adapter turns the input into one or more request plans built from **official URL
   templates**. A user link is used only to read its token, and only if its host is on the adapter's allowlist.
3. **Fetch**: undici with no redirects, a 10 MB cap and a timeout. Per-provider TLS mode: some bank hosts
   serve incomplete certificate chains, so they are fetched with `insecure` TLS on a pinned hostname.
   Plans are tried in order: a 404 tries the next host, and 401/403/429/5xx count as unreachable.
4. **Parse**: HTML (label/value tables, `dt/dd`, span grids, "Label: value" text), PDF (unpdf) or JSON →
   normalized `{amount, payer, receiver, accounts, date (EAT), reason, reference, status}`. Only innermost
   table cells count: receipts nest tables, and an outer cell holds every label and value of its inner table
   (telebirr). The issuer's own registration details (VAT reg. date, TIN, P.O. box) never fill a field, and a
   receipt date before 2015 or in the future is treated as unread.
5. **Check**: `STATUS_COMPLETED` (only when the status wording is recognised: completed passes, failed /
   reversed / pending fails, anything else is no check), `AMOUNT_MATCH` (shop tolerance),
   `RECEIVER_ACCOUNT_MATCH` (money in only: last 4 digits vs the shop's accounts), `DATE_WINDOW` (±36 h),
   `REFERENCE_UNUSED`. All pass → `VERIFIED`, otherwise `MISMATCH`.
6. **Store**: a `Verification` row with masked accounts and the receipt SHA-256. Receipts the bank confirmed
   are cached (default 24 h) and checks are re-run for each new context. Cached receipts carry the reader
   version (`RECEIPT_PARSER_VERSION`): after a reader fix, "Verify again" fetches the receipt anew.

Outcomes: `VERIFIED`, `MISMATCH`, `NOT_FOUND`, `UNREACHABLE` (retried 3× with backoff for captured
transactions), `UNSUPPORTED`, `SKIPPED`, `ERROR`.

## Providers

| Id | Provider | Official source | Input | Status |
|---|---|---|---|---|
| `cbe` | Commercial Bank of Ethiopia | `apps.cbe.com.et:100/?id=FT…+8 digits` (PDF), `mb.cbe.com.et/api/v1/transactions/public/transaction-detail/{token}` (JSON) | SMS link, or FT ref + last 8 account digits | Working |
| `telebirr` | telebirr | `transactioninfo.ethiotelecom.et/receipt/{ref}` (HTML) | 10-char transaction no. | Ethiopian IPs only |
| `boa` | Bank of Abyssinia | `cs.bankofabyssinia.com/api/onlineSlip/getDetails/?id=FT…+5` (JSON) | SMS link, or FT ref + last 5 digits | Working |
| `dashen` | Dashen Bank | `receipts.dashenbanksc.com/receipt/{ref}`, then `receipt.dashensuperapp.com/receipt/{ref}` (PDF) | 16-char reference | Working |
| `awash` | Awash Bank | `awashpay.awashbank.com:8225/-{token}` | Full SMS link | Working |
| `zemen` | Zemen Bank | `share.zemenbank.com/{ft\|rt}/{token}/pdf` | SMS link or ref + 8 digits | Beta |
| `cbebirr` | CBE Birr | `cbepay1.cbe.com.et/aureceipt?TID=…&PH=…` (PDF) | Transaction ID + a wallet phone (tried in order: the SMS link's, the other party's, the shop's CBE Birr account, the capture phone owner's, the user checking it) | Beta |
| `mpesa` | M-Pesa Ethiopia | `m-pesabusiness.safaricom.et/api/receipt/getReceipt?trxNo=…` (JSON with base64 PDF) | 10-char transaction no. | Ethiopian IPs only |
| `siinqee` | Siinqee Bank | `receipts.siinqeebank.com:871/generate/{ref}` | Reference (case-sensitive) | Beta |
| `abay` | Abay Bank | `abaymobile.com.et/info/{code}` | SMS link/code | Beta |
| `amhara` | Amhara Bank | `transaction.amharabank.com.et/{FT…}` | FT reference | Beta |
| `wegagen` | Wegagen Bank | `transinfo.wegagenbanksc.com.et:8011/sms_wega/txn/{id}` | SMS link | Beta |
| `bunna` | Bunna Bank | `online.bunnabanksc.com/st_backend/api/v1/advice?data=…` | SMS/QR link | Beta |
| `hijra` | Hijra Bank | `receipt.hijradigital.com/pdf?refNo=…` | Numeric ref from QR | Beta |
| `rammis` | Rammis Bank | `invoice.rammisbank.et/pdf?refNo=…` | Numeric ref from QR | Beta |
| `ebirr` | eBirr tenants (Coopay, Nib, Wegagen, Ahadu, Kaafi) | `receipt.ebirr.com/{tenant}/{id}` | Full link | Beta |

"Beta" means the endpoint is known from public receipt links but its layout has had little testing. Parsing
uses generic label extraction, so most layouts work. Bank-to-verifier mapping lives in the rule bundle
(`providers[].verifier`), so a new bank's SMS can be linked to an existing verifier without an app release.

## When a bank changes something

Banks move hosts, change TLS or redesign receipts. Without a deploy, in **Admin → System config →
Verification** an admin can:

- disable a provider (`enabled: false`): captured transactions then show `UNSUPPORTED` instead of errors;
- point it at a new origin (`origin: "https://new-host.bank.et:8443"`): path and query are kept;
- switch TLS mode (`strict` / `insecure`);
- route all verification through an Ethiopian egress proxy (`httpProxy`) when the server is abroad.

The `GebiBankUnreachable` alert fires when a provider has been unreachable for 30 minutes with no
successful verifications.

## Sources and caveats

- Endpoint shapes come from the receipt links banks put in their SMS and QR codes, the public receipt pages
  themselves, and the behaviour of existing Ethiopian verification services (e.g. cheki.et). They are not
  documented, versioned APIs: expect occasional breakage and keep an eye on the alert.
- Some endpoints need account digits that SMS messages mask. Set the full account number (or at least the
  last 8 digits) on **Shop → Accounts** for CBE, BoA and Zemen.
- Verification confirms that the bank recorded the transfer to the shop's account. It does not replace the
  bank statement for reconciliation.
