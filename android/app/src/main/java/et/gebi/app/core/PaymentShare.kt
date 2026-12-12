package et.gebi.app.core

import android.content.Intent
import et.gebi.app.data.db.TransactionEntity

/**
 * Text for sharing one payment with someone (Telegram, WhatsApp, SMS…). Pure, so it is unit tested.
 * Never includes the balance, and leaves out anything hidden from this viewer by a share rule.
 */
object PaymentShare {

    /** Translated words, filled from string resources by the caller. */
    data class Labels(
        val received: String,
        val sent: String,
        val airtime: String,
        val from: String,
        val to: String,
        val reference: String,
        val reason: String,
        val verified: String,
        val receipt: String,
        val footer: String
    )

    fun text(e: TransactionEntity, time: String, l: Labels): String {
        val hidden = e.hiddenSet
        val credit = e.direction == "CREDIT"
        val bank = e.providerShortName ?: e.providerName
        return buildList {
            add(
                when {
                    e.type == "AIRTIME" -> l.airtime
                    credit -> l.received
                    else -> l.sent
                } + ": " + Money.signed(e.direction, e.amount, e.currency) + " · " + bank
            )
            if ("counterparty" !in hidden) e.counterparty?.takeIf { it.isNotBlank() }?.let { add((if (credit) l.from else l.to) + ": " + it) }
            if ("reason" !in hidden) e.reason?.takeIf { it.isNotBlank() && e.type != "AIRTIME" }?.let { add(l.reason + ": " + it) }
            if ("reference" !in hidden) e.reference?.takeIf { it.isNotBlank() }?.let { add(l.reference + ": " + it) }
            add(time)
            if (e.verificationStatus == "VERIFIED") add("✓ " + l.verified)
            if ("reference" !in hidden) e.receiptUrl?.takeIf { it.startsWith("https://") }?.let { add(l.receipt + ": " + it) }
            add("— " + l.footer)
        }.joinToString("\n")
    }

    /** A system share sheet for [text]. */
    fun chooser(text: String, title: String): Intent =
        Intent.createChooser(
            Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, text)
            },
            title
        )
}
