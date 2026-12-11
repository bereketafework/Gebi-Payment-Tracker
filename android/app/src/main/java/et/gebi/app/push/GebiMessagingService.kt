package et.gebi.app.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import et.gebi.app.capture.GatewaySmsHandler
import et.gebi.app.data.db.TransactionDao
import et.gebi.app.data.db.TransactionEntity
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.SmsSendCommand
import et.gebi.app.data.repo.DeviceRepository
import et.gebi.app.data.repo.TransactionRepository
import et.gebi.app.notifications.Notifier
import et.gebi.app.work.WorkScheduler
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import javax.inject.Inject

/**
 * FCM data messages (contract §6). Notification id is derived from transactionId so a payment that also
 * arrives over the socket replaces, never stacks. Each transaction push is acked DELIVERED on channel PUSH.
 */
@AndroidEntryPoint
class GebiMessagingService : FirebaseMessagingService() {

    @Inject lateinit var notifier: Notifier
    @Inject lateinit var transactions: TransactionRepository
    @Inject lateinit var txDao: TransactionDao
    @Inject lateinit var settings: SettingsStore
    @Inject lateinit var devices: DeviceRepository
    @Inject lateinit var gateway: GatewaySmsHandler
    @Inject lateinit var scheduler: WorkScheduler

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        scope.launch { devices.updatePushToken(token) }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val d = message.data
        // onMessageReceived has ~20 s; keep work short and push the rest to WorkManager.
        runBlocking {
            withTimeoutOrNull(15_000) {
                when (d["type"]) {
                    "transaction.new" -> onTransactionNew(d)
                    "transaction.updated" -> scheduler.feedSync()
                    "device.sms.send" -> {
                        val jobId = d["jobId"]; val to = d["to"]; val body = d["body"]
                        if (jobId != null && to != null && body != null) gateway.accept(SmsSendCommand(jobId, to, body, d["deliveryId"]))
                    }
                    "device.alert" -> notifier.showDeviceAlert(d["alertType"] ?: "ALERT", d["detail"])
                    // The server currently spreads the alert payload into the push data, so `type` carries the alert type.
                    "CAPTURE_SILENT", "PERMISSION_LOST" -> notifier.showDeviceAlert(d["type"]!!, d["detail"])
                    "rules.updated" -> scheduler.rulesSyncNow()
                    "member.invited" -> notifier.showInvitation(d["shopName"].orEmpty())
                }
            }
        }
    }

    private suspend fun onTransactionNew(d: Map<String, String>) {
        val txId = d["transactionId"] ?: return
        val deliveryId = d["deliveryId"]
        val prefs = settings.snapshot()
        val local = txDao.getByServerId(txId)
        val direction = d["direction"] ?: "CREDIT"
        val wanted = prefs.notificationsEnabled && ((direction == "CREDIT" && prefs.notifyCredit) || (direction == "DEBIT" && prefs.notifyDebit))
        if (local?.origin != TransactionEntity.ORIGIN_CAPTURED && wanted) {
            notifier.showRemote(
                key = txId,
                localId = local?.id,
                direction = direction,
                title = d["title"] ?: "Gebi",
                body = d["body"].orEmpty()
            )
        }
        transactions.ack(deliveryId, if (deliveryId == null) txId else null, "DELIVERED", "PUSH")
        scheduler.feedSync()
    }
}
