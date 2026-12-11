package et.gebi.app.domain

import et.gebi.app.core.Money
import et.gebi.app.data.remote.RuleChannels
import et.gebi.app.data.remote.RuleFields
import et.gebi.app.data.remote.ShareRule
import java.math.BigDecimal
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Pure shop-domain logic mirrored 1:1 from the server (backend/src/shops/shop-domain.ts):
 * default rules, share-rule matching, quiet hours, field masking and SMS template rendering
 * (docs/api-contract.md §8). Used by the capture phone's offline SMS fallback so that a phone-sent
 * SMS looks exactly like a server-sent one.
 */
object ShopDomain {

    val DEFAULT_STAFF_RULE = ShareRule(
        enabled = true,
        directions = listOf("CREDIT"),
        minAmount = null,
        maxAmount = null,
        providers = emptyList(),
        accountIds = emptyList(),
        fields = RuleFields(
            showBalance = false, showCounterparty = true, showReason = true,
            showReference = true, showAccount = false, showFee = false
        ),
        channels = RuleChannels(realtime = true, push = true, sms = true, email = false),
        smsPhone = null,
        email = null,
        quietHours = null
    )

    val DEFAULT_OWNER_RULE = DEFAULT_STAFF_RULE.copy(
        directions = listOf("CREDIT", "DEBIT"),
        fields = RuleFields(
            showBalance = true, showCounterparty = true, showReason = true,
            showReference = true, showAccount = true, showFee = true
        ),
        channels = RuleChannels(realtime = true, push = true, sms = false, email = false)
    )

    fun isManagerRole(role: String?): Boolean = role == "OWNER" || role == "MANAGER"

    /** Subject of a share-rule check (direction, amount band, provider, account). */
    data class RuleSubject(
        val direction: String,
        val amount: String,
        val provider: String,
        val accountId: String?
    )

    /** Does a transaction pass a member's share rule? (Direction, amount band, providers, accounts.) */
    fun ruleMatches(rule: ShareRule, tx: RuleSubject): Boolean {
        if (!rule.enabled) return false
        if (tx.direction !in rule.directions) return false
        val amount = tx.amount.toBigDecimalOrNull() ?: return false
        rule.minAmount?.toBigDecimalOrNull()?.let { if (amount < it) return false }
        rule.maxAmount?.toBigDecimalOrNull()?.let { if (amount > it) return false }
        if (rule.providers.isNotEmpty() && tx.provider !in rule.providers) return false
        if (rule.accountIds.isNotEmpty() && (tx.accountId == null || tx.accountId !in rule.accountIds)) return false
        return true
    }

    /** Is [at] inside the rule's quiet-hours window in [timezone]? Windows may cross midnight; start == end → never. */
    fun inQuietHours(rule: ShareRule, at: Instant, timezone: String = "Africa/Addis_Ababa"): Boolean {
        val q = rule.quietHours ?: return false
        val zone = runCatching { ZoneId.of(timezone) }.getOrDefault(ZoneId.of("Africa/Addis_Ababa"))
        val local = at.atZone(zone)
        val now = local.hour * 60 + local.minute
        val start = minutesOf(q.start) ?: return false
        val end = minutesOf(q.end) ?: return false
        if (start == end) return false
        return if (start < end) now in start until end else now >= start || now < end
    }

    private fun minutesOf(hhmm: String): Int? {
        val parts = hhmm.split(":")
        if (parts.size != 2) return null
        val h = parts[0].toIntOrNull() ?: return null
        val m = parts[1].toIntOrNull() ?: return null
        if (h !in 0..23 || m !in 0..59) return null
        return h * 60 + m
    }

    /** Transaction fields that a ShareRule `fields` mask can hide. */
    data class MaskableTx(
        val balance: String?,
        val counterparty: String?,
        val counterpartyAccount: String?,
        val reason: String?,
        val reference: String?,
        val fee: String?
    )

    /** Returns a copy with hidden fields nulled, plus hidden field names (same order as the server's FIELD_MAP). */
    fun applyFieldMask(tx: MaskableTx, fields: RuleFields?): Pair<MaskableTx, List<String>> {
        if (fields == null) return tx to emptyList()
        var out = tx
        val hidden = mutableListOf<String>()
        if (!fields.showBalance) { out = out.copy(balance = null); hidden += "balance" }
        if (!fields.showCounterparty) { out = out.copy(counterparty = null); hidden += "counterparty" }
        if (!fields.showAccount) { out = out.copy(counterpartyAccount = null); hidden += "counterpartyAccount" }
        if (!fields.showReason) { out = out.copy(reason = null); hidden += "reason" }
        if (!fields.showReference) { out = out.copy(reference = null); hidden += "reference" }
        if (!fields.showFee) { out = out.copy(fee = null); hidden += "fee" }
        return out to hidden
    }

    data class TemplateInput(
        val masked: MaskableTx,
        val direction: String,
        val amount: String,
        val currency: String,
        val providerShort: String,
        val verificationStatus: String,
        val occurredAt: Instant,
        val timezone: String,
        val shopName: String
    )

    private val TIME_FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("dd/MM, HH:mm", Locale.UK)
    private val PLACEHOLDER = Regex("\\{(\\w+)\\}")

    /** Renders the shop SMS template (contract §8). Hidden/null placeholders render empty; whitespace collapsed. */
    fun renderSmsTemplate(template: String, t: TemplateInput): String {
        val zone = runCatching { ZoneId.of(t.timezone) }.getOrDefault(ZoneId.of("Africa/Addis_Ababa"))
        val m = t.masked
        val credit = t.direction == "CREDIT"
        val verification = when (t.verificationStatus) {
            "VERIFIED" -> "Verified. "
            "PENDING" -> ""
            else -> "Check: ${t.verificationStatus}. "
        }
        val vars = mapOf(
            "dirSign" to if (credit) "+" else "-",
            "direction" to if (credit) "IN" else "OUT",
            "amount" to Money.format(t.amount),
            "currency" to t.currency,
            "bank" to t.providerShort,
            "fromTo" to if (!m.counterparty.isNullOrEmpty()) (if (credit) "from" else "to") else "",
            "counterparty" to (m.counterparty ?: ""),
            "reference" to (m.reference ?: "-"),
            "reason" to (m.reason ?: ""),
            "balance" to (m.balance?.takeIf { it.isNotEmpty() }?.let { Money.format(it) } ?: ""),
            "balanceText" to (m.balance?.takeIf { it.isNotEmpty() }?.let { " Bal ${Money.format(it)}" } ?: ""),
            "fee" to (m.fee?.takeIf { it.isNotEmpty() }?.let { Money.format(it) } ?: ""),
            "time" to TIME_FORMAT.format(t.occurredAt.atZone(zone)),
            "verification" to verification,
            "status" to t.verificationStatus,
            "shop" to t.shopName
        )
        return template
            .replace(PLACEHOLDER) { vars[it.groupValues[1]] ?: "" }
            .replace(Regex("\\s+"), " ")
            .replace(Regex("\\s+([.,])"), "$1")
            .trim()
    }

    fun isPositiveAmount(amount: String?): Boolean =
        amount?.toBigDecimalOrNull()?.let { it > BigDecimal.ZERO } == true
}
