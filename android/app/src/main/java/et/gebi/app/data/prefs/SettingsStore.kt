package et.gebi.app.data.prefs

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import et.gebi.app.BuildConfig
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.runBlocking
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

private val Context.dataStore: DataStore<Preferences> by preferencesDataStore(name = "gebi_settings")

/** Non-secret app preferences. Secrets (tokens, PIN hash) live in [SecureStore]. */
data class AppPrefs(
    val serverUrl: String = BuildConfig.DEFAULT_SERVER_URL,
    val installationId: String = "",
    val deviceId: String? = null,
    val userJson: String? = null,
    val onboardingDone: Boolean = false,
    val captureEnabled: Boolean = false,
    val receiveEnabled: Boolean = true,
    val captureShopId: String? = null,
    val selectedShopId: String? = null,
    /** Subscription ids whose SMS are captured; empty = all SIMs. */
    val captureSubIds: Set<Int> = emptySet(),
    /** Send every bank's transactions to the shop (also banks added by later rule bundles). See UploadPolicy. */
    val uploadAllProviders: Boolean = true,
    /** When [uploadAllProviders] is off: the provider keys that are sent; all others stay on this phone. */
    val uploadProviderKeys: Set<String> = emptySet(),
    /** Subscription id used for sending fallback/gateway SMS; -1 = system default. */
    val sendSubId: Int = -1,
    val notificationsEnabled: Boolean = true,
    val notifyCredit: Boolean = true,
    val notifyDebit: Boolean = true,
    val showBalanceInOwnNotification: Boolean = true,
    val fallbackWindowSeconds: Int = 60,
    val allowUnknownSenderFallback: Boolean = false,
    val actAsSmsGateway: Boolean = true,
    val shareUnknownFormats: Boolean = false,
    val ethiopianCalendar: Boolean = false,
    val themeMode: String = "system",
    val appLockEnabled: Boolean = false,
    val biometricEnabled: Boolean = false,
    val reconcileCursorMillis: Long = 0L,
    val captureConfigJson: String? = null,
    val pinnedKeyId: String? = null,
    val pinnedPublicKey: String? = null,
    val lastNotifiedUpdateCode: Int = 0,
    val lastHeartbeatAtMillis: Long = 0L,
    val lastSmsAtMillis: Long = 0L
)

@Singleton
class SettingsStore @Inject constructor(@ApplicationContext private val context: Context) {

    private object K {
        val serverUrl = stringPreferencesKey("server_url")
        val installationId = stringPreferencesKey("installation_id")
        val deviceId = stringPreferencesKey("device_id")
        val userJson = stringPreferencesKey("user_json")
        val onboardingDone = booleanPreferencesKey("onboarding_done")
        val captureEnabled = booleanPreferencesKey("capture_enabled")
        val receiveEnabled = booleanPreferencesKey("receive_enabled")
        val captureShopId = stringPreferencesKey("capture_shop_id")
        val selectedShopId = stringPreferencesKey("selected_shop_id")
        val captureSubIds = stringSetPreferencesKey("capture_sub_ids")
        val uploadAll = booleanPreferencesKey("upload_all_providers")
        val uploadProviderKeys = stringSetPreferencesKey("upload_provider_keys")
        val sendSubId = intPreferencesKey("send_sub_id")
        val notificationsEnabled = booleanPreferencesKey("notifications_enabled")
        val notifyCredit = booleanPreferencesKey("notify_credit")
        val notifyDebit = booleanPreferencesKey("notify_debit")
        val showBalanceOwn = booleanPreferencesKey("show_balance_own")
        val fallbackWindow = intPreferencesKey("fallback_window_seconds")
        val allowUnknown = booleanPreferencesKey("allow_unknown_sender_fallback")
        val actAsGateway = booleanPreferencesKey("act_as_sms_gateway")
        val shareUnknown = booleanPreferencesKey("share_unknown_formats")
        val ethiopianCalendar = booleanPreferencesKey("ethiopian_calendar")
        val themeMode = stringPreferencesKey("theme_mode")
        val appLock = booleanPreferencesKey("app_lock")
        val biometric = booleanPreferencesKey("biometric")
        val reconcileCursor = longPreferencesKey("reconcile_cursor")
        val captureConfig = stringPreferencesKey("capture_config_json")
        val pinnedKeyId = stringPreferencesKey("pinned_key_id")
        val pinnedPublicKey = stringPreferencesKey("pinned_public_key")
        val lastNotifiedUpdate = intPreferencesKey("last_notified_update")
        val lastHeartbeat = longPreferencesKey("last_heartbeat")
        val lastSmsAt = longPreferencesKey("last_sms_at")
    }

