package et.gebi.app.data.repo

import androidx.room.withTransaction
import et.gebi.app.core.Times
import et.gebi.app.data.db.AppDatabase
import et.gebi.app.data.db.PendingAckEntity
import et.gebi.app.data.db.TransactionEntity
import et.gebi.app.data.remote.AckItem
import et.gebi.app.data.remote.AckRequest
import et.gebi.app.data.remote.ApiClient
import et.gebi.app.data.remote.ManualTransactionRequest
import et.gebi.app.data.remote.Page
import et.gebi.app.data.remote.TransactionView
import et.gebi.app.data.remote.VerificationResult
import et.gebi.app.data.remote.VerificationSummary
import et.gebi.app.work.WorkScheduler
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.json.Json
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Local ledger (Room) + server transactions: feed resync, realtime/push upserts, delivery acks,
 * detail, re-verification and manual entries (contract §4.4).
 */
@Singleton
class TransactionRepository @Inject constructor(
    private val api: ApiClient,
    private val db: AppDatabase,
    private val json: Json,
    private val scheduler: WorkScheduler
) {
    private val dao = db.transactionDao()

    fun observeFeed(shopId: String?, direction: String?): Flow<List<TransactionEntity>> = dao.observeFeed(shopId, direction)

    fun observe(id: Long): Flow<TransactionEntity?> = dao.observeById(id)

    suspend fun get(id: Long): TransactionEntity? = dao.getById(id)

    fun verificationOf(e: TransactionEntity): VerificationSummary? =
        e.verificationJson?.let { runCatching { json.decodeFromString(VerificationSummary.serializer(), it) }.getOrNull() }

    /**
     * Inserts or updates a server transaction. Links it to a not-yet-acknowledged CAPTURED row of this phone
     * (same shop + provider + reference) so the owner never sees the same payment twice.
     */
    suspend fun upsertRemote(view: TransactionView, deliveryId: String? = null): TransactionEntity = db.withTransaction {
        val existing = dao.getByServerId(view.id)
            ?: view.reference?.let { ref -> findUnlinkedCaptured(view.shopId, view.provider, view.direction, ref) }
        if (existing != null) {
            val merged = mergeInto(existing, view, deliveryId)
            dao.update(merged)
            merged
        } else {
            val fresh = toEntity(view, deliveryId)
            val id = dao.insertIgnore(fresh)
            if (id > 0) fresh.copy(id = id) else dao.getByServerId(view.id) ?: fresh
        }
    }

    private suspend fun findUnlinkedCaptured(shopId: String, provider: String, direction: String, reference: String): TransactionEntity? =
        dao.findUnlinkedCaptured(shopId, provider, direction, reference)

    /** Called after a successful ingest: links the captured row to its server id, dropping any duplicate REMOTE row. */
    suspend fun onUploaded(clientId: String, serverId: String, duplicate: Boolean, verification: String?, flags: List<String>) =
        db.withTransaction {
            val captured = dao.getByClientId(clientId) ?: return@withTransaction
            val remoteTwin = dao.getByServerId(serverId)
            if (remoteTwin != null && remoteTwin.id != captured.id) {
                dao.deleteById(remoteTwin.id)
            }
            val mergedFlags = (captured.flagSet + flags).joinToString(",")
            dao.markUploaded(
                clientId = clientId,
                state = if (duplicate) TransactionEntity.UPLOAD_DUPLICATE else TransactionEntity.UPLOAD_UPLOADED,
                serverId = serverId,
                verification = verification ?: captured.verificationStatus,
                flags = mergedFlags
            )
            if (remoteTwin != null && remoteTwin.id != captured.id) {
                dao.getByClientId(clientId)?.let { dao.update(mergeInto(it, null, remoteTwin.deliveryId, remoteTwin)) }
            }
        }

    private fun mergeInto(e: TransactionEntity, v: TransactionView?, deliveryId: String?, twin: TransactionEntity? = null): TransactionEntity {
        if (v == null) {
            return e.copy(
                verificationStatus = twin?.verificationStatus ?: e.verificationStatus,
                verificationJson = twin?.verificationJson ?: e.verificationJson,
                summary = twin?.summary ?: e.summary,
                deliveryId = deliveryId ?: e.deliveryId,
                seen = e.seen || (twin?.seen ?: false),
                updatedAtMillis = System.currentTimeMillis()
            )
        }
        val captured = e.origin == TransactionEntity.ORIGIN_CAPTURED
        return e.copy(
            serverId = v.id,
            shopId = v.shopId,
            shopName = v.shopName ?: e.shopName,
            // The capture phone keeps its own full parse (owner view); remote rows take the server projection.
            counterparty = if (captured) e.counterparty ?: v.counterparty else v.counterparty,
            counterpartyAccount = if (captured) e.counterpartyAccount ?: v.counterpartyAccount else v.counterpartyAccount,
            reference = if (captured) e.reference ?: v.reference else v.reference,
            reason = if (captured) e.reason ?: v.reason else v.reason,
            balance = if (captured) e.balance ?: v.balance else v.balance,
            fee = if (captured) e.fee ?: v.fee else v.fee,
            accountId = v.accountId ?: e.accountId,
            flags = (e.flagSet + v.flags).joinToString(","),
            hidden = if (captured) "" else v.hidden.joinToString(","),
            verificationStatus = v.verification?.status ?: e.verificationStatus,
            verificationJson = v.verification?.let { json.encodeToString(VerificationSummary.serializer(), it) } ?: e.verificationJson,
            summary = v.summary ?: e.summary,
            capturedByName = v.capturedBy?.deviceName ?: e.capturedByName,
            deliveryId = deliveryId ?: e.deliveryId,
            serverCursor = v.cursor ?: e.serverCursor,
            updatedAtMillis = System.currentTimeMillis()
        )
    }

    private fun toEntity(v: TransactionView, deliveryId: String?): TransactionEntity {
        val occurred = Times.parseIso(v.occurredAt) ?: Times.parseIso(v.receivedAt) ?: Times.parseIso(v.createdAt) ?: Instant.now()
        val received = Times.parseIso(v.receivedAt) ?: occurred
        return TransactionEntity(
            serverId = v.id,
            origin = TransactionEntity.ORIGIN_REMOTE,
            shopId = v.shopId,
            shopName = v.shopName,
            providerKey = v.provider,
            providerName = v.providerName ?: v.provider,
            providerShortName = v.providerName,
            direction = v.direction,
            type = v.type,
            amount = v.amount,
            currency = v.currency,
            counterparty = v.counterparty,
            counterpartyAccount = v.counterpartyAccount,
            accountId = v.accountId,
            reference = v.reference,
            reason = v.reason,
            balance = v.balance,
            fee = v.fee,
            occurredAtMillis = occurred.toEpochMilli(),
            receivedAtMillis = received.toEpochMilli(),
            matchedBy = v.parseSource,
            ruleVersion = v.ruleVersion,
            flags = v.flags.joinToString(","),
            hidden = v.hidden.joinToString(","),
            verificationStatus = v.verification?.status ?: "PENDING",
            verificationJson = v.verification?.let { json.encodeToString(VerificationSummary.serializer(), it) },
            summary = v.summary,
            capturedByName = v.capturedBy?.deviceName,
            deliveryId = deliveryId,
            uploadState = TransactionEntity.UPLOAD_NOT_REQUIRED,
            serverCursor = v.cursor
        )
    }

    /**
     * Resync after (re)connect: pulls the newest feed pages (newest first) and upserts them, stopping
     * once a whole page is already known or [maxPages] is reached.
     */
    suspend fun syncFeed(maxPages: Int = 4): Result<Int> {
        var cursor: String? = null
        var total = 0
        repeat(maxPages) {
            val page: Page<TransactionView> = api.call { feed(cursor, 50) }.getOrElse { return Result.failure(it) }
            var known = 0
            for (v in page.items) {
                if (dao.getByServerId(v.id) != null) known++
                upsertRemote(v)
            }
            total += page.items.size
            if (page.nextCursor == null || page.items.isEmpty() || known == page.items.size) return Result.success(total)
            cursor = page.nextCursor
        }
        return Result.success(total)
    }

    /** Sends a delivery ack now; queues it for [et.gebi.app.work.AckWorker] if the network fails. */
    suspend fun ack(deliveryId: String?, transactionId: String?, state: String, channel: String) {
        if (deliveryId == null && transactionId == null) return
        val item = AckItem(deliveryId = deliveryId, transactionId = transactionId, state = state, channel = channel)
        val ok = api.callUnit { ack(AckRequest(listOf(item))) }.isSuccess
        if (!ok) {
            db.pendingAckDao().insert(PendingAckEntity(deliveryId = deliveryId, transactionId = transactionId, state = state, channel = channel))
            scheduler.flushAcks()
        }
    }

    /** Flushes queued acks. Returns false if the server is unreachable (worker retries). */
    suspend fun flushPendingAcks(): Boolean {
        val dao = db.pendingAckDao()
        while (true) {
            val batch = dao.batch(100)
            if (batch.isEmpty()) return true
            val req = AckRequest(batch.map { AckItem(it.deliveryId, it.transactionId, it.state, it.channel) })
            val res = api.callUnit { ack(req) }
            if (res.isFailure) {
                val e = res.exceptionOrNull() as? et.gebi.app.data.remote.ApiException
                if (e?.isRetryable != false) return false
                // Permanent rejection (e.g. 4xx for an unknown delivery): drop it, acks are best effort.
            }
            dao.delete(batch.map { it.id })
        }
    }

    suspend fun markSeenLocal(id: Long) = dao.markSeen(id)

    /**
     * The user has the feed in front of them: every listed payment counts as seen. Shared payments get one
     * batched SEEN ack, which also stops the server's SMS/email escalation for them.
     */
    suspend fun markAllSeen() {
        val unseen = dao.unseen()
        if (unseen.isEmpty()) return
        dao.markSeen(unseen.map { it.id })
        val acks = unseen
            .filter { it.origin == TransactionEntity.ORIGIN_REMOTE && it.serverId != null }
            .map { AckItem(deliveryId = it.deliveryId, transactionId = if (it.deliveryId == null) it.serverId else null, state = "SEEN", channel = "REALTIME") }
        for (batch in acks.chunked(100)) {
            if (api.callUnit { ack(AckRequest(batch)) }.isFailure) {
                batch.forEach { db.pendingAckDao().insert(PendingAckEntity(deliveryId = it.deliveryId, transactionId = it.transactionId, state = it.state, channel = it.channel)) }
                scheduler.flushAcks()
            }
        }
    }

    /** Stores the bank's answer for a payment checked from this phone (not shared with a shop). */
    suspend fun saveLocalVerification(id: Long, result: VerificationResult) {
        val summary = VerificationSummary(
            status = result.status,
            checkedAt = result.createdAt,
            payerName = result.payerName,
            receiverName = result.receiverName,
            verifiedAmount = result.amount,
            sourceUrl = result.sourceUrl,
            checks = result.checks
        )
        dao.setVerification(id, result.status, json.encodeToString(VerificationSummary.serializer(), summary))
    }

    /** Marks a transaction opened by the user: local seen flag + SEEN ack over HTTP. */
    suspend fun markSeen(e: TransactionEntity) {
        if (!e.seen) dao.markSeen(e.id)
        if (e.origin == TransactionEntity.ORIGIN_REMOTE && e.serverId != null) {
            ack(e.deliveryId, if (e.deliveryId == null) e.serverId else null, "SEEN", "REALTIME")
        }
    }

    suspend fun fetchDetail(shopId: String, serverId: String): Result<TransactionView> =
        api.call { transaction(shopId, serverId) }.onSuccess { upsertRemote(it) }

    suspend fun reverify(shopId: String, serverId: String): Result<TransactionView> =
        api.call { reverify(shopId, serverId) }.onSuccess { upsertRemote(it) }

    suspend fun createManual(shopId: String, req: ManualTransactionRequest): Result<TransactionView> =
        api.call { manualTransaction(shopId, req) }.onSuccess { upsertRemote(it) }

    suspend fun shopHistory(shopId: String, filters: Map<String, String>): Result<Page<TransactionView>> =
        api.call { shopTransactions(shopId, filters) }
}
