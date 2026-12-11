package et.gebi.app.capture

import et.gebi.app.core.PhoneNumbers
import et.gebi.app.data.remote.CaptureConfig
import et.gebi.app.data.remote.ShopAccount
import et.gebi.app.domain.ShopDomain
import et.gebi.app.parser.model.TxFlags
import java.time.Instant

/**
 * Decides which shop members the capture phone itself should SMS when the server is unreachable
 * (offline fallback, contract §3.4 `smsFallback` and §7.6). Pure function → unit tested.
 */
object FallbackPlanner {

    /** The transaction fields the planner needs (full, unmasked owner view). */
    data class Tx(
        val clientId: String,
        val provider: String,
        val providerShort: String,
        val direction: String,
        val amount: String,
        val currency: String,
        val counterparty: String?,
        val counterpartyAccount: String?,
        val accountSuffix: String?,
        val reference: String?,
        val reason: String?,
        val balance: String?,
        val fee: String?,
        val occurredAt: Instant,
        val flags: Set<String>
    )

    data class Planned(val userId: String, val fullName: String?, val phone: String, val message: String)

    data class Decision(val planned: List<Planned>, val skipReason: String?)

    val DEVICE_MODES = setOf("DEVICE", "DEVICE_THEN_GATEWAY")

    fun plan(
        config: CaptureConfig,
        tx: Tx,
        now: Instant,
        ownUserId: String?,
        alreadyHandledUserIds: Set<String>,
        sentLast24h: Int
    ): Decision {
        val settings = config.settings
        if (settings.smsFallback.mode !in DEVICE_MODES) return Decision(emptyList(), "mode ${settings.smsFallback.mode}")
        // Never spread a suspected fake SMS, and don't SMS about old transactions found late.
        if (TxFlags.SPOOF_SUSPECT in tx.flags) return Decision(emptyList(), "spoof suspect")
        if (TxFlags.LATE_CAPTURE in tx.flags) return Decision(emptyList(), "late capture")

        val accountId = matchAccount(config.accounts, tx.provider, tx.accountSuffix)?.id
        val subject = ShopDomain.RuleSubject(tx.direction, tx.amount, tx.provider, accountId)
        var budget = (settings.smsFallback.maxPerDay - sentLast24h).coerceAtLeast(0)
        if (budget == 0) return Decision(emptyList(), "daily SMS cap reached")

        val out = mutableListOf<Planned>()
        val seenPhones = mutableSetOf<String>()
        for (r in config.recipients) {
            if (budget == 0) break
            if (r.userId == ownUserId) continue // the capture phone's owner already got a local notification
            val rule = r.rule
            val phone = PhoneNumbers.normalize(rule.smsPhone ?: r.smsPhone)
            if (r.userId in alreadyHandledUserIds) {
                phone?.let { seenPhones += it } // that phone already has this transaction
                continue
            }
            if (!rule.channels.sms || phone == null) continue
            if (phone in seenPhones) continue
            if (!ShopDomain.ruleMatches(rule, subject)) continue
            if (ShopDomain.inQuietHours(rule, now, settings.timezone)) continue
            seenPhones += phone // one SMS per phone number, claimed only by a recipient that actually gets it

            val (masked, _) = ShopDomain.applyFieldMask(
                ShopDomain.MaskableTx(
                    balance = tx.balance,
                    counterparty = tx.counterparty,
                    counterpartyAccount = tx.counterpartyAccount,
                    reason = tx.reason,
                    reference = tx.reference,
                    fee = tx.fee
                ),
                rule.fields
            )
            val message = ShopDomain.renderSmsTemplate(
                settings.smsTemplate,
                ShopDomain.TemplateInput(
                    masked = masked,
                    direction = tx.direction,
                    amount = tx.amount,
                    currency = tx.currency,
                    providerShort = tx.providerShort,
                    verificationStatus = "PENDING",
                    occurredAt = tx.occurredAt,
                    timezone = settings.timezone,
                    shopName = config.shopName.orEmpty()
                )
            )
            out += Planned(r.userId, r.fullName, phone, message)
            budget--
        }
        return Decision(out, if (out.isEmpty()) "no matching recipients" else null)
    }

    /** Maps the SMS's account suffix to a monitored ShopAccount (same provider, trailing digits agree). */
    fun matchAccount(accounts: List<ShopAccount>, provider: String, suffix: String?): ShopAccount? {
        val digits = suffix?.filter { it.isDigit() }.orEmpty()
        val candidates = accounts.filter { it.active && it.provider == provider }
        if (digits.isEmpty()) return candidates.singleOrNull()
        return candidates.firstOrNull { acc ->
            val a = acc.accountSuffix?.filter { it.isDigit() }.orEmpty()
            a.isNotEmpty() && (a.endsWith(digits) || digits.endsWith(a))
        }
    }
}
