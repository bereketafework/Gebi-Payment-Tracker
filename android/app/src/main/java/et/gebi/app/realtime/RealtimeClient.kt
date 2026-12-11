package et.gebi.app.realtime

import android.util.Log
import et.gebi.app.capture.GatewaySmsHandler
import et.gebi.app.core.Money
import et.gebi.app.data.db.TransactionEntity
import et.gebi.app.data.prefs.SecureStore
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.ApiClient
import et.gebi.app.data.remote.DeviceAlertEvent
import et.gebi.app.data.remote.ExpectedMatchedEvent
import et.gebi.app.data.remote.MemberInvitedEvent
import et.gebi.app.data.remote.ServerUrls
import et.gebi.app.data.remote.SmsSendCommand
import et.gebi.app.data.remote.TransactionNewEvent
import et.gebi.app.data.remote.TransactionUpdatedEvent
import et.gebi.app.data.remote.TransactionView
import et.gebi.app.data.repo.TransactionRepository
import et.gebi.app.data.repo.VerificationRepository
import et.gebi.app.di.AppScope
import et.gebi.app.di.ServerConfig
import et.gebi.app.notifications.Notifier
import et.gebi.app.work.WorkScheduler
import io.socket.client.IO
import io.socket.client.Socket
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import org.json.JSONObject
import java.net.URI
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton

enum class ConnectionState { DISCONNECTED, CONNECTING, CONNECTED }

/**
 * Socket.IO connection to `/rt` while the app is in the foreground (contract §5). Every `transaction.new`
 * is acknowledged DELIVERED (socket ack, HTTP fallback); reconnects resync via `GET /feed`.
 */
