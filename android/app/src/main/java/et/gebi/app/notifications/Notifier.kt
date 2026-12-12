package et.gebi.app.notifications

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import et.gebi.app.MainActivity
import et.gebi.app.R
import et.gebi.app.core.Money
import et.gebi.app.core.PaymentShare
import et.gebi.app.core.Times
import et.gebi.app.data.db.TransactionEntity
import et.gebi.app.parser.model.TxFlags
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * All user-visible notifications. Transaction notifications use an id derived from the transaction key
 * (server id, else client id) so the same payment arriving via socket AND push replaces, never stacks.
 */
@Singleton
class Notifier @Inject constructor(@ApplicationContext private val context: Context) {

    fun ensureChannels() {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        val channels = listOf(
            NotificationChannel(CH_CREDIT, context.getString(R.string.channel_credit), NotificationManager.IMPORTANCE_HIGH).apply {
                description = context.getString(R.string.channel_credit_desc)
                enableLights(true); lightColor = Color.GREEN; enableVibration(true)
            },
            NotificationChannel(CH_DEBIT, context.getString(R.string.channel_debit), NotificationManager.IMPORTANCE_HIGH).apply {
                description = context.getString(R.string.channel_debit_desc)
            },
            NotificationChannel(CH_ALERTS, context.getString(R.string.channel_alerts), NotificationManager.IMPORTANCE_HIGH).apply {
                description = context.getString(R.string.channel_alerts_desc)
                enableLights(true); lightColor = Color.RED; enableVibration(true)
            },
            NotificationChannel(CH_INVITES, context.getString(R.string.channel_invites), NotificationManager.IMPORTANCE_DEFAULT),
            NotificationChannel(CH_STATUS, context.getString(R.string.channel_status), NotificationManager.IMPORTANCE_MIN).apply {
                setShowBadge(false)
            },
            NotificationChannel(CH_UPDATES, context.getString(R.string.channel_updates), NotificationManager.IMPORTANCE_DEFAULT)
        )
        runCatching { nm.createNotificationChannels(channels) }
    }