    val prefs: Flow<AppPrefs> = context.dataStore.data.map { p ->
        AppPrefs(
            serverUrl = p[K.serverUrl] ?: BuildConfig.DEFAULT_SERVER_URL,
            installationId = p[K.installationId].orEmpty(),
            deviceId = p[K.deviceId],
            userJson = p[K.userJson],
            onboardingDone = p[K.onboardingDone] ?: false,
            captureEnabled = p[K.captureEnabled] ?: false,
            receiveEnabled = p[K.receiveEnabled] ?: true,
            captureShopId = p[K.captureShopId],
            selectedShopId = p[K.selectedShopId],
            captureSubIds = p[K.captureSubIds].orEmpty().mapNotNull { it.toIntOrNull() }.toSet(),
            uploadAllProviders = p[K.uploadAll] ?: true,
            uploadProviderKeys = p[K.uploadProviderKeys].orEmpty(),
            sendSubId = p[K.sendSubId] ?: -1,
            notificationsEnabled = p[K.notificationsEnabled] ?: true,
            notifyCredit = p[K.notifyCredit] ?: true,
            notifyDebit = p[K.notifyDebit] ?: true,
            showBalanceInOwnNotification = p[K.showBalanceOwn] ?: true,
            fallbackWindowSeconds = p[K.fallbackWindow] ?: 60,
            allowUnknownSenderFallback = p[K.allowUnknown] ?: false,
            actAsSmsGateway = p[K.actAsGateway] ?: true,
            shareUnknownFormats = p[K.shareUnknown] ?: false,
            ethiopianCalendar = p[K.ethiopianCalendar] ?: false,
            themeMode = p[K.themeMode] ?: "system",
            appLockEnabled = p[K.appLock] ?: false,
            biometricEnabled = p[K.biometric] ?: false,
            reconcileCursorMillis = p[K.reconcileCursor] ?: 0L,
            captureConfigJson = p[K.captureConfig],
            pinnedKeyId = p[K.pinnedKeyId],
            pinnedPublicKey = p[K.pinnedPublicKey],
            lastNotifiedUpdateCode = p[K.lastNotifiedUpdate] ?: 0,
            lastHeartbeatAtMillis = p[K.lastHeartbeat] ?: 0L,
            lastSmsAtMillis = p[K.lastSmsAt] ?: 0L
        )
    }

    suspend fun snapshot(): AppPrefs = prefs.first()

    /** Blocking read for OkHttp/Retrofit plumbing that cannot suspend (cheap after first load). */
    fun snapshotBlocking(): AppPrefs = runBlocking { snapshot() }

    /** Returns the stable per-install id, creating it on first use. */
    suspend fun installationId(): String {
        val existing = snapshot().installationId
        if (existing.isNotEmpty()) return existing
        val fresh = UUID.randomUUID().toString()
        context.dataStore.edit { if (it[K.installationId].isNullOrEmpty()) it[K.installationId] = fresh }
        return snapshot().installationId
    }

    private suspend fun <T> put(key: Preferences.Key<T>, value: T?) {
        context.dataStore.edit { if (value == null) it.remove(key) else it[key] = value }
    }