@Singleton
class RealtimeClient @Inject constructor(
    private val api: ApiClient,
    private val secure: SecureStore,
    private val settings: SettingsStore,
    private val serverConfig: ServerConfig,
    private val transactions: TransactionRepository,
    private val verification: VerificationRepository,
    private val gateway: GatewaySmsHandler,
    private val notifier: Notifier,
    private val scheduler: WorkScheduler,
    private val json: Json,
    @AppScope private val scope: CoroutineScope
) {
    private val _state = MutableStateFlow(ConnectionState.DISCONNECTED)
    val state: StateFlow<ConnectionState> = _state

    /** UI refresh hints (e.g. invitations list) without polling. */
    private val _events = MutableSharedFlow<String>(extraBufferCapacity = 16)
    val events: SharedFlow<String> = _events

    private var socket: Socket? = null
    private var socketUrl: String? = null
    private val auth = HashMap<String, String>()
    private val refreshing = AtomicBoolean(false)
    private var stopJob: Job? = null
    @Volatile private var wanted = false

    @Synchronized
    fun start() {
        stopJob?.cancel()
        val token = secure.accessToken ?: return
        wanted = true
        val url = ServerUrls.socket(serverConfig.serverUrl)
        auth["token"] = token
        scope.launch { settings.snapshot().deviceId?.let { synchronized(this@RealtimeClient) { auth["deviceId"] = it } } }
        socket?.let { if (socketUrl == url) { if (!it.connected()) it.connect(); return } else it.disconnectAndOff() }

        val opts = IO.Options.builder()
            .setPath("/socket.io")
            .setTransports(arrayOf("websocket"))
            .setReconnection(true)
            .setReconnectionDelay(1_000)
            .setReconnectionDelayMax(30_000)
            .setTimeout(20_000)
            .setAuth(auth)
            .build()
        opts.callFactory = api.okHttp
        opts.webSocketFactory = api.okHttp
        val s = IO.socket(URI.create(url), opts)
        socket = s
        socketUrl = url
        bind(s)
        _state.value = ConnectionState.CONNECTING
        s.connect()
    }

    /** Disconnects shortly after the app goes to background (grace period avoids flapping on rotation). */
    fun stopSoon() {
        stopJob?.cancel()
        stopJob = scope.launch {
            delay(5_000)
            stop()
        }
    }

    @Synchronized
    fun stop() {
        wanted = false
        socket?.disconnectAndOff()
        socket = null
        socketUrl = null
        _state.value = ConnectionState.DISCONNECTED
    }

    private fun Socket.disconnectAndOff() {
        off()
        disconnect()
    }

    private fun bind(s: Socket) {
        s.on(Socket.EVENT_CONNECT) {
            _state.value = ConnectionState.CONNECTED
            scope.launch(Dispatchers.IO) {
                transactions.syncFeed()
                transactions.flushPendingAcks()
            }
        }
        s.on(Socket.EVENT_DISCONNECT) { args ->
            _state.value = ConnectionState.CONNECTING
            // socket.io never auto-reconnects after a server-side disconnect (e.g. token expiry) → do it ourselves.
            if (args.firstOrNull()?.toString() == "io server disconnect") reconnectLater()
        }
        s.on(Socket.EVENT_CONNECT_ERROR) { args ->
            _state.value = ConnectionState.CONNECTING
            // Handshake auth failure (contract §5): message "UNAUTHENTICATED"; the client must refresh + connect() itself.
            val first = args.firstOrNull()
            val msg = (first as? JSONObject)?.optString("message") ?: (first as? Throwable)?.message ?: first?.toString().orEmpty()
            if (msg.contains("UNAUTHENTICATED", ignoreCase = true)) refreshAndReconnect()
        }
        s.on("error") { args ->
            val code = (args.firstOrNull() as? JSONObject)?.optString("code")
            if (code == "UNAUTHENTICATED") refreshAndReconnect()
        }

        s.on("transaction.new") { args -> decode(args, TransactionNewEvent.serializer())?.let { onTransactionNew(it) } }
        s.on("transaction.updated") { args ->
            decode(args, TransactionUpdatedEvent.serializer())?.let { e -> scope.launch { transactions.upsertRemote(e.transaction) } }
        }
        s.on("expected.matched") { args ->
            decode(args, ExpectedMatchedEvent.serializer())?.let { e ->
                verification.emitMatched(e.expectedPayment)
                scope.launch {
                    transactions.upsertRemote(e.transaction)
                    notifier.showExpectedMatched(e.expectedPayment.id, e.transaction.amount, e.transaction.counterparty)
                }
            }
        }
        s.on("member.invited") { args ->
            decode(args, MemberInvitedEvent.serializer())?.let { e ->
                notifier.showInvitation(e.shop?.name ?: e.member.shop?.name ?: "")
                _events.tryEmit(EVENT_INVITATIONS)
            }
        }
        s.on("device.sms.send") { args ->
            decode(args, SmsSendCommand.serializer())?.let { cmd -> scope.launch { gateway.accept(cmd) } }
        }
        s.on("device.alert") { args ->
            decode(args, DeviceAlertEvent.serializer())?.let { notifier.showDeviceAlert(it.type, it.detail) }
        }
        s.on("rules.updated") { scheduler.rulesSyncNow() }
    }

    private fun onTransactionNew(e: TransactionNewEvent) {
        scope.launch {
            val local = transactions.upsertRemote(e.transaction, e.deliveryId)
            ackDelivered(e.deliveryId, e.transaction.id)
            val prefs = settings.snapshot()
            // Rows captured on THIS phone were already notified by the capture pipeline.
            if (local.origin != TransactionEntity.ORIGIN_CAPTURED && prefs.notificationsEnabled &&
                ((e.transaction.direction == "CREDIT" && prefs.notifyCredit) || (e.transaction.direction == "DEBIT" && prefs.notifyDebit))
            ) {
                val (title, body) = titleBody(e.transaction)
                notifier.showRemote(e.transaction.id, local.id, e.transaction.direction, title, body)
            }
            _events.tryEmit(EVENT_FEED)
        }
    }

    /**
     * DELIVERED ack over the socket (`ack` {deliveryId, state, channel}; the server sends no reply). Emits are
     * buffered by socket.io while reconnecting; with no socket at all the ack goes over HTTP / the ack queue.
     */
    private fun ackDelivered(deliveryId: String?, transactionId: String) {
        val s = socket
        if (s == null || !s.connected()) {
            scope.launch { transactions.ack(deliveryId, if (deliveryId == null) transactionId else null, "DELIVERED", "REALTIME") }
            return
        }
        s.emit("ack", ackPayload(deliveryId, transactionId, "DELIVERED"))
    }

    /** SEEN ack when the user opens a transaction (socket if connected, else HTTP via repository). */
    fun ackSeen(deliveryId: String?, transactionId: String?): Boolean {
        val s = socket ?: return false
        if (!s.connected() || (deliveryId == null && transactionId == null)) return false
        s.emit("ack", ackPayload(deliveryId, transactionId, "SEEN"))
        return true
    }

    private fun ackPayload(deliveryId: String?, transactionId: String?, state: String): JSONObject = JSONObject().apply {
        if (deliveryId != null) put("deliveryId", deliveryId) else put("transactionId", transactionId)
        put("state", state)
        put("channel", "REALTIME")
    }

    private fun reconnectLater() {
        scope.launch {
            delay(1_500)
            synchronized(this@RealtimeClient) {
                val s = socket
                if (wanted && s != null && !s.connected() && !refreshing.get()) s.connect()
            }
        }
    }

    private fun refreshAndReconnect() {
        if (!refreshing.compareAndSet(false, true)) return
        scope.launch(Dispatchers.IO) {
            try {
                val tokens = api.refreshBlocking()
                synchronized(this@RealtimeClient) {
                    if (tokens == null) {
                        stop()
                        return@launch
                    }
                    auth["token"] = tokens.accessToken
                    if (wanted) socket?.let { it.disconnect(); it.connect() }
                }
            } finally {
                refreshing.set(false)
            }
        }
    }

    private fun <T> decode(args: Array<Any?>, serializer: KSerializer<T>): T? {
        val raw = args.firstOrNull() ?: return null
        return runCatching { json.decodeFromString(serializer, raw.toString()) }
            .onFailure { Log.w(TAG, "Bad realtime payload: ${it.message}") }
            .getOrNull()
    }

    companion object {
        private const val TAG = "RealtimeClient"
        const val EVENT_FEED = "feed"
        const val EVENT_INVITATIONS = "invitations"

        fun titleBody(v: TransactionView): Pair<String, String> {
            val sign = if (v.direction == "DEBIT") "−" else "+"
            val title = "$sign${Money.format(v.amount)} ${v.currency} · ${v.providerName ?: v.provider}"
            val body = v.summary ?: listOfNotNull(
                v.counterparty?.let { (if (v.direction == "DEBIT") "To " else "From ") + it },
                v.reference?.let { "Ref $it" },
                v.verification?.status?.takeIf { it == "VERIFIED" }?.let { "Verified ✓" }
            ).joinToString(" · ")
            return title to body
        }
    }
}
