package et.gebi.app.capture

import et.gebi.app.data.db.TransactionEntity
import et.gebi.app.data.remote.DeviceDeliveryDto
import et.gebi.app.data.remote.IngestTransaction
import et.gebi.app.di.AppModule
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Outbox de-duplication keys, anonymized skeletons and the ingest payload sent with Idempotency-Key = clientId. */
class CaptureDedupeAndIngestTest {

    private val body = "Dear Customer, your Account 1*****1234 has been Credited with ETB 1,500.00 from ABEBE KEBEDE. Ref FT24345AbcDE."
    private val t0 = 1_765_350_000_000L - (1_765_350_000_000L % DedupeKeys.BUCKET_MS) // start of a 5-min bucket

    // ---- outbox dedupe -----------------------------------------------------------------------------------

    @Test
    fun `same SMS delivered twice in the same bucket has one dedupe key`() {
        val a = DedupeKeys.dedupeKey("CBE", body, t0 + 1_000)
        val b = DedupeKeys.dedupeKey(" cbe ", "  " + body.replace(" ", "  ") + "\n", t0 + 200_000)
        assertEquals(a, b)
        assertEquals(64, a.length)
    }

    @Test
    fun `identical text in a later bucket or from another sender is a new SMS`() {
        val a = DedupeKeys.dedupeKey("CBE", body, t0)
        assertNotEquals(a, DedupeKeys.dedupeKey("CBE", body, t0 + DedupeKeys.BUCKET_MS))
        assertNotEquals(a, DedupeKeys.dedupeKey("telebirr", body, t0))
        assertNotEquals(a, DedupeKeys.dedupeKey("CBE", body.replace("1,500.00", "1,600.00"), t0))
    }

    @Test
    fun `body hash ignores time but not content`() {
        assertEquals(DedupeKeys.bodyHash("CBE", body), DedupeKeys.bodyHash("cbe", "$body "))
        assertNotEquals(DedupeKeys.bodyHash("CBE", body), DedupeKeys.bodyHash("CBE", "$body!"))
        assertEquals(
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            DedupeKeys.sha256("")
        )
    }

    @Test
    fun `skeleton masks private content`() {
        val s = SmsSkeleton.of("Dear Customer, ETB 1,500.00 received from Abebe Kebede to 1*****1234 https://x.et/r?id=FT1 ref 998877")
        assertFalse(s.contains("1,500"))
        assertFalse(s.contains("Abebe"))
        assertFalse(s.contains("https"))
        assertFalse(s.any { it.isDigit() })
        assertTrue(SmsSkeleton.looksFinancial(body))
        assertFalse(SmsSkeleton.looksFinancial("Your OTP is 1234"))
    }

    // ---- ingest payload ----------------------------------------------------------------------------------

    private val entity = TransactionEntity(
        id = 7,
        clientId = "0b6f3f7e-1f5c-4c55-9d43-2f8f2b1c9a10",
        origin = TransactionEntity.ORIGIN_CAPTURED,
        shopId = "shop-1",
        providerKey = "cbe",
        providerName = "Commercial Bank of Ethiopia",
        direction = "CREDIT",
        type = "TRANSFER",
        amount = "1500.00",
        counterparty = "ABEBE KEBEDE",
        accountSuffix = "1234",
        reference = "FT24345AbcDE",
        balance = "20000.00",
        occurredAtMillis = 1_765_350_000_000L,
        receivedAtMillis = 1_765_350_002_000L,
        sender = "CBE",
        rawBody = body,
        simSlot = 1,
        matchedBy = "PATTERN",
        patternId = "cbe.credit.v3",
        ruleVersion = 4,
        flags = "UNKNOWN_FORMAT,AMOUNT_MISMATCH,SPOOF_SUSPECT"
    )

    @Test
    fun `ingest sends clientId and reference exactly as parsed`() {
        val ingest = TransactionUploader.buildIngest(entity, "dev-1", storeRawSms = false, deliveries = emptyList())
        assertEquals(entity.clientId, ingest.clientId)
        assertEquals("FT24345AbcDE", ingest.reference) // case preserved: server key is ref:{provider}:{direction}:{reference}
        assertEquals("cbe", ingest.provider)
        assertEquals("CREDIT", ingest.direction)
        assertEquals("2025-12-10T07:00:00Z", ingest.occurredAt)
        assertEquals(listOf("SPOOF_SUSPECT", "UNKNOWN_FORMAT"), ingest.deviceFlags) // only device-assertable flags
        assertNull(ingest.rawBody)
        assertEquals(body, TransactionUploader.buildIngest(entity, "dev-1", true, emptyList()).rawBody)
        assertEquals(0.95, ingest.parse.confidence!!, 0.0)
        assertEquals(4, ingest.parse.ruleVersion)
    }

    @Test
    fun `ingest JSON omits absent optionals instead of sending null`() {
        val json = AppModule.json()
        val deliveries = listOf(DeviceDeliveryDto(userId = "u-1", channel = "SMS", status = "SENT", at = "2025-12-10T07:01:00Z"))
        val ingest = TransactionUploader.buildIngest(entity, "dev-1", storeRawSms = false, deliveries = deliveries)
        val obj: JsonObject = json.parseToJsonElement(json.encodeToString(IngestTransaction.serializer(), ingest)).jsonObject
        for (absent in listOf("counterpartyAccount", "receiptUrl", "reason", "fee", "rawBody")) {
            assertFalse("'$absent' must be omitted", absent in obj)
        }
        assertEquals("FT24345AbcDE", obj["reference"]!!.jsonPrimitive.content)
        assertEquals("ETB", obj["currency"]!!.jsonPrimitive.content)
        assertEquals(1, obj["deviceDeliveries"]!!.jsonArray.size)
        val delivery = obj["deviceDeliveries"]!!.jsonArray[0].jsonObject
        assertFalse("error" in delivery)
        assertEquals("SMS", delivery["channel"]!!.jsonPrimitive.content)
    }
}
