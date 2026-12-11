package et.gebi.app.domain

import et.gebi.app.core.Money
import et.gebi.app.data.remote.DEFAULT_SMS_TEMPLATE
import et.gebi.app.data.remote.QuietHours
import et.gebi.app.data.remote.ShareRule
import et.gebi.app.data.remote.ShopSettings
import et.gebi.app.domain.ShopDomain.DEFAULT_OWNER_RULE
import et.gebi.app.domain.ShopDomain.DEFAULT_STAFF_RULE
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * Parity with backend/test/domain.test.ts (share rules, quiet hours, field masks, SMS template), so an SMS
 * sent by the capture phone in offline fallback reads exactly like one sent by the server.
 */
class ShopDomainTest {

    private fun subject(
        direction: String = "CREDIT",
        amount: String = "750.00",
        provider: String = "cbe",
        accountId: String? = null
    ) = ShopDomain.RuleSubject(direction, amount, provider, accountId)

    // ---- defaults --------------------------------------------------------------------------------------

    @Test
    fun `defaults mirror the server`() {
        assertEquals(ShareRule(), DEFAULT_STAFF_RULE)
        assertEquals(listOf("CREDIT"), DEFAULT_STAFF_RULE.directions)
        assertFalse(DEFAULT_STAFF_RULE.fields.showBalance)
        assertTrue(DEFAULT_STAFF_RULE.channels.sms)
        assertEquals(listOf("CREDIT", "DEBIT"), DEFAULT_OWNER_RULE.directions)
        assertTrue(DEFAULT_OWNER_RULE.fields.showBalance)
        assertFalse(DEFAULT_OWNER_RULE.channels.sms)

        val s = ShopSettings()
        assertEquals("Africa/Addis_Ababa", s.timezone)
        assertEquals(45, s.escalation.smsAfterSeconds)
        assertEquals(300, s.escalation.emailAfterSeconds)
        assertEquals("DEVICE_THEN_GATEWAY", s.smsFallback.mode)
        assertEquals(200, s.smsFallback.maxPerDay)
        assertEquals(DEFAULT_SMS_TEMPLATE, s.smsTemplate)
    }

    // ---- share rules -----------------------------------------------------------------------------------

    @Test
    fun `staff default - credits only, any amount`() {
        assertTrue(ShopDomain.ruleMatches(DEFAULT_STAFF_RULE, subject()))
        assertFalse(ShopDomain.ruleMatches(DEFAULT_STAFF_RULE, subject(direction = "DEBIT")))
    }

    @Test
    fun `amount band is inclusive`() {
        val rule = DEFAULT_STAFF_RULE.copy(minAmount = "500.00")
        assertFalse(ShopDomain.ruleMatches(rule, subject(amount = "499.99")))
        assertTrue(ShopDomain.ruleMatches(rule, subject(amount = "500.00")))
        assertFalse(ShopDomain.ruleMatches(rule.copy(maxAmount = "1000.00"), subject(amount = "1000.01")))
        assertTrue(ShopDomain.ruleMatches(rule.copy(maxAmount = "1000.00"), subject(amount = "1000.00")))
    }

    @Test
    fun `provider and account filters`() {
        val rule = DEFAULT_STAFF_RULE.copy(providers = listOf("telebirr"), accountIds = listOf("acc-1"))
        assertFalse(ShopDomain.ruleMatches(rule, subject(provider = "cbe", accountId = "acc-1")))
        assertFalse(ShopDomain.ruleMatches(rule, subject(provider = "telebirr", accountId = null)))
        assertTrue(ShopDomain.ruleMatches(rule, subject(provider = "telebirr", accountId = "acc-1")))
    }

    @Test
    fun `disabled rule or unparseable amount never matches`() {
        assertFalse(ShopDomain.ruleMatches(DEFAULT_STAFF_RULE.copy(enabled = false), subject()))
        assertFalse(ShopDomain.ruleMatches(DEFAULT_STAFF_RULE, subject(amount = "abc")))
    }

    @Test
    fun `quiet hours across midnight in Addis Ababa time`() {
        val rule = DEFAULT_STAFF_RULE.copy(quietHours = QuietHours("22:00", "06:00"))
        assertTrue(ShopDomain.inQuietHours(rule, Instant.parse("2026-12-10T20:30:00Z"))) // 23:30 EAT
        assertTrue(ShopDomain.inQuietHours(rule, Instant.parse("2026-12-10T02:00:00Z"))) // 05:00 EAT
        assertFalse(ShopDomain.inQuietHours(rule, Instant.parse("2026-12-10T03:00:00Z"))) // 06:00 EAT
        assertFalse(ShopDomain.inQuietHours(DEFAULT_STAFF_RULE, Instant.now()))
    }

