package et.gebi.app.parser.model

import kotlinx.serialization.Serializable
import java.math.BigDecimal
import java.math.RoundingMode

/** Money direction: CREDIT = money in, DEBIT = money out. */
@Serializable
enum class TransactionDirection { CREDIT, DEBIT }

/** Whether a parse came from an explicit provider pattern or the generic fallback rules. */
@Serializable
enum class MatchSource { PATTERN, FALLBACK }

object TxFlags {
    const val SPOOF_SUSPECT = "SPOOF_SUSPECT"
    const val UNKNOWN_FORMAT = "UNKNOWN_FORMAT"
    const val LATE_CAPTURE = "LATE_CAPTURE"
    const val DUPLICATE_REFERENCE = "DUPLICATE_REFERENCE"
    const val AMOUNT_MISMATCH = "AMOUNT_MISMATCH"
    const val ACCOUNT_MISMATCH = "ACCOUNT_MISMATCH"
}

/** Root of the shared rule bundle (`rules/bundle/bundle.json`, schema v3, backward compatible with v2). */
@Serializable
data class RuleBundle(
    val schemaVersion: Int = 2,
    val status: String = "ok",
    val patternVersion: Int = 1,
    val minAppVersion: Int = 1,
    val providers: List<ProviderRule> = emptyList(),
    val fallback: FallbackRule = FallbackRule(),
    val peripheralAddresses: List<String> = emptyList(),
    val otpExcludePatterns: List<RegexSpec> = emptyList(),
    val personalSenderPattern: String? = null,
    val spoofBodyPattern: RegexSpec? = null
)

@Serializable
data class ProviderRule(
    val key: String,
    val displayName: String,
    val shortName: String = displayName,
    val type: String = "bank",
    val addresses: List<String> = emptyList(),
    val bodyHints: List<String> = emptyList(),
    val verifier: String? = null,
    val patterns: List<PatternRule> = emptyList()
)

@Serializable
data class PatternRule(
    val id: String? = null,
    val type: String = "TRANSFER",
    val direction: TransactionDirection,
    val identifier: RegexSpec,
    val amount: RegexSpec,
    val counterparty: RegexSpec? = null,
    val counterpartyAccount: RegexSpec? = null,
    val accountSuffix: RegexSpec? = null,
    val balance: RegexSpec? = null,
    val reference: RegexSpec? = null,
    val receiptUrl: RegexSpec? = null,
    val reason: RegexSpec? = null,
    val fee: RegexSpec? = null,
    val currency: String = "ETB",
    val currencyRegex: CurrencyRegexSpec? = null
)

@Serializable
data class RegexSpec(
    val source: String,
    val flags: String = "i",
    val kind: String = "regex"
)

@Serializable
data class CurrencyRegexSpec(
    val source: String = "",
    val pattern: String = "",
    val flags: String = "i"
)

@Serializable
data class FallbackRule(
    val amount: RegexSpec? = null,
    val balance: RegexSpec? = null,
    val incoming: RegexSpec? = null,
    val outgoing: RegexSpec? = null,
    val counterpartyIncoming: RegexSpec? = null,
    val counterpartyOutgoing: RegexSpec? = null,
    val reference: RegexSpec? = null,
    val exclude: RegexSpec? = null
)

/** Result of parsing one SMS. Money values are BigDecimal with scale 2 (never floats). */
data class ParsedTransaction(
    val providerKey: String,
    val providerName: String,
    val providerShortName: String,
    val verifier: String?,
    val type: String,
    val direction: TransactionDirection,
    val amount: BigDecimal,
    val currency: String = "ETB",
    val counterparty: String? = null,
    val counterpartyAccount: String? = null,
    val accountSuffix: String? = null,
    val balance: BigDecimal? = null,
    val reference: String? = null,
    val receiptUrl: String? = null,
    val reason: String? = null,
    val fee: BigDecimal? = null,
    val matchedBy: MatchSource = MatchSource.PATTERN,
    val patternId: String? = null,
    val flags: Set<String> = emptySet(),
    val rawSender: String,
    val rawBody: String
) {
    val amountString: String get() = amount.toMoneyString()
    val balanceString: String? get() = balance?.toMoneyString()
    val feeString: String? get() = fee?.toMoneyString()
}

fun BigDecimal.toMoneyString(): String = setScale(2, RoundingMode.HALF_UP).toPlainString()
