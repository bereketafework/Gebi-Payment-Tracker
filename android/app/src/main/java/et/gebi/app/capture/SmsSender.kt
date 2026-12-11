package et.gebi.app.capture

import android.Manifest
import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.telephony.SmsManager
import android.util.Log
import androidx.core.content.ContextCompat
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.coroutines.resume

/**
 * Sends SMS from this phone's SIM (offline fallback + device-as-gateway). Long texts are split with
 * `divideMessage` and sent multipart; the chosen subscription id selects the SIM on dual-SIM phones.
 * Waits for the radio's per-part "sent" result so the server gets an honest SENT/FAILED.
 */
@Singleton
class SmsSender @Inject constructor(@ApplicationContext private val context: Context) {

    data class Outcome(val sent: Boolean, val error: String?)

    fun canSend(): Boolean =
        context.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY_MESSAGING) &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED

    suspend fun send(to: String, body: String, subscriptionId: Int?): Outcome {
        if (!canSend()) return Outcome(false, "SEND_SMS permission not granted")
        val manager = runCatching { resolveManager(subscriptionId) }.getOrElse { return Outcome(false, it.message ?: "No SmsManager") }
        val parts = runCatching { manager.divideMessage(body) }.getOrNull()?.takeIf { it.isNotEmpty() } ?: arrayListOf(body)

        val action = "et.gebi.app.SMS_SENT." + UUID.randomUUID()
        val remaining = AtomicInteger(parts.size)
        var failure: String? = null

        val result = withTimeoutOrNull(SEND_TIMEOUT_MS) {
            suspendCancellableCoroutine { cont ->
                val receiver = object : BroadcastReceiver() {
                    override fun onReceive(c: Context, intent: Intent) {
                        if (resultCode != Activity.RESULT_OK && failure == null) failure = describe(resultCode)
                        if (remaining.decrementAndGet() == 0) {
                            runCatching { context.unregisterReceiver(this) }
                            if (cont.isActive) cont.resume(Outcome(failure == null, failure))
                        }
                    }
                }
                ContextCompat.registerReceiver(context, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
                cont.invokeOnCancellation { runCatching { context.unregisterReceiver(receiver) } }
                val intents = ArrayList<PendingIntent>(parts.size)
                parts.indices.forEach { i ->
                    intents += PendingIntent.getBroadcast(
                        context,
                        i,
                        Intent(action).setPackage(context.packageName),
                        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT
                    )
                }
                try {
                    if (parts.size == 1) manager.sendTextMessage(to, null, parts[0], intents[0], null)
                    else manager.sendMultipartTextMessage(to, null, parts, intents, null)
                } catch (e: Exception) {
                    runCatching { context.unregisterReceiver(receiver) }
                    if (cont.isActive) cont.resume(Outcome(false, e.message ?: e.javaClass.simpleName))
                }
            }
        }
        // No radio callback within the timeout: the SMS was handed to the modem; report SENT rather than
        // risking a duplicate SMS from the server gateway.
        return result ?: Outcome(true, null).also { Log.w(TAG, "No sent-confirmation from radio for SMS to ${mask(to)}") }
    }

    @Suppress("DEPRECATION")
    private fun resolveManager(subId: Int?): SmsManager {
        val id = subId?.takeIf { it >= 0 }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val base = context.getSystemService(SmsManager::class.java) ?: error("SmsManager unavailable")
            return if (id != null) base.createForSubscriptionId(id) else base
        }
        return if (id != null) SmsManager.getSmsManagerForSubscriptionId(id) else SmsManager.getDefault()
    }

    private fun describe(code: Int): String = when (code) {
        SmsManager.RESULT_ERROR_GENERIC_FAILURE -> "Generic failure"
        SmsManager.RESULT_ERROR_NO_SERVICE -> "No service"
        SmsManager.RESULT_ERROR_NULL_PDU -> "Null PDU"
        SmsManager.RESULT_ERROR_RADIO_OFF -> "Radio off"
        SmsManager.RESULT_ERROR_LIMIT_EXCEEDED -> "SMS limit exceeded"
        SmsManager.RESULT_ERROR_SHORT_CODE_NOT_ALLOWED -> "Short code not allowed"
        else -> "SMS error $code"
    }

    companion object {
        private const val TAG = "SmsSender"
        private const val SEND_TIMEOUT_MS = 45_000L
        fun mask(phone: String) = if (phone.length > 6) phone.take(4) + "****" + phone.takeLast(2) else "****"
    }
}
