# Gebi parser rules

`bundle/bundle.json` is the **single source of truth** for SMS parsing. It is:

- copied into the Android APK at build time (`android/app/build.gradle.kts` → `copyRuleBundle` task) as the offline default,
- seeded into the backend database as rule bundle version N and **served signed** (Ed25519) to devices via `GET /api/v1/rules/bundle`,
- executed by two engines that must behave identically:
  - Kotlin: `android/app/src/main/java/et/gebi/app/parser/RuleEngine.kt`
  - TypeScript: `backend/src/parser/rule-engine.ts`

`fixtures/*.json` are golden test vectors. CI runs them against **both** engines; a rule change that breaks a fixture fails the build.

## Bundle schema (v3, backward compatible with ethio-sms-tracker v2)

```jsonc
{
  "schemaVersion": 3,
  "patternVersion": 3,              // monotonically increasing bundle version
  "minAppVersion": 1,               // Android versionCode required to use this bundle
  "otpExcludePatterns": [RegexSpec],// messages to ignore entirely (OTP, and airtime arriving on a line: not money)
  "peripheralAddresses": ["8888"],  // senders to ignore entirely
  "personalSenderPattern": "^(?:\\+?251|0)[79]\\d{8}$", // personal mobile numbers (spoof detection)
  "spoofBodyPattern": RegexSpec,    // bank-like text; from a personal number => SPOOF_SUSPECT
  "fallback": FallbackRule,
  "providers": [ProviderRule]
}

RegexSpec   = { "source": "<regex>", "flags": "i|m|s combination" }

ProviderRule = {
  "key": "cbe",                     // stable id; also the verification provider id
  "displayName": "Commercial Bank of Ethiopia",
  "shortName": "CBE",
  "type": "bank" | "wallet" | "mfi",
  "addresses": ["CBE", "regex:^CBE[-_ ]?ALERT$"],   // sender ids (exact, then fuzzy)
  "bodyHints": ["Commercial Bank of Ethiopia"],    // identifies provider via aggregator shortcodes
  "verifier": "cbe" | null,         // backend verification adapter id
  "patterns": [PatternRule]
}

PatternRule = {
  "id": "cbe.credit.en.1",          // stable id reported to the server for analytics
  "type": "TRANSFER",               // TxType
  "direction": "CREDIT" | "DEBIT",
  "identifier": RegexSpec,          // must match for this pattern to apply
  "amount": RegexSpec,              // REQUIRED; first non-empty capture group
  "counterparty": RegexSpec?,
  "counterpartyAccount": RegexSpec?,
  "accountSuffix": RegexSpec?,      // the OWNER's account mask, e.g. "1****6171" -> capture "6171"
  "balance": RegexSpec?,
  "reference": RegexSpec?,
  "receiptUrl": RegexSpec?,         // capture group 1 = full official receipt URL
  "reason": RegexSpec?,
  "fee": RegexSpec?,
  "currency": "ETB",
  "currencyRegex": { "source": "...", "flags": "i" }?
}

FallbackRule = { amount, balance, incoming, outgoing, counterpartyIncoming, counterpartyOutgoing, reference, exclude } // all RegexSpec?
```

## Engine algorithm (both engines MUST implement exactly this)

1. Trim sender and body. Either empty → `null`.
2. `normSender` = uppercase, remove every char outside `[A-Z0-9]`. If `normSender` ∈ normalized `peripheralAddresses` → `null`.
3. If the body matches any `otpExcludePatterns` or `fallback.exclude` → `null`.
4. Resolve provider, first hit wins, iterating providers in bundle order:
   1. **exact**: address starting with `regex:` → regex (case-insensitive) `find` on the raw sender; otherwise `normalize(address) == normSender`.
   2. **fuzzy** (non-regex addresses only): `normSender.contains(normalize(address))` when `normalize(address).length ≥ 4`; or, when the normalized address is 2–5 chars and not all digits, a word-boundary, case-insensitive match of the trimmed address in the raw sender.
   3. **bodyHints**: only if the sender does NOT match `personalSenderPattern`; word-boundary case-insensitive match of any hint in the body.
5. **Spoof detection**: if no provider was resolved, the sender matches `personalSenderPattern`, and the body matches `spoofBodyPattern` or any provider's `bodyHints` → parse with the fallback rules using the hinted provider (or `custom`), and add flag `SPOOF_SUSPECT`.
6. For the resolved provider, try `patterns` in order: skip if `identifier` does not match; skip if `amount` yields nothing; otherwise extract every optional field and return with `matchedBy = PATTERN`.
7. No pattern matched → fallback parse (below) with the resolved provider; `type = FALLBACK`, `matchedBy = FALLBACK`.
8. No provider and `allowUnknownSenderFallback` → fallback parse with provider key `custom`, providerName = sender, flag `UNKNOWN_FORMAT`.

### Extraction helpers
- **text**: first non-blank capture group, else whole match; trimmed; empty → null.
- **amount**: text, remove `,` and spaces, parse decimal; negative/invalid → null. Kept as a decimal string with 2 fraction digits.
- **counterparty cleanup**: collapse whitespace, trim, strip trailing `. , ; :`.
- **reference**: trimmed text, **case preserved** (CBE v2 / Awash / eBirr receipt tokens are case-sensitive).
- **receiptUrl**: if present and `reference` is null, the engine derives the reference from the URL (`id=`, `trx=`, `/receipt/<ref>`, last path segment).

### Fallback parse
1. Direction: `incoming` vs `outgoing` matches. Only one → that direction. Both → the built-in PRIMARY_CREDIT / PRIMARY_DEBIT phrases decide; if both match, or neither matches, the earliest match position wins (incoming wins ties). Neither → `null`.
2. Balance: `fallback.balance` match; its span is blanked out before searching for the amount.
3. Amount: the built-in action-anchored amount regexes in order, then `fallback.amount`. None → `null`.
4. Counterparty: `counterpartyIncoming` for CREDIT, `counterpartyOutgoing` for DEBIT.
5. Reference: `fallback.reference`. Fee: built-in generic fee regex. Currency: first of ETB/USD/EUR/GBP/Birr/Br (Birr/Br → ETB), default ETB.

Built-in regex constants (identical in both engines) are listed at the top of each engine source file.

## Fixture format (`fixtures/*.json`)

```json
[
  { "id": "cbe-credit-01", "sender": "CBE", "body": "Dear Abebe your Account 1****6171 has been Credited with ETB 1,500.00 ...",
    "expect": { "provider": "cbe", "direction": "CREDIT", "amount": "1500.00", "balance": "23500.75",
                "reference": "FT24345ABCDE", "counterparty": null, "flags": [] } },
  { "id": "otp-ignored", "sender": "CBE", "body": "Your OTP is 123456", "expect": null }
]
```
Only keys present in `expect` are asserted (`null` value = must be null; missing key = not checked).

## Adding a new bank format
1. Add a sample (anonymized!) to `fixtures/<provider>.json` with the expected result.
2. Add/adjust the provider pattern in `bundle/bundle.json`, bump `patternVersion`.
3. `npm test` in `backend/` and `./gradlew test` in `android/` must pass.
4. Merge → the next deploy publishes it: on startup the server publishes `bundle.json` whenever its content
   differs from every version published from it before (fixtures must pass, else the live version stays).
   The published version is never lower than the file's `patternVersion`, because phones keep the newest of
   their built-in bundle and the server's. Devices pick it up on the next sync (signed, no app update needed).