    fun canPost(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    /** Low-priority ongoing notification used by expedited workers on Android < 12 (ForegroundInfo). */
    fun workerNotification(text: String): Notification {
        ensureChannels()
        return NotificationCompat.Builder(context, CH_STATUS)
            .setSmallIcon(R.drawable.ic_stat_gebi)
            .setContentTitle(context.getString(R.string.app_name))
            .setContentText(text)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setOngoing(true)
            .setSilent(true)
            .build()
    }

    /** A transaction captured from THIS phone's SMS inbox (the owner's own alert). */
    fun showCaptured(tx: TransactionEntity, showBalance: Boolean, ethiopianCalendar: Boolean) {
        if (TxFlags.SPOOF_SUSPECT in tx.flagSet) {
            showSpoofWarning(tx)
            return
        }
        val title = "${Money.signed(tx.direction, tx.amount, tx.currency)} · ${tx.providerShortName ?: tx.providerName}"
        val lines = buildList {
            when {
                tx.type == "AIRTIME" -> add(context.getString(R.string.airtime_for, tx.counterparty ?: "—"))
                else -> tx.counterparty?.let { add((if (tx.direction == "CREDIT") "From " else "To ") + it) }
            }
            tx.reason?.let { add("Reason: $it") }
            tx.reference?.let { add("Ref: $it") }
            if (showBalance) tx.balance?.let { add("Balance: ${Money.format(it)} ${tx.currency}") }
            add(Times.formatMillis(tx.occurredAtMillis, ethiopianCalendar))
        }
        post(
            id = idFor(tx.serverId ?: tx.clientId ?: tx.id.toString()),
            channel = if (tx.direction == "CREDIT") CH_CREDIT else CH_DEBIT,
            title = title,
            text = lines.firstOrNull().orEmpty(),
            bigText = lines.joinToString("\n"),
            intent = openTransaction(tx.id),
            color = if (tx.direction == "CREDIT") COLOR_CREDIT else COLOR_DEBIT,
            share = PaymentShare.text(tx, Times.formatMillis(tx.occurredAtMillis, ethiopianCalendar), shareLabels())
        )
    }

    /** A transaction shared with this user by the server (realtime or push). */
    fun showRemote(key: String, localId: Long?, direction: String, title: String, body: String) {
        post(
            id = idFor(key),
            channel = if (direction == "DEBIT") CH_DEBIT else CH_CREDIT,
            title = title,
            text = body,
            bigText = body,
            intent = if (localId != null) openTransaction(localId) else openRoute(ROUTE_FEED),
            color = if (direction == "DEBIT") COLOR_DEBIT else COLOR_CREDIT,
            share = "$title\n$body\n— ${context.getString(R.string.share_footer)}"
        )
    }

    fun showSpoofWarning(tx: TransactionEntity) {
        post(
            id = idFor("spoof-" + (tx.clientId ?: tx.id.toString())),
            channel = CH_ALERTS,
            title = context.getString(R.string.notif_spoof_title),
            text = context.getString(R.string.notif_spoof_text, tx.sender ?: "?", Money.format(tx.amount)),
            bigText = context.getString(R.string.notif_spoof_text, tx.sender ?: "?", Money.format(tx.amount)),
            intent = openTransaction(tx.id),
            color = COLOR_DEBIT
        )
    }

    fun showExpectedMatched(expectedId: String, amount: String, payer: String?) {
        val text = listOfNotNull(Money.format(amount) + " ETB", payer?.let { "from $it" }).joinToString(" ")
        post(
            id = idFor("expected-$expectedId"),
            channel = CH_CREDIT,
            title = context.getString(R.string.notif_paid_title),
            text = text,
            bigText = text,
            intent = openRoute(ROUTE_EXPECTED),
            color = COLOR_CREDIT
        )
    }

    fun showInvitation(shopName: String) {
        post(
            id = idFor("invite-$shopName"),
            channel = CH_INVITES,
            title = context.getString(R.string.notif_invite_title),
            text = context.getString(R.string.notif_invite_text, shopName),
            bigText = context.getString(R.string.notif_invite_text, shopName),
            intent = openRoute(ROUTE_INVITATIONS),
            color = null
        )
    }

    fun showDeviceAlert(type: String, detail: String?) {
        val title = when (type) {
            "CAPTURE_SILENT" -> context.getString(R.string.notif_capture_silent)
            "PERMISSION_LOST" -> context.getString(R.string.notif_permission_lost)
            else -> type
        }
        post(idFor("alert-$type"), CH_ALERTS, title, detail.orEmpty(), detail.orEmpty(), openRoute(ROUTE_DEVICES), COLOR_DEBIT)
    }

    fun showUpdateAvailable(versionName: String) {
        post(
            id = ID_UPDATE,
            channel = CH_UPDATES,
            title = context.getString(R.string.notif_update_title),
            text = context.getString(R.string.notif_update_text, versionName),
            bigText = context.getString(R.string.notif_update_text, versionName),
            intent = openRoute(ROUTE_SETTINGS),
            color = null
        )
    }

    fun cancelTransaction(key: String) {
        runCatching { NotificationManagerCompat.from(context).cancel(idFor(key)) }
    }

    /** The user opened this payment in the app: its notification (under any of its keys) is done. */
    fun cancelFor(tx: TransactionEntity) {
        listOfNotNull(tx.serverId, tx.clientId, tx.id.toString()).forEach(::cancelTransaction)
        cancelTransaction("spoof-" + (tx.clientId ?: tx.id.toString()))
    }

    /**
     * The user is looking at the feed: payment notifications are read, so they (and the launcher badge
     * count they make) go away. Alerts, invitations and update notices stay until handled.
     */
    fun cancelPaymentNotifications() {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        runCatching {
            nm.activeNotifications
                .filter { it.notification.channelId == CH_CREDIT || it.notification.channelId == CH_DEBIT }
                .forEach { nm.cancel(it.tag, it.id) }
        }
    }

    private fun shareLabels() = PaymentShare.Labels(
        received = context.getString(R.string.share_received),
        sent = context.getString(R.string.share_sent),
        airtime = context.getString(R.string.share_airtime),
        from = context.getString(R.string.d_from),
        to = context.getString(R.string.d_to),
        reference = context.getString(R.string.d_reference),
        reason = context.getString(R.string.d_reason),
        verified = context.getString(R.string.share_verified),
        receipt = context.getString(R.string.d_open_receipt),
        footer = context.getString(R.string.share_footer)
    )

    @SuppressLint("MissingPermission")
    private fun post(
        id: Int,
        channel: String,
        title: String,
        text: String,
        bigText: String,
        intent: PendingIntent,
        color: Int?,
        share: String? = null
    ) {
        if (!canPost()) return
        ensureChannels()
        val n = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_stat_gebi)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(bigText))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(intent)
            .apply { color?.let { setColor(it) } }
            .apply {
                if (share != null) {
                    val chooser = PaymentShare.chooser(share, context.getString(R.string.share_title))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    addAction(
                        android.R.drawable.ic_menu_share,
                        context.getString(R.string.share),
                        PendingIntent.getActivity(context, id, chooser, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
                    )
                }
            }
            .build()
        runCatching { NotificationManagerCompat.from(context).notify(id, n) }
    }

    private fun openTransaction(localId: Long): PendingIntent {
        val i = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(EXTRA_TX_LOCAL_ID, localId)
        }
        return PendingIntent.getActivity(context, (localId % Int.MAX_VALUE).toInt(), i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun openRoute(route: String): PendingIntent {
        val i = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(EXTRA_ROUTE, route)
        }
        return PendingIntent.getActivity(context, route.hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    companion object {
        const val CH_CREDIT = "tx_credit"
        const val CH_DEBIT = "tx_debit"
        const val CH_ALERTS = "alerts"
        const val CH_INVITES = "invites"
        const val CH_STATUS = "capture_status"
        const val CH_UPDATES = "updates"

        const val EXTRA_TX_LOCAL_ID = "gebi.tx_local_id"
        const val EXTRA_ROUTE = "gebi.route"
        const val ROUTE_FEED = "feed"
        const val ROUTE_EXPECTED = "expected"
        const val ROUTE_INVITATIONS = "invitations"
        const val ROUTE_DEVICES = "devices"
        const val ROUTE_SETTINGS = "settings"

        const val ID_WORKER = 41001
        const val ID_UPDATE = 41002

        private const val COLOR_CREDIT = 0xFF137333.toInt()
        private const val COLOR_DEBIT = 0xFFC5221F.toInt()

        /** Stable, positive notification id for a transaction key (never collides with the fixed ids above). */
        fun idFor(key: String): Int = (key.hashCode() and 0x3FFFFFFF) + 100_000
    }
}
