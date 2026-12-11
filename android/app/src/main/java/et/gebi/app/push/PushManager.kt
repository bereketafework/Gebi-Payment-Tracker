package et.gebi.app.push

import android.content.Context
import android.util.Log
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import et.gebi.app.BuildConfig
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.coroutines.resume

/**
 * Firebase Cloud Messaging, initialised MANUALLY from BuildConfig (no google-services.json / plugin).
 * When FIREBASE_* values are blank (self-hosted build without Firebase), push is disabled and Gebi
 * relies on realtime while open plus the server's SMS/email escalation.
 */
@Singleton
class PushManager @Inject constructor(@ApplicationContext private val context: Context) {

    @Volatile private var initialized = false

    val isConfigured: Boolean
        get() = BuildConfig.FIREBASE_APP_ID.isNotBlank() && BuildConfig.FIREBASE_API_KEY.isNotBlank() &&
            BuildConfig.FIREBASE_PROJECT_ID.isNotBlank() && BuildConfig.FIREBASE_SENDER_ID.isNotBlank()

    /** Call once from Application.onCreate. Safe to call when not configured. */
    fun initialize(): Boolean {
        if (initialized) return true
        if (!isConfigured) return false
        return runCatching {
            if (FirebaseApp.getApps(context).isEmpty()) {
                val options = FirebaseOptions.Builder()
                    .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                    .setApiKey(BuildConfig.FIREBASE_API_KEY)
                    .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                    .setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
                    .build()
                FirebaseApp.initializeApp(context, options)
            }
            FirebaseMessaging.getInstance().isAutoInitEnabled = true
            initialized = true
            true
        }.getOrElse {
            Log.w(TAG, "Firebase init failed; push disabled", it)
            false
        }
    }

    val isEnabled: Boolean get() = initialized

    /** Current FCM registration token, or null if push is disabled/unavailable (e.g. no Play services). */
    suspend fun tokenOrNull(): String? {
        if (!initialize()) return null
        return withTimeoutOrNull(15_000) {
            suspendCancellableCoroutine { cont ->
                runCatching {
                    FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                        cont.resume(if (task.isSuccessful) task.result else null)
                    }
                }.onFailure { cont.resume(null) }
            }
        }
    }

    companion object {
        private const val TAG = "PushManager"
    }
}
