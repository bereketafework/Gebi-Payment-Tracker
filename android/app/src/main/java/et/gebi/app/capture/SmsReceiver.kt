package et.gebi.app.capture

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.Telephony
import android.telephony.SubscriptionManager
import androidx.core.content.ContextCompat
import et.gebi.app.data.db.OutboxDao
import et.gebi.app.data.db.OutboxSmsEntity
import et.gebi.app.work.WorkScheduler
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.util.UUID
import javax.inject.Inject

/**
 * Manifest-declared SMS_RECEIVED receiver (implicit-broadcast exempt, works while the app is not running).
 * Inside `goAsync()` it ONLY reassembles multipart PDUs and writes raw rows to the Room outbox, then hands
 * off to an expedited WorkManager job — parsing/upload never happen on the broadcast's ~10 s budget.
 */
@AndroidEntryPoint
class SmsReceiver : BroadcastReceiver() {

    @Inject lateinit var outboxDao: OutboxDao
    @Inject lateinit var scheduler: WorkScheduler

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECEIVE_SMS) != PackageManager.PERMISSION_GRANTED) return
        val messages = runCatching { Telephony.Sms.Intents.getMessagesFromIntent(intent) }.getOrNull()
        if (messages.isNullOrEmpty()) return

        val subId = subscriptionIdOf(intent)
        val slot = slotOf(intent)

        // Reassemble multipart messages per originating address, preserving segment order.
        val grouped = LinkedHashMap<String, Pair<Long, StringBuilder>>()
        for (sms in messages) {
            val sender = sms.displayOriginatingAddress?.trim().orEmpty()
            if (sender.isEmpty()) continue
            val ts = sms.timestampMillis.takeIf { it > 0L } ?: System.currentTimeMillis()
            val entry = grouped[sender]
            if (entry == null) grouped[sender] = ts to StringBuilder(sms.displayMessageBody.orEmpty())
            else entry.second.append(sms.displayMessageBody.orEmpty())
        }
        if (grouped.isEmpty()) return

        val pending = goAsync()
        scope.launch {
            try {
                withTimeoutOrNull(8_000) {
                    val now = System.currentTimeMillis()
                    for ((sender, pair) in grouped) {
                        val body = pair.second.toString()
                        if (body.isBlank()) continue
                        val row = OutboxSmsEntity(
                            clientId = UUID.randomUUID().toString(),
                            sender = sender,
                            body = body,
                            receivedAtMillis = pair.first,
                            capturedAtMillis = now,
                            subscriptionId = subId,
                            simSlot = slot,
                            dedupeKey = DedupeKeys.dedupeKey(sender, body, pair.first),
                            bodyHash = DedupeKeys.bodyHash(sender, body),
                            source = OutboxSmsEntity.SOURCE_BROADCAST
                        )
                        val id = outboxDao.insertIgnore(row)
                        if (id > 0) scheduler.capture(id, row.clientId)
                    }
                }
            } finally {
                pending.finish()
            }
        }
    }

    private fun subscriptionIdOf(intent: Intent): Int? {
        val keys = listOf(SubscriptionManager.EXTRA_SUBSCRIPTION_INDEX, "subscription", "android.telephony.extra.SUBSCRIPTION_INDEX")
        for (k in keys) {
            val v = intent.getIntExtra(k, Int.MIN_VALUE)
            if (v != Int.MIN_VALUE && v >= 0) return v
        }
        return null
    }

    private fun slotOf(intent: Intent): Int? {
        val keys = listOf("android.telephony.extra.SLOT_INDEX", "slot", "simSlot", "slot_id", "phone")
        for (k in keys) {
            val v = intent.getIntExtra(k, Int.MIN_VALUE)
            if (v != Int.MIN_VALUE && v >= 0) return v
        }
        return null
    }

    companion object {
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    }
}