    @Test
    fun `quiet hours same-day window and degenerate window`() {
        val lunch = DEFAULT_STAFF_RULE.copy(quietHours = QuietHours("12:00", "13:00"))
        assertTrue(ShopDomain.inQuietHours(lunch, Instant.parse("2026-12-10T09:30:00Z"))) // 12:30 EAT
        assertFalse(ShopDomain.inQuietHours(lunch, Instant.parse("2026-12-10T10:00:00Z"))) // 13:00 EAT
        val never = DEFAULT_STAFF_RULE.copy(quietHours = QuietHours("08:00", "08:00"))
        assertFalse(ShopDomain.inQuietHours(never, Instant.parse("2026-12-10T05:00:00Z")))
    }

    @Test
    fun `field mask hides balance, account and fee from staff`() {
        val tx = ShopDomain.MaskableTx(
            balance = "10000.00", counterparty = "ABEBE", counterpartyAccount = "1000123",
            reason = "rent", reference = "FT1", fee = "5.00"
        )
        val (masked, hidden) = ShopDomain.applyFieldMask(tx, DEFAULT_STAFF_RULE.fields)
        assertNull(masked.balance)
        assertNull(masked.counterpartyAccount)
        assertNull(masked.fee)
        assertEquals("ABEBE", masked.counterparty)
        assertEquals("rent", masked.reason)
        assertEquals("FT1", masked.reference)
        assertEquals(listOf("balance", "counterpartyAccount", "fee"), hidden)
        assertSame(tx, ShopDomain.applyFieldMask(tx, null).first)
        assertEquals(emptyList<String>(), ShopDomain.applyFieldMask(tx, DEFAULT_OWNER_RULE.fields).second)
    }

    // ---- SMS template (contract §8) --------------------------------------------------------------------

    private val base = ShopDomain.TemplateInput(
        masked = ShopDomain.MaskableTx(
            balance = "20000.00",
            counterparty = "ABEBE KEBEDE",
            counterpartyAccount = null,
            reason = null,
            reference = "FT24345ABCDE",
            fee = null
        ),
        direction = "CREDIT",
        amount = "1500.00",
        currency = "ETB",
        providerShort = "CBE",
        verificationStatus = "VERIFIED",
        occurredAt = Instant.parse("2026-12-10T07:15:00Z"),
        timezone = "Africa/Addis_Ababa",
        shopName = "Bole Mini Market"
    )

    @Test
    fun `renders the default template`() {
        assertEquals(
            "+1,500.00 ETB CBE from ABEBE KEBEDE. Ref FT24345ABCDE. Verified. Bal 20,000.00",
            ShopDomain.renderSmsTemplate(DEFAULT_SMS_TEMPLATE, base)
        )
    }

    @Test
    fun `drops hidden fields cleanly`() {
        val input = base.copy(
            masked = base.masked.copy(balance = null, counterparty = null),
            verificationStatus = "PENDING"
        )
        assertEquals("+1,500.00 ETB CBE. Ref FT24345ABCDE.", ShopDomain.renderSmsTemplate(DEFAULT_SMS_TEMPLATE, input))
    }

    @Test
    fun `supports time and shop placeholders`() {
        assertEquals(
            "Bole Mini Market: IN 1,500.00 at 10/12, 10:15",
            ShopDomain.renderSmsTemplate("{shop}: {direction} {amount} at {time}", base)
        )
    }

    @Test
    fun `debit, unverified status, missing reference and unknown placeholders`() {
        val input = base.copy(
            direction = "DEBIT",
            verificationStatus = "MISMATCH",
            masked = base.masked.copy(reference = null, balance = null)
        )
        assertEquals(
            "-1,500.00 ETB CBE to ABEBE KEBEDE. Ref -. Check: MISMATCH.",
            ShopDomain.renderSmsTemplate(DEFAULT_SMS_TEMPLATE, input)
        )
        assertEquals("OUT x", ShopDomain.renderSmsTemplate("{direction} {nope}x", input).replace("  ", " "))
        assertEquals("MISMATCH CBE", ShopDomain.renderSmsTemplate("{status} {bank}", input))
    }

    @Test
    fun `money formatting matches server`() {
        assertEquals("1,234,567.80", Money.format("1234567.80"))
        assertEquals("1500.00", Money.normalize("1,500"))
        assertEquals("25000.50", Money.normalize("25,000.5"))
        assertEquals("3200.01", Money.normalize(" 3 200.005 ")) // HALF_UP
        assertNull(Money.normalize("abc"))
        assertNull(Money.normalize(null))
    }
}
