package et.gebi.app.parser

import et.gebi.app.parser.model.CurrencyRegexSpec
import et.gebi.app.parser.model.MatchSource
import et.gebi.app.parser.model.ParsedTransaction
import et.gebi.app.parser.model.PatternRule
import et.gebi.app.parser.model.ProviderRule
import et.gebi.app.parser.model.RegexSpec
import et.gebi.app.parser.model.RuleBundle
import et.gebi.app.parser.model.TransactionDirection
import et.gebi.app.parser.model.TxFlags
import kotlinx.serialization.json.Json
import java.math.BigDecimal
import java.util.Locale

/**
 * Rule engine v3. Implements the algorithm specified in `rules/README.md` EXACTLY; the TypeScript
 * engine in `backend/src/parser/rule-engine.ts` implements the same algorithm and both are tested
 * against `rules/fixtures (every .json file)`.
 *
 * Built-in constants (must stay identical to the TypeScript engine):
 * - [PRIMARY_CREDIT_REGEX], [PRIMARY_DEBIT_REGEX]: decide direction when both incoming/outgoing words appear.
 * - [ACTION_AMOUNT_REGEXES]: amount anchored to an action verb, tried before `fallback.amount`.
 * - [GENERIC_FEE_REGEX], [CURRENCY_DETECT_REGEX], [DEFAULT_PERSONAL_SENDER].
 *
 * Invalid regexes in a bundle are skipped (reported via [warningLogger]) instead of crashing.
 */
