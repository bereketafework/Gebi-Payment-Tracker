package et.gebi.app.parser

import android.content.Context
import android.util.Log
import com.google.crypto.tink.subtle.Ed25519Verify
import et.gebi.app.BuildConfig
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.ApiClient
import et.gebi.app.parser.model.RuleBundle
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/** Verifies Ed25519 signatures over the UTF-8 bytes of the bundle string (contract §4.7). */
object BundleSignatureVerifier {
    fun verify(bundle: String, signatureB64: String, publicKeyB64: String): Boolean = runCatching {
        val key = decodeB64(publicKeyB64)
        require(key.size == 32) { "Ed25519 public key must be 32 bytes" }
        Ed25519Verify(key).verify(decodeB64(signatureB64), bundle.toByteArray(Charsets.UTF_8))
        true
    }.getOrDefault(false)

    private fun decodeB64(s: String): ByteArray = java.util.Base64.getDecoder().decode(s.trim())
}

@Serializable
private data class StoredBundleMeta(
    val version: Int,
    val keyId: String,
    val signature: String,
    val minAppVersion: Int,
    val expiresAt: String? = null,
    val fetchedAt: String
)

/**
 * Owns the active [RuleEngine].
 *
 * Sources, newest valid `patternVersion` wins:
 *  1. the APK asset `rules/bundle.json` (copied at build time from `rules/bundle/bundle.json`), and
 *  2. the last-known-good server bundle, stored only after its Ed25519 signature verified against the
 *     pinned key (BuildConfig.RULES_PUBLIC_KEY if set, otherwise trust-on-first-use of /rules/public-key).
 * A stored bundle is re-verified at every load and ignored if `minAppVersion` > this app's versionCode.
 */
@Singleton
class RulesRepository @Inject constructor(
    @ApplicationContext private val context: Context,
    private val settings: SettingsStore,
    private val apiClient: ApiClient,
    private val json: Json
) {
    private val dir = File(context.filesDir, "rules").apply { mkdirs() }
    private val bundleFile = File(dir, "bundle.json")
    private val metaFile = File(dir, "bundle.meta.json")
    private val mutex = Mutex()

    private val _engine = MutableStateFlow<RuleEngine?>(null)
    val engineFlow: StateFlow<RuleEngine?> = _engine

    private val _lastSyncError = MutableStateFlow<String?>(null)
    val lastSyncError: StateFlow<String?> = _lastSyncError

    suspend fun engine(): RuleEngine = _engine.value ?: load()

    suspend fun load(): RuleEngine = mutex.withLock {
        _engine.value?.let { return it }
        withContext(Dispatchers.IO) {
            val asset = context.assets.open(ASSET_PATH).bufferedReader().use { it.readText() }
            val assetEngine = RuleEngine.fromJson(asset) { Log.w(TAG, it) }
            val stored = loadStoredVerified()
            val chosen = if (stored != null && stored.patternVersion > assetEngine.patternVersion) stored else assetEngine
            _engine.value = chosen
            chosen
        }
    }

    private suspend fun loadStoredVerified(): RuleEngine? {
        if (!bundleFile.exists() || !metaFile.exists()) return null
        return runCatching {
            val meta = json.decodeFromString(StoredBundleMeta.serializer(), metaFile.readText())
            if (meta.minAppVersion > BuildConfig.VERSION_CODE) return null
            val key = pinnedPublicKey(meta.keyId) ?: return null
            val text = bundleFile.readText()
            if (!BundleSignatureVerifier.verify(text, meta.signature, key)) {
                Log.w(TAG, "Stored bundle signature invalid; discarding")
                bundleFile.delete(); metaFile.delete()
                return null
            }
            RuleEngine.fromJson(text) { Log.w(TAG, it) }
        }.getOrNull()
    }

    private suspend fun pinnedPublicKey(keyId: String): String? {
        if (BuildConfig.RULES_PUBLIC_KEY.isNotBlank()) {
            return if (BuildConfig.RULES_KEY_ID.isBlank() || BuildConfig.RULES_KEY_ID == keyId) BuildConfig.RULES_PUBLIC_KEY else null
        }
        val p = settings.snapshot()
        return if (p.pinnedKeyId == keyId) p.pinnedPublicKey else null
    }

    /**
     * Fetches a newer signed bundle if the server has one. Returns the active version afterwards.
     * Never replaces the active engine with an unverified, incompatible or older bundle.
     */
    suspend fun sync(): Result<Int> = withContext(Dispatchers.IO) {
        val current = engine().patternVersion
        val result = apiClient.call { ruleBundle(current) }
        val resp = result.getOrElse { _lastSyncError.value = it.message; return@withContext Result.failure(it) }
        if (resp.code() == 204) { _lastSyncError.value = null; return@withContext Result.success(current) }
        val body = resp.body() ?: return@withContext Result.failure(IllegalStateException("Empty bundle response (${resp.code()})"))

        val key = ensureKey(body.keyId) ?: return@withContext fail("Rule bundle signed with an unknown key '${body.keyId}'")
        if (!BundleSignatureVerifier.verify(body.bundle, body.signature, key)) return@withContext fail("Rule bundle signature is INVALID")
        if (body.minAppVersion > BuildConfig.VERSION_CODE) return@withContext fail("Rules v${body.version} need a newer app")
        body.expiresAt?.let { exp ->
            if (runCatching { Instant.parse(exp).isBefore(Instant.now()) }.getOrDefault(false)) return@withContext fail("Rule bundle expired")
        }
        val parsed = runCatching { json.decodeFromString(RuleBundle.serializer(), body.bundle) }.getOrNull()
            ?: return@withContext fail("Rule bundle is not valid JSON")
        if (parsed.patternVersion <= current) return@withContext Result.success(current)

        bundleFile.writeText(body.bundle)
        metaFile.writeText(
            json.encodeToString(
                StoredBundleMeta.serializer(),
                StoredBundleMeta(body.version, body.keyId, body.signature, body.minAppVersion, body.expiresAt, Instant.now().toString())
            )
        )
        mutex.withLock { _engine.value = RuleEngine(parsed) { Log.w(TAG, it) } }
        _lastSyncError.value = null
        Result.success(parsed.patternVersion)
    }

    private fun fail(msg: String): Result<Int> {
        Log.w(TAG, msg)
        _lastSyncError.value = msg
        return Result.failure(IllegalStateException(msg))
    }

    /** Returns the trusted key for [keyId]: build-time pin, else the TOFU-pinned key (pinning it on first use). */
    private suspend fun ensureKey(keyId: String): String? {
        if (BuildConfig.RULES_PUBLIC_KEY.isNotBlank()) return pinnedPublicKey(keyId)
        val p = settings.snapshot()
        if (p.pinnedKeyId != null) return if (p.pinnedKeyId == keyId) p.pinnedPublicKey else null
        val pk = apiClient.call { rulesPublicKey() }.getOrNull() ?: return null
        if (pk.keyId != keyId || !pk.algorithm.equals("Ed25519", ignoreCase = true)) return null
        settings.setPinnedKey(pk.keyId, pk.publicKey)
        return pk.publicKey
    }

    /** Lets the user re-trust a rotated server key (Settings → Rules → Reset trusted key). */
    suspend fun resetPinnedKey() = settings.setPinnedKey(null, null)

    companion object {
        private const val TAG = "RulesRepository"
        const val ASSET_PATH = "rules/bundle.json"
    }
}