    suspend fun setServerUrl(v: String) = put(K.serverUrl, v.trim().trimEnd('/'))
    suspend fun setDeviceId(v: String?) = put(K.deviceId, v)
    suspend fun setUserJson(v: String?) = put(K.userJson, v)
    suspend fun setOnboardingDone(v: Boolean) = put(K.onboardingDone, v)
    suspend fun setCaptureEnabled(v: Boolean) = put(K.captureEnabled, v)
    suspend fun setReceiveEnabled(v: Boolean) = put(K.receiveEnabled, v)
    suspend fun setCaptureShopId(v: String?) = put(K.captureShopId, v)
    suspend fun setSelectedShopId(v: String?) = put(K.selectedShopId, v)
    suspend fun setCaptureSubIds(v: Set<Int>) = put(K.captureSubIds, v.map { it.toString() }.toSet())

    /**
     * Switches between "all banks" and "only selected banks". The first switch to "only selected" starts from
     * [seedKeys] (every known bank), so nothing changes until the user unticks a bank.
     */
    suspend fun setUploadAllProviders(all: Boolean, seedKeys: Set<String> = emptySet()) {
        context.dataStore.edit {
            if (!all && it[K.uploadProviderKeys].isNullOrEmpty()) it[K.uploadProviderKeys] = seedKeys
            it[K.uploadAll] = all
        }
    }

    suspend fun setUploadProviderKeys(v: Set<String>) = put(K.uploadProviderKeys, v)

    /** Read-modify-write in one transaction, so quick taps on several banks never lose one. */
    suspend fun toggleUploadProvider(key: String, on: Boolean) {
        context.dataStore.edit {
            val current = it[K.uploadProviderKeys].orEmpty()
            it[K.uploadProviderKeys] = if (on) current + key else current - key
        }
    }
    suspend fun setSendSubId(v: Int) = put(K.sendSubId, v)
    suspend fun setNotificationsEnabled(v: Boolean) = put(K.notificationsEnabled, v)
    suspend fun setNotifyCredit(v: Boolean) = put(K.notifyCredit, v)
    suspend fun setNotifyDebit(v: Boolean) = put(K.notifyDebit, v)
    suspend fun setShowBalanceOwn(v: Boolean) = put(K.showBalanceOwn, v)
    suspend fun setFallbackWindowSeconds(v: Int) = put(K.fallbackWindow, v.coerceIn(10, 3600))
    suspend fun setAllowUnknownSenderFallback(v: Boolean) = put(K.allowUnknown, v)
    suspend fun setActAsSmsGateway(v: Boolean) = put(K.actAsGateway, v)
    suspend fun setShareUnknownFormats(v: Boolean) = put(K.shareUnknown, v)
    suspend fun setEthiopianCalendar(v: Boolean) = put(K.ethiopianCalendar, v)
    suspend fun setThemeMode(v: String) = put(K.themeMode, v)
    suspend fun setAppLock(v: Boolean) = put(K.appLock, v)
    suspend fun setBiometric(v: Boolean) = put(K.biometric, v)
    suspend fun setReconcileCursor(v: Long) = put(K.reconcileCursor, v)
    suspend fun setCaptureConfigJson(v: String?) = put(K.captureConfig, v)
    suspend fun setPinnedKey(keyId: String?, publicKey: String?) {
        context.dataStore.edit {
            if (keyId == null) it.remove(K.pinnedKeyId) else it[K.pinnedKeyId] = keyId
            if (publicKey == null) it.remove(K.pinnedPublicKey) else it[K.pinnedPublicKey] = publicKey
        }
    }
    suspend fun setLastNotifiedUpdate(v: Int) = put(K.lastNotifiedUpdate, v)
    suspend fun setLastHeartbeat(v: Long) = put(K.lastHeartbeat, v)
    suspend fun setLastSmsAt(v: Long) = put(K.lastSmsAt, v)

    /** Clears account-bound state on logout; keeps server URL, installation id and device preferences. */
    suspend fun clearSession() {
        context.dataStore.edit {
            it.remove(K.userJson)
            it.remove(K.deviceId)
            it.remove(K.captureShopId)
            it.remove(K.selectedShopId)
            it.remove(K.captureConfig)
            it.remove(K.onboardingDone)
        }
    }
}
