package et.gebi.app.capture

import et.gebi.app.data.prefs.AppPrefs
import et.gebi.app.data.remote.DeviceHealth
import et.gebi.app.di.AppModule
import et.gebi.app.parser.RuleEngine
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Settings → Banks to send: which captured transactions may leave the phone. */
class UploadPolicyTest {

    @Test
    fun `all banks is the default and sends everything, including banks added later`() {
        val prefs = AppPrefs()
        assertTrue(prefs.uploadAllProviders)
        assertTrue(UploadPolicy.allows("cbe", prefs))
        assertTrue(UploadPolicy.allows("a-bank-from-a-future-bundle", prefs))
        assertTrue(UploadPolicy.allows(RuleEngine.CUSTOM_KEY, prefs))
    }

    @Test
    fun `only selected banks sends the ticked ones and keeps the rest on the phone`() {
        val prefs = AppPrefs(uploadAllProviders = false, uploadProviderKeys = setOf("cbe", "telebirr"))
        assertTrue(UploadPolicy.allows("cbe", prefs))
        assertTrue(UploadPolicy.allows("telebirr", prefs))
        assertFalse(UploadPolicy.allows("awashbank", prefs))
        assertFalse(UploadPolicy.allows("a-bank-from-a-future-bundle", prefs))
        assertFalse(UploadPolicy.allows(null, prefs))
    }

    @Test
    fun `unrecognised senders are sent only when other senders is ticked`() {
        val without = AppPrefs(uploadAllProviders = false, uploadProviderKeys = setOf("cbe"))
        val with = without.copy(uploadProviderKeys = setOf("cbe", RuleEngine.CUSTOM_KEY))
        assertFalse(UploadPolicy.allows(RuleEngine.CUSTOM_KEY, without))
        assertTrue(UploadPolicy.allows(RuleEngine.CUSTOM_KEY, with))
    }

    @Test
    fun `nothing ticked sends nothing`() {
        val prefs = AppPrefs(uploadAllProviders = false, uploadProviderKeys = emptySet())
        assertFalse(UploadPolicy.allows("cbe", prefs))
        assertFalse(UploadPolicy.allows(RuleEngine.CUSTOM_KEY, prefs))
    }

    @Test
    fun `a stored selection is ignored while all banks is on`() {
        val prefs = AppPrefs(uploadAllProviders = true, uploadProviderKeys = setOf("cbe"))
        assertTrue(UploadPolicy.allows("awashbank", prefs))
    }

    @Test
    fun `heartbeat reports null for all banks, otherwise the sorted keys`() {
        assertNull(UploadPolicy.reported(AppPrefs(uploadAllProviders = true, uploadProviderKeys = setOf("cbe"))))
        assertEquals(
            listOf("cbe", "dashenbank", "telebirr"),
            UploadPolicy.reported(AppPrefs(uploadAllProviders = false, uploadProviderKeys = setOf("telebirr", "cbe", "dashenbank")))
        )
        assertEquals(emptyList<String>(), UploadPolicy.reported(AppPrefs(uploadAllProviders = false)))
    }

    @Test
    fun `heartbeat always carries uploadProviders, so switching back to all banks clears the server's copy`() {
        // The server merges health into what it stored: an omitted key would keep the old selection.
        val json = AppModule.json()
        val all = json.parseToJsonElement(json.encodeToString(DeviceHealth.serializer(), DeviceHealth(uploadProviders = null))).jsonObject
        assertTrue("uploadProviders" in all)
        assertEquals(JsonNull, all["uploadProviders"])

        val some = json.parseToJsonElement(json.encodeToString(DeviceHealth.serializer(), DeviceHealth(uploadProviders = listOf("cbe")))).jsonObject
        assertEquals(listOf("cbe"), some["uploadProviders"]!!.jsonArray.map { it.jsonPrimitive.content })
    }
}
