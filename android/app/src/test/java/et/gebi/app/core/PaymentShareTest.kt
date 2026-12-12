package et.gebi.app.core

import et.gebi.app.data.db.TransactionEntity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PaymentShareTest {
    private val labels = PaymentShare.Labels(
        received = "Payment received",
        sent = "Payment sent",
        airtime = "Airtime bought",
        from = "From",
        to = "To",
        reference = "Ref",
        reason = "Reason",
        verified = "Verified with the bank",
        receipt = "Receipt",
        footer = "shared from Gebi"
    )

    private fun tx(
        direction: String = "CREDIT",
        type: String = "TRANSFER",
        hidden: String = "",
        verification: String = "VERIFIED"
    ) = TransactionEntity(
        origin = TransactionEntity.ORIGIN_CAPTURED,
        providerKey = "telebirr",
        providerName = "telebirr",
        providerShortName = "telebirr",
        direction = direction,
        type = type,
        amount = "1500.00",
        counterparty = "ABEBE KEBEDE",
        counterpartyAccount = "2519****2078",
        reference = "DAV4D0PVWS",
        receiptUrl = "https://transactioninfo.ethiotelecom.et/receipt/DAV4D0PVWS",
        reason = "rent",
        balance = "9719.23",
        occurredAtMillis = 0,
        receivedAtMillis = 0,
        hidden = hidden,
        verificationStatus = verification
    )

    @Test
    fun `a received payment reads naturally and never carries the balance`() {
        val text = PaymentShare.text(tx(), "12 Dec 2026, 23:53", labels)
        assertEquals(
            listOf(
                "Payment received: +1,500.00 ETB · telebirr",
                "From: ABEBE KEBEDE",
                "Reason: rent",
                "Ref: DAV4D0PVWS",
                "12 Dec 2026, 23:53",
                "✓ Verified with the bank",
                "Receipt: https://transactioninfo.ethiotelecom.et/receipt/DAV4D0PVWS",
                "— shared from Gebi"
            ).joinToString("\n"),
            text
        )
        assertFalse(text.contains("9719"))
    }

    @Test
    fun `airtime and sent payments`() {
        val airtime = PaymentShare.text(tx(direction = "DEBIT", type = "AIRTIME"), "t", labels)
        assertTrue(airtime.startsWith("Airtime bought: −1,500.00 ETB"))
        assertTrue(airtime.contains("To: ABEBE KEBEDE"))
        assertFalse(airtime.contains("Reason"))
        assertTrue(PaymentShare.text(tx(direction = "DEBIT"), "t", labels).startsWith("Payment sent"))
    }

    @Test
    fun `fields hidden by a share rule stay out, and unverified payments make no claim`() {
        val text = PaymentShare.text(tx(hidden = "counterparty,reference", verification = "MISMATCH"), "t", labels)
        assertFalse(text.contains("ABEBE"))
        assertFalse(text.contains("DAV4D0PVWS"))
        assertFalse(text.contains("Verified"))
    }
}