class RuleEngine(
    bundle: RuleBundle,
    private val warningLogger: (String) -> Unit = {}
) {
    val bundle: RuleBundle = bundle
    val providers: List<ProviderRule> = bundle.providers
    val patternVersion: Int = bundle.patternVersion

    private val otpExclusions: List<Regex> = bundle.otpExcludePatterns.mapNotNull(::compileSpec)
    private val peripheralSet: Set<String> = bundle.peripheralAddresses.map(::normalizeAddress).toSet()
    private val personalSender: Regex = (bundle.personalSenderPattern?.takeIf { it.isNotBlank() } ?: DEFAULT_PERSONAL_SENDER)
        .let { compileSpec(RegexSpec(it, flags = "")) } ?: Regex(DEFAULT_PERSONAL_SENDER)
    private val spoofBody: Regex? = bundle.spoofBodyPattern?.let(::compileSpec)
    private val fallback = CompiledFallback(
        amount = bundle.fallback.amount?.let(::compileSpec),
        balance = bundle.fallback.balance?.let(::compileSpec),
        incoming = bundle.fallback.incoming?.let(::compileSpec),
        outgoing = bundle.fallback.outgoing?.let(::compileSpec),
        counterpartyIncoming = bundle.fallback.counterpartyIncoming?.let(::compileSpec),
        counterpartyOutgoing = bundle.fallback.counterpartyOutgoing?.let(::compileSpec),
        reference = bundle.fallback.reference?.let(::compileSpec),
        exclude = bundle.fallback.exclude?.let(::compileSpec)
    )
    private val compiledProviders: List<CompiledProvider> = bundle.providers.map { provider ->
        CompiledProvider(
            rule = provider,
            exactMatchers = provider.addresses.map(::compileExactMatcher),
            fuzzyMatchers = provider.addresses.map(::compileFuzzyMatcher),
            bodyHints = provider.bodyHints.mapNotNull { hint ->
                val trimmed = hint.trim()
                if (trimmed.isEmpty()) null else Regex("\\b${Regex.escape(trimmed)}\\b", RegexOption.IGNORE_CASE)
            },
            patterns = provider.patterns.mapNotNull { p ->
                val identifier = compileSpec(p.identifier) ?: return@mapNotNull null
                val amount = compileSpec(p.amount) ?: return@mapNotNull null
                CompiledPattern(
                    rule = p,
                    identifier = identifier,
                    amount = amount,
                    counterparty = p.counterparty?.let(::compileSpec),
                    counterpartyAccount = p.counterpartyAccount?.let(::compileSpec),
                    accountSuffix = p.accountSuffix?.let(::compileSpec),
                    balance = p.balance?.let(::compileSpec),
                    reference = p.reference?.let(::compileSpec),
                    receiptUrl = p.receiptUrl?.let(::compileSpec),
                    reason = p.reason?.let(::compileSpec),
                    fee = p.fee?.let(::compileSpec),
                    currencyRegex = compileCurrencySpec(p.currencyRegex)
                )
            }
        )
    }

    /** Parses one SMS. Returns null when the message is not a (supported) financial transaction. */
    fun parse(sender: String, body: String, allowUnknownSenderFallback: Boolean = false): ParsedTransaction? {
        // 1.
        val rawSender = sender.trim()
        val text = body.trim()
        if (rawSender.isEmpty() || text.isEmpty()) return null
        // 2.
        val normSender = normalizeAddress(rawSender)
        if (normSender in peripheralSet) return null
        // 3.
        if (otpExclusions.any { it.containsMatchIn(text) }) return null
        if (fallback.exclude?.containsMatchIn(text) == true) return null

        // 4.
        val isPersonal = personalSender.containsMatchIn(rawSender)
        val provider = resolveProvider(rawSender, normSender, text, isPersonal)

        if (provider == null) {
            // 5. Spoof detection: bank-like text from an ordinary mobile number.
            if (isPersonal) {
                val hinted = compiledProviders.firstOrNull { p -> p.bodyHints.any { it.containsMatchIn(text) } }
                val looksBankLike = hinted != null || spoofBody?.containsMatchIn(text) == true
                if (looksBankLike) {
                    return parseWithFallback(
                        providerKey = hinted?.rule?.key ?: CUSTOM_KEY,
                        providerName = hinted?.rule?.displayName ?: rawSender,
                        providerShortName = hinted?.rule?.shortName ?: rawSender,
                        verifier = hinted?.rule?.verifier,
                        sender = rawSender,
                        body = text,
                        flags = setOf(TxFlags.SPOOF_SUSPECT)
                    )
                }
            }
            // 8.
            if (allowUnknownSenderFallback) {
                return parseWithFallback(
                    providerKey = CUSTOM_KEY,
                    providerName = rawSender,
                    providerShortName = rawSender,
                    verifier = null,
                    sender = rawSender,
                    body = text,
                    flags = setOf(TxFlags.UNKNOWN_FORMAT)
                )
            }
            return null
        }

        // 6.
        for (pattern in provider.patterns) {
            if (!pattern.identifier.containsMatchIn(text)) continue
            val amount = extractAmount(pattern.amount, text) ?: continue
            val receiptUrl = pattern.receiptUrl?.let { extractText(it, text) }
            val reference = pattern.reference?.let { extractText(it, text) }
                ?: receiptUrl?.let(::referenceFromUrl)
            return ParsedTransaction(
                providerKey = provider.rule.key,
                providerName = provider.rule.displayName,
                providerShortName = provider.rule.shortName,
                verifier = provider.rule.verifier,
                type = pattern.rule.type,
                direction = pattern.rule.direction,
                amount = amount,
                currency = extractCurrency(pattern, text),
                counterparty = pattern.counterparty?.let { extractText(it, text) }?.let(::cleanCounterparty),
                counterpartyAccount = pattern.counterpartyAccount?.let { extractText(it, text) },
                accountSuffix = pattern.accountSuffix?.let { extractText(it, text) },
                balance = pattern.balance?.let { extractAmount(it, text) },
                reference = reference,
                receiptUrl = receiptUrl,
                reason = pattern.reason?.let { extractText(it, text) },
                fee = pattern.fee?.let { extractAmount(it, text) },
                matchedBy = MatchSource.PATTERN,
                patternId = pattern.rule.id,
                flags = emptySet(),
                rawSender = rawSender,
                rawBody = text
            )
        }

        // 7.
        return parseWithFallback(
            providerKey = provider.rule.key,
            providerName = provider.rule.displayName,
            providerShortName = provider.rule.shortName,
            verifier = provider.rule.verifier,
            sender = rawSender,
            body = text,
            flags = emptySet()
        )
    }

    /** Returns the provider for [sender] without parsing (used by inbox reconciliation). */
    fun matchProvider(sender: String, body: String = ""): ProviderRule? {
        val raw = sender.trim()
        if (raw.isEmpty()) return null
        val isPersonal = personalSender.containsMatchIn(raw)
        return resolveProvider(raw, normalizeAddress(raw), body.trim(), isPersonal)?.rule
    }

    fun providerByKey(key: String): ProviderRule? = providers.firstOrNull { it.key == key }

    private fun resolveProvider(rawSender: String, normSender: String, body: String, isPersonal: Boolean): CompiledProvider? {
        compiledProviders.firstOrNull { p -> p.exactMatchers.any { it(rawSender, normSender) } }?.let { return it }
        compiledProviders.firstOrNull { p -> p.fuzzyMatchers.any { it(rawSender, normSender) } }?.let { return it }
        if (body.isNotEmpty() && !isPersonal) {
            return compiledProviders.firstOrNull { p -> p.bodyHints.any { it.containsMatchIn(body) } }
        }
        return null
    }

    private fun parseWithFallback(
        providerKey: String,
        providerName: String,
        providerShortName: String,
        verifier: String?,
        sender: String,
        body: String,
        flags: Set<String>
    ): ParsedTransaction? {
        val direction = resolveFallbackDirection(body) ?: return null

        // Blank out the balance span so "Balance ETB 9,000" is never taken as the transaction amount.
        val balanceMatch = fallback.balance?.find(body)
        val balance = balanceMatch?.let(::amountFromMatch)
        val masked = if (balanceMatch != null) {
            buildString(body.length) {
                append(body, 0, balanceMatch.range.first)
                repeat(balanceMatch.range.last - balanceMatch.range.first + 1) { append(' ') }
                append(body, balanceMatch.range.last + 1, body.length)
            }
        } else body

        val amount = ACTION_AMOUNT_REGEXES.firstNotNullOfOrNull { extractAmount(it, masked) }
            ?: fallback.amount?.let { extractAmount(it, masked) }
            ?: return null

        val cpRegex = if (direction == TransactionDirection.CREDIT) fallback.counterpartyIncoming else fallback.counterpartyOutgoing
        return ParsedTransaction(
            providerKey = providerKey,
            providerName = providerName,
            providerShortName = providerShortName,
            verifier = verifier,
            type = "FALLBACK",
            direction = direction,
            amount = amount,
            currency = detectCurrency(body),
            counterparty = cpRegex?.let { extractText(it, body) }?.let(::cleanCounterparty),
            balance = balance,
            reference = fallback.reference?.let { extractText(it, body) },
            fee = extractAmount(GENERIC_FEE_REGEX, body),
            matchedBy = MatchSource.FALLBACK,
            patternId = null,
            flags = flags,
            rawSender = sender,
            rawBody = body
        )
    }

    private fun resolveFallbackDirection(body: String): TransactionDirection? {
        val inMatch = fallback.incoming?.find(body)
        val outMatch = fallback.outgoing?.find(body)
        if (inMatch == null && outMatch == null) return null
        if (inMatch != null && outMatch == null) return TransactionDirection.CREDIT
        if (outMatch != null && inMatch == null) return TransactionDirection.DEBIT

        val primaryIn = PRIMARY_CREDIT_REGEX.find(body)
        val primaryOut = PRIMARY_DEBIT_REGEX.find(body)
        if (primaryIn != null && primaryOut == null) return TransactionDirection.CREDIT
        if (primaryOut != null && primaryIn == null) return TransactionDirection.DEBIT
        if (primaryIn != null && primaryOut != null) {
            return if (primaryIn.range.first <= primaryOut.range.first) TransactionDirection.CREDIT else TransactionDirection.DEBIT
        }
        return if (inMatch!!.range.first <= outMatch!!.range.first) TransactionDirection.CREDIT else TransactionDirection.DEBIT
    }

    private fun extractAmount(regex: Regex, body: String): BigDecimal? =
        regex.find(body)?.let(::amountFromMatch)

    private fun amountFromMatch(match: MatchResult): BigDecimal? {
        val raw = match.groupValues.drop(1).firstOrNull { it.isNotBlank() } ?: match.value
        return normalizeMoney(raw)
    }

    private fun extractText(regex: Regex, body: String): String? {
        val match = regex.find(body) ?: return null
        val raw = match.groupValues.drop(1).firstOrNull { it.isNotBlank() } ?: match.value
        return raw.trim().takeIf { it.isNotEmpty() }
    }

    private fun extractCurrency(pattern: CompiledPattern, body: String): String {
        val regex = pattern.currencyRegex ?: return pattern.rule.currency
        val raw = extractText(regex, body) ?: return pattern.rule.currency
        return when (val up = raw.uppercase(Locale.ROOT)) {
            "BR", "BR.", "BIRR" -> "ETB"
            else -> up
        }
    }

    private fun detectCurrency(body: String): String =
        CURRENCY_DETECT_REGEX.find(body)?.value?.let(::normalizeCurrency) ?: "ETB"

    private fun normalizeCurrency(raw: String): String = when (val up = raw.uppercase(Locale.ROOT)) {
        "USD", "EUR", "GBP" -> up
        else -> "ETB"
    }

    private fun cleanCounterparty(value: String): String? =
        value.replace(Regex("\\s+"), " ").trim().trimEnd('.', ',', ';', ':').trim().takeIf { it.isNotEmpty() }

    private fun compileSpec(spec: RegexSpec): Regex? {
        if (spec.source.isBlank()) return null
        return try {
            Regex(spec.source, parseFlags(spec.flags))
        } catch (ex: Exception) {
            warningLogger("RuleEngine: skipping uncompilable regex '${spec.source}': ${ex.message}")
            null
        }
    }

    private fun compileCurrencySpec(spec: CurrencyRegexSpec?): Regex? {
        if (spec == null) return null
        val raw = spec.pattern.ifBlank { spec.source }
        if (raw.isBlank()) return null
        return compileSpec(RegexSpec(source = raw, flags = spec.flags))
    }

    private fun parseFlags(flags: String): Set<RegexOption> = buildSet {
        for (ch in flags.lowercase(Locale.ROOT)) {
            when (ch) {
                'i' -> add(RegexOption.IGNORE_CASE)
                'm' -> add(RegexOption.MULTILINE)
                's' -> add(RegexOption.DOT_MATCHES_ALL)
            }
        }
    }

    private fun compileExactMatcher(address: String): (String, String) -> Boolean {
        val trimmed = address.trim()
        if (trimmed.startsWith("regex:", ignoreCase = true)) {
            val compiled = compileSpec(RegexSpec(source = trimmed.substringAfter(":").trim(), flags = "i"))
            return { raw, _ -> compiled?.containsMatchIn(raw) == true }
        }
        val target = normalizeAddress(trimmed)
        return { _, norm -> norm == target }
    }

    private fun compileFuzzyMatcher(address: String): (String, String) -> Boolean {
        val trimmed = address.trim()
        if (trimmed.startsWith("regex:", ignoreCase = true)) return { _, _ -> false }
        val target = normalizeAddress(trimmed)
        val word = if (target.length in 2..5 && !target.all { it.isDigit() }) {
            Regex("\\b${Regex.escape(trimmed)}\\b", RegexOption.IGNORE_CASE)
        } else null
        return { raw, norm ->
            (target.length >= 4 && norm.contains(target)) || (word != null && word.containsMatchIn(raw))
        }
    }

    private class CompiledProvider(
        val rule: ProviderRule,
        val exactMatchers: List<(String, String) -> Boolean>,
        val fuzzyMatchers: List<(String, String) -> Boolean>,
        val bodyHints: List<Regex>,
        val patterns: List<CompiledPattern>
    )

    private class CompiledPattern(
        val rule: PatternRule,
        val identifier: Regex,
        val amount: Regex,
        val counterparty: Regex?,
        val counterpartyAccount: Regex?,
        val accountSuffix: Regex?,
        val balance: Regex?,
        val reference: Regex?,
        val receiptUrl: Regex?,
        val reason: Regex?,
        val fee: Regex?,
        val currencyRegex: Regex?
    )

    private class CompiledFallback(
        val amount: Regex?,
        val balance: Regex?,
        val incoming: Regex?,
        val outgoing: Regex?,
        val counterpartyIncoming: Regex?,
        val counterpartyOutgoing: Regex?,
        val reference: Regex?,
        val exclude: Regex?
    )

    companion object {
        const val CUSTOM_KEY = "custom"
        const val DEFAULT_PERSONAL_SENDER = "^(?:\\+?251|0)[79]\\d{8}$"

        val PRIMARY_CREDIT_REGEX = Regex(
            "\\b(?:has\\s+been\\s+credited|was\\s+credited|is\\s+credited|credited\\s+(?:with|to)|deposited\\s+(?:with|to|into)|you\\s+have\\s+received|credit\\s+alert|deposit\\s+of|cash\\s+in)\\b",
            RegexOption.IGNORE_CASE
        )
        val PRIMARY_DEBIT_REGEX = Regex(
            "\\b(?:has\\s+been\\s+debited|was\\s+debited|is\\s+debited|debited\\s+(?:with|from)|withdrawn\\s+from|you\\s+have\\s+(?:transferred|paid|sent|bought|withdrawn)|debit\\s+alert|withdrawal\\s+of|cash\\s+out)\\b",
            RegexOption.IGNORE_CASE
        )
        val ACTION_AMOUNT_REGEXES = listOf(
            Regex(
                "(?:credited|debited|received|transferred|deposited|withdrawn|paid|sent|bought|deducted|charged|credit|debit|amount|amt)\\s*(?:with|of|by|for|is|:|=)?\\s*(?:(?:an\\s+)?amount\\s+of\\s+)?(?:ETB|USD|EUR|GBP|Birr|Br\\.?)\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)",
                RegexOption.IGNORE_CASE
            ),
            Regex(
                "(?:ETB|USD|EUR|GBP|Birr|Br\\.?)\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)\\s+(?:has\\s+been\\s+|was\\s+|is\\s+)?(?:credited|debited|deposited|withdrawn|transferred|received|paid|sent|deducted)",
                RegexOption.IGNORE_CASE
            ),
            Regex(
                "([0-9][0-9,]*(?:\\.[0-9]{1,2})?)\\s*(?:ETB|USD|EUR|GBP|Birr|Br\\.?)\\s+(?:has\\s+been\\s+|was\\s+|is\\s+)?(?:credited|debited|deposited|withdrawn|transferred|received|paid|sent|deducted)",
                RegexOption.IGNORE_CASE
            ),
            Regex(
                "(?:credited|debited|received|transferred|deposited|withdrawn|paid|sent)\\s*(?:with|of|by)?\\s*([0-9][0-9,]*\\.[0-9]{2})\\b",
                RegexOption.IGNORE_CASE
            ),
            Regex(
                "(?:amount|amt)\\s*(?:is|:|=)\\s*(?:ETB|USD|EUR|GBP|Birr|Br\\.?)?\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)",
                RegexOption.IGNORE_CASE
            )
        )
        val GENERIC_FEE_REGEX = Regex(
            "(?:service\\s+charge|service\\s+fee|charge|fee|commission|vat)\\s*(?:of|is|:)?\\s*(?:ETB|Birr|Br\\.?)?\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)",
            RegexOption.IGNORE_CASE
        )
        val CURRENCY_DETECT_REGEX = Regex("\\b(?:ETB|USD|EUR|GBP|Birr|Br\\.?)\\b", RegexOption.IGNORE_CASE)

        private val URL_REF_PATTERNS = listOf(
            Regex("[?&](?:id|trx|TID|trxNo|refNo)=([A-Za-z0-9-]{6,40})"),
            Regex("/receipt/([A-Za-z0-9-]{6,40})"),
            Regex("/([A-Za-z0-9-]{6,40})/?(?:[?#].*)?$")
        )
        private val MONEY_REGEX = Regex("^\\d+(?:\\.\\d+)?$")

        val json = Json {
            ignoreUnknownKeys = true
            isLenient = true
        }

        fun normalizeAddress(address: String): String =
            address.uppercase(Locale.ROOT).replace(Regex("[^A-Z0-9]"), "")

        /** Derives a transaction reference from an official receipt URL (`id=`, `trx=`, `/receipt/<ref>`, last path segment). */
        fun referenceFromUrl(url: String): String? {
            for (p in URL_REF_PATTERNS) {
                p.find(url)?.groupValues?.getOrNull(1)?.takeIf { it.isNotEmpty() }?.let { return it }
            }
            return null
        }

        /** "5,000.5" → 5000.50 (scale 2, HALF_UP). Strips commas/whitespace; must match `^\d+(\.\d+)?$`, else null. */
        fun normalizeMoney(raw: String?): BigDecimal? {
            val cleaned = raw?.replace(Regex("[,\\s]"), "")?.trim() ?: return null
            if (!MONEY_REGEX.matches(cleaned)) return null
            return BigDecimal(cleaned).setScale(2, java.math.RoundingMode.HALF_UP)
        }

        fun fromJson(rawJson: String, warningLogger: (String) -> Unit = {}): RuleEngine =
            RuleEngine(json.decodeFromString(RuleBundle.serializer(), rawJson), warningLogger)
    }
}
