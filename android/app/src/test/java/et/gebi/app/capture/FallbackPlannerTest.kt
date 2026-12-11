package et.gebi.app.capture

import et.gebi.app.data.remote.CaptureConfig
import et.gebi.app.data.remote.CaptureRecipient
import et.gebi.app.data.remote.QuietHours
import et.gebi.app.data.remote.RuleChannels
import et.gebi.app.data.remote.ShareRule
import et.gebi.app.data.remote.ShopAccount
import et.gebi.app.data.remote.ShopSettings
import et.gebi.app.data.remote.SmsFallback
import et.gebi.app.domain.ShopDomain
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class FallbackPlannerTest {

    private val now: Instant = Instant.parse("2026-12-10T07:16:00Z") // 10:16 EAT

    private val tx = FallbackPlanner.Tx(
        clientId = "c-1",
        provider = "cbe",
        providerShort = "CBE",
        direction = "CREDIT",
        amount = "1500.00",
        currency = "ETB",
        counterparty = "ABEBE KEBEDE",
        counterpartyAccount = "1000123",
        accountSuffix = "*****1234",
        reference = "FT24345ABCDE",
        reason = "rent",
        balance = "20000.00",
        fee = "5.00",
        occurredAt = Instant.parse("2026-12-10T07:15:00Z"),
        flags = emptySet()
    )

    private val staff = ShopDomain.DEFAULT_STAFF_RULE

    private fun config(
        mode: String = "DEVICE_THEN_GATEWAY",
        maxPerDay: Int = 200,
        recipients: List<CaptureRecipient>
    ) = CaptureConfig(
        shopId = "shop-1",
        shopName = "Bole Mini Market",
        settings = ShopSettings(smsFallback = SmsFallback(mode = mode, maxPerDay = maxPerDay)),
        accounts = listOf(
            ShopAccount(id = "acc-1", provider = "cbe", accountSuffix = "1234"),
            ShopAccount(id = "acc-2", provider = "cbe", accountSuffix = "9876"),
            ShopAccount(id = "acc-3", provider = "telebirr", accountSuffix = "5555", active = false)
        ),
        recipients = recipients
    )

    private val everyone = listOf(
        CaptureRecipient("u-owner", "Owner", "OWNER", "0911000000", ShopDomain.DEFAULT_OWNER_RULE.copy(channels = RuleChannels(sms = true))),
        CaptureRecipient("u-1", "Staff One", "STAFF", "0911000001", staff),
        CaptureRecipient("u-2", "No SMS", "STAFF", "0911000002", staff.copy(channels = RuleChannels(sms = false))),
        CaptureRecipient("u-3", "Big only", "STAFF", "0911000003", staff.copy(minAmount = "5000.00")),
        CaptureRecipient("u-4", "Same phone", "STAFF", "+251911000001", staff),
        CaptureRecipient("u-5", "No phone", "STAFF", null, staff),
        CaptureRecipient("u-6", "Sleeping", "STAFF", null, staff.copy(smsPhone = "0911000006", quietHours = QuietHours("10:00", "11:00"))),
        CaptureRecipient("u-7", "Other account", "STAFF", "0911000007", staff.copy(accountIds = listOf("acc-2"))),
        CaptureRecipient("u-8", "This account", "CASHIER", "911000008", staff.copy(accountIds = listOf("acc-1"), fields = staff.fields.copy(showBalance = true)))
    )

    private fun plan(
        cfg: CaptureConfig = config(recipients = everyone),
        t: FallbackPlanner.Tx = tx,
        handled: Set<String> = emptySet(),
        sent: Int = 0
    ) = FallbackPlanner.plan(cfg, t, now, ownUserId = "u-owner", alreadyHandledUserIds = handled, sentLast24h = sent)

    @Test
    fun `plans only matching recipients with masked, rendered messages`() {
        val d = plan()
        assertNull(d.skipReason)
        assertEquals(listOf("u-1", "u-8"), d.planned.map { it.userId })
        assertEquals(listOf("+251911000001", "+251911000008"), d.planned.map { it.phone })
        // Staff default hides balance; verification is still PENDING when the phone sends.
        assertEquals("+1,500.00 ETB CBE from ABEBE KEBEDE. Ref FT24345ABCDE.", d.planned[0].message)
        // A rule that shows the balance gets it.
        assertEquals("+1,500.00 ETB CBE from ABEBE KEBEDE. Ref FT24345ABCDE. Bal 20,000.00", d.planned[1].message)
    }

    @Test
    fun `respects mode`() {
        val d = plan(cfg = config(mode = "GATEWAY", recipients = everyone))
        assertTrue(d.planned.isEmpty())
        assertEquals("mode GATEWAY", d.skipReason)
        assertEquals(listOf("u-1", "u-8"), plan(cfg = config(mode = "DEVICE", recipients = everyone)).planned.map { it.userId })
    }

    @Test
    fun `never relays spoof suspects or late captures`() {
        assertTrue(plan(t = tx.copy(flags = setOf("SPOOF_SUSPECT"))).planned.isEmpty())
        assertTrue(plan(t = tx.copy(flags = setOf("LATE_CAPTURE"))).planned.isEmpty())
    }

    @Test
    fun `daily cap and already-delivered users`() {
        assertEquals("daily SMS cap reached", plan(sent = 200).skipReason)
        assertEquals(listOf("u-1"), plan(sent = 199).planned.map { it.userId })
        assertEquals(listOf("u-8"), plan(handled = setOf("u-1")).planned.map { it.userId })
    }

    @Test
    fun `debit does not reach credit-only staff`() {
        val d = plan(t = tx.copy(direction = "DEBIT"))
        assertTrue(d.planned.isEmpty())
        assertEquals("no matching recipients", d.skipReason)
    }

    @Test
    fun `account matching by provider and suffix digits`() {
        val accounts = config(recipients = emptyList()).accounts
        assertEquals("acc-1", FallbackPlanner.matchAccount(accounts, "cbe", "*****1234")?.id)
        assertEquals("acc-2", FallbackPlanner.matchAccount(accounts, "cbe", "1000009876")?.id)
        assertNull(FallbackPlanner.matchAccount(accounts, "cbe", "4321"))
        // Ambiguous when no suffix and more than one active account for the provider.
        assertNull(FallbackPlanner.matchAccount(accounts, "cbe", null))
        // Inactive accounts are ignored.
        assertNull(FallbackPlanner.matchAccount(accounts, "telebirr", "5555"))
        val single = listOf(ShopAccount(id = "only", provider = "awash"))
        assertEquals("only", FallbackPlanner.matchAccount(single, "awash", null)?.id)
    }

    @Test
    fun `explicit rule phone overrides member phone`() {
        val r = CaptureRecipient("u-9", "Override", "STAFF", "0911000009", staff.copy(smsPhone = "0722000009"))
        val d = plan(cfg = config(recipients = listOf(r)))
        assertEquals(listOf("+251722000009"), d.planned.map { it.phone })
    }

    @Test
    fun `a non-matching member does not block a matching member on the same phone`() {
        val shared = "0911000010"
        val d = plan(
            cfg = config(
                recipients = listOf(
                    CaptureRecipient("u-a", "Big only", "STAFF", shared, staff.copy(minAmount = "5000.00")),
                    CaptureRecipient("u-b", "Any", "STAFF", shared, staff)
                )
            )
        )
        assertEquals(listOf("u-b"), d.planned.map { it.userId })
    }

    @Test
    fun `default rule object equals staff default`() {
        assertEquals(ShareRule(), staff)
    }
}
