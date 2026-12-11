package et.gebi.app.capture

import android.content.Context
import android.provider.Telephony
import et.gebi.app.data.db.OutboxDao
import et.gebi.app.data.db.OutboxSmsEntity
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.parser.RulesRepository
import et.gebi.app.work.WorkScheduler
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Safety net for missed broadcasts (process killed, OEM battery savers, receiver disabled after an update):
 * every 15 min reads the SMS inbox since a cursor, keeps only messages from known provider senders
 * (whitelist = rule bundle addresses), and enqueues any not yet in the outbox.
 */
@Singleton
class InboxReconciler @Inject constructor(
    @ApplicationContext private val context: Context,
    private val env: DeviceEnvironment,
    private val outbox: OutboxDao,
    private val rules: RulesRepository,
    private val settings: SettingsStore,
    private val scheduler: WorkScheduler
) {
    data class Summary(val scanned: Int, val enqueued: Int)

    suspend fun reconcile(): Summary = withContext(Dispatchers.IO) {
        val prefs = settings.snapshot()
        if (!prefs.captureEnabled || !env.hasReadSms) return@withContext Summary(0, 0)
        val now = System.currentTimeMillis()
        // First run: look back only a short time so enabling capture doesn't import (and alert on) old history.
        val cursor = prefs.reconcileCursorMillis.takeIf { it > 0 } ?: (now - FIRST_RUN_LOOKBACK_MS)
        val since = cursor - OVERLAP_MS
        val engine = rules.engine()

        var scanned = 0
        var enqueued = 0
        var newest = cursor
        val projection = arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE, Telephony.Sms.SUBSCRIPTION_ID)
        context.contentResolver.query(
            Telephony.Sms.Inbox.CONTENT_URI,
            projection,
            "${Telephony.Sms.DATE} > ?",
            arrayOf(since.toString()),
            "${Telephony.Sms.DATE} ASC"
        )?.use { c ->
            val iAddr = c.getColumnIndex(Telephony.Sms.ADDRESS)
            val iBody = c.getColumnIndex(Telephony.Sms.BODY)
            val iDate = c.getColumnIndex(Telephony.Sms.DATE)
            val iSub = c.getColumnIndex(Telephony.Sms.SUBSCRIPTION_ID)
            while (c.moveToNext() && scanned < MAX_ROWS) {
                scanned++
                val sender = c.getString(iAddr)?.trim().orEmpty()
                val body = c.getString(iBody)?.trim().orEmpty()
                val date = c.getLong(iDate)
                newest = maxOf(newest, date)
                if (sender.isEmpty() || body.isEmpty()) continue
                // Whitelist: only senders that resolve to a known provider by address (not by body hints).
                if (engine.matchProvider(sender, "") == null) continue
                val subId = if (iSub >= 0) c.getInt(iSub).takeIf { it >= 0 } else null
                if (prefs.captureSubIds.isNotEmpty() && subId != null && subId !in prefs.captureSubIds) continue

                val hash = DedupeKeys.bodyHash(sender, body)
                val known = outbox.countByHashInWindow(hash, date - DedupeKeys.RECONCILE_WINDOW_MS, date + DedupeKeys.RECONCILE_WINDOW_MS)
                if (known > 0) continue

                val row = OutboxSmsEntity(
                    clientId = UUID.randomUUID().toString(),
                    sender = sender,
                    body = body,
                    receivedAtMillis = date,
                    capturedAtMillis = now,
                    subscriptionId = subId,
                    dedupeKey = DedupeKeys.dedupeKey(sender, body, date),
                    bodyHash = hash,
                    source = OutboxSmsEntity.SOURCE_RECONCILE
                )
                val id = outbox.insertIgnore(row)
                if (id > 0) {
                    enqueued++
                    scheduler.capture(id, row.clientId)
                }
            }
        }
        settings.setReconcileCursor(newest)
        outbox.prune(now - PRUNE_AFTER_MS)
        Summary(scanned, enqueued)
    }

    companion object {
        const val FIRST_RUN_LOOKBACK_MS = 2 * 60 * 60 * 1000L
        const val OVERLAP_MS = 30 * 60 * 1000L
        const val PRUNE_AFTER_MS = 30L * 24 * 60 * 60 * 1000
        const val MAX_ROWS = 1000
    }
}
