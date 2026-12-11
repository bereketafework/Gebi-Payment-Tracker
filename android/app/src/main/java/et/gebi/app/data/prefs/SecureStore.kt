package et.gebi.app.data.prefs

import android.content.Context
import android.util.Base64
import android.util.Log
import com.google.crypto.tink.Aead
import com.google.crypto.tink.KeyTemplates
import com.google.crypto.tink.aead.AeadConfig
import com.google.crypto.tink.integration.android.AndroidKeysetManager
import dagger.hilt.android.qualifiers.ApplicationContext
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Secrets at rest (access/refresh tokens, app-lock PIN hash), encrypted with Google Tink AES-256-GCM.
 * The Tink keyset itself is wrapped by a non-exportable Android Keystore master key.
 * Each value is bound to its key name via AEAD associated data, so ciphertexts cannot be swapped.
 */
@Singleton
class SecureStore @Inject constructor(@ApplicationContext private val context: Context) {

    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val aead: Aead? by lazy { buildAead() }
    private val lock = Any()

    @Volatile private var cachedAccess: String? = null
    @Volatile private var cachedRefresh: String? = null
    @Volatile private var loaded = false

    private fun buildAead(): Aead? {
        AeadConfig.register()
        fun attempt(): Aead = AndroidKeysetManager.Builder()
            .withSharedPref(context, KEYSET_NAME, KEYSET_PREFS)
            .withKeyTemplate(KeyTemplates.get("AES256_GCM"))
            .withMasterKeyUri(MASTER_KEY_URI)
            .build()
            .keysetHandle
            .getPrimitive(Aead::class.java)
        return try {
            attempt()
        } catch (e: Exception) {
            // Corrupted keyset (e.g. restored backup on a new device): reset secrets and retry once.
            Log.w(TAG, "Keyset unusable, resetting secure storage", e)
            context.getSharedPreferences(KEYSET_PREFS, Context.MODE_PRIVATE).edit().clear().commit()
            prefs.edit().clear().commit()
            runCatching { attempt() }.getOrNull()
        }
    }

    private fun encrypt(name: String, value: String): String? = aead?.let {
        Base64.encodeToString(it.encrypt(value.toByteArray(Charsets.UTF_8), name.toByteArray()), Base64.NO_WRAP)
    }

    private fun decrypt(name: String, stored: String?): String? {
        if (stored == null) return null
        return runCatching {
            String(aead!!.decrypt(Base64.decode(stored, Base64.NO_WRAP), name.toByteArray()), Charsets.UTF_8)
        }.getOrNull()
    }

    private fun putSecret(name: String, value: String?) {
        val editor = prefs.edit()
        if (value == null) editor.remove(name) else editor.putString(name, encrypt(name, value))
        editor.apply()
    }

    private fun getSecret(name: String): String? = decrypt(name, prefs.getString(name, null))

    private fun ensureLoaded() {
        if (loaded) return
        synchronized(lock) {
            if (loaded) return
            cachedAccess = getSecret(KEY_ACCESS)
            cachedRefresh = getSecret(KEY_REFRESH)
            loaded = true
        }
    }

    val accessToken: String? get() { ensureLoaded(); return cachedAccess }
    val refreshToken: String? get() { ensureLoaded(); return cachedRefresh }
    val hasSession: Boolean get() = refreshToken != null

    fun saveTokens(access: String, refresh: String) {
        synchronized(lock) {
            cachedAccess = access
            cachedRefresh = refresh
            loaded = true
            putSecret(KEY_ACCESS, access)
            putSecret(KEY_REFRESH, refresh)
        }
    }

    fun clearTokens() {
        synchronized(lock) {
            cachedAccess = null
            cachedRefresh = null
            loaded = true
            putSecret(KEY_ACCESS, null)
            putSecret(KEY_REFRESH, null)
        }
    }

    // ---- app lock PIN (PBKDF2-HMAC-SHA256, 120k iterations, random 16-byte salt) ----------------------
    fun setPin(pin: String) {
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val hash = pbkdf2(pin, salt)
        putSecret(KEY_PIN, Base64.encodeToString(salt, Base64.NO_WRAP) + ":" + Base64.encodeToString(hash, Base64.NO_WRAP))
    }

    fun hasPin(): Boolean = prefs.contains(KEY_PIN)

    fun clearPin() = putSecret(KEY_PIN, null)

    fun verifyPin(pin: String): Boolean {
        val stored = getSecret(KEY_PIN) ?: return false
        val (saltB64, hashB64) = stored.split(":").takeIf { it.size == 2 } ?: return false
        val expected = Base64.decode(hashB64, Base64.NO_WRAP)
        val actual = pbkdf2(pin, Base64.decode(saltB64, Base64.NO_WRAP))
        return java.security.MessageDigest.isEqual(expected, actual)
    }

    private fun pbkdf2(pin: String, salt: ByteArray): ByteArray =
        SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
            .generateSecret(PBEKeySpec(pin.toCharArray(), salt, 120_000, 256))
            .encoded

    companion object {
        private const val TAG = "SecureStore"
        private const val PREFS = "gebi_secure"
        private const val KEYSET_PREFS = "gebi_keyset_prefs"
        private const val KEYSET_NAME = "gebi_keyset"
        private const val MASTER_KEY_URI = "android-keystore://gebi_master_key"
        private const val KEY_ACCESS = "access_token"
        private const val KEY_REFRESH = "refresh_token"
        private const val KEY_PIN = "app_pin"
    }
}
