package et.gebi.app.capture

import android.util.Log
import et.gebi.app.data.db.DeviceDeliveryDao
import et.gebi.app.data.db.DeviceDeliveryEntity
import et.gebi.app.data.db.TransactionDao
import et.gebi.app.data.db.TransactionEntity
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.repo.SessionRepository
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.work.WorkScheduler
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Runs `fallbackWindowSeconds` after capture. If the transaction still isn't on the server and the shop's
 * cached `smsFallback.mode` allows it, the phone SMSes matching members itself and records each send as a
 * device delivery, which the next upload reports so the server never sends a second SMS.
 */
@Singleton
class OfflineFallback @Inject constructor(
    private val txDao: TransactionDao,
    private val deliveryDao: DeviceDeliveryDao,
    private val shops: ShopRepository,
    private val settings: SettingsStore,
    private val session: SessionRepository,
    private val sender: SmsSender,
    private val scheduler: WorkScheduler
) {
    suspend fun run(clientId: String): String {
        val tx = txDao.getByClientId(clientId) ?: return "missing"
        if (tx.uploadState == TransactionEntity.UPLOAD_UPLOADED || tx.uploadState == TransactionEntity.UPLOAD_DUPLICATE) return "uploaded in time"
        if (tx.fallbackState != TransactionEntity.FALLBACK_NONE) return "already ${tx.fallbackState}"
        // Banks kept on this phone are never relayed to staff by SMS either.
        if (tx.origin == TransactionEntity.ORIGIN_CAPTURED && !UploadPolicy.allows(tx.providerKey, settings.snapshot())) {
            return skip(clientId, "bank not selected for sending")
        }
        val config = shops.cachedCaptureConfig()?.takeIf { it.shopId == tx.shopId }
            ?: return skip(clientId, "no cached capture config")
        if (!sender.canSend()) return skip(clientId, "cannot send SMS")
        if (txDao.claimFallback(clientId) == 0) return "upload in progress"

        try {
            val already = deliveryDao.forTransaction(clientId).map { it.userId }.toSet()
            val decision = FallbackPlanner.plan(
                config = config,
                tx = tx.toPlannerTx(),
                now = Instant.now(),
                ownUserId = session.currentUser()?.id,
                alreadyHandledUserIds = already,
                sentLast24h = deliveryDao.countSentSince(System.currentTimeMillis() - DAY_MS)
            )
            if (decision.planned.isEmpty()) {
                txDao.setFallbackState(clientId, TransactionEntity.FALLBACK_SKIPPED)
                return decision.skipReason ?: "nothing to send"
            }
            val subId = settings.snapshot().sendSubId.takeIf { it >= 0 }
            for (p in decision.planned) {
                val outcome = sender.send(p.phone, p.message, subId)
                deliveryDao.upsert(
                    DeviceDeliveryEntity(
                        clientId = clientId,
                        userId = p.userId,
                        phone = p.phone,
                        status = if (outcome.sent) "SENT" else "FAILED",
                        error = outcome.error,
                        atMillis = System.currentTimeMillis()
                    )
                )
            }
            txDao.setFallbackState(clientId, TransactionEntity.FALLBACK_SENT)
            return "sent ${decision.planned.size}"
        } catch (e: Exception) {
            Log.e(TAG, "Offline fallback failed for $clientId", e)
            txDao.setFallbackState(clientId, TransactionEntity.FALLBACK_SENT)
            return "error: ${e.message}"
        } finally {
            // Upload (now including deviceDeliveries) resumes as soon as the network is back.
            scheduler.upload(clientId)
        }
    }

    private suspend fun skip(clientId: String, reason: String): String {
        txDao.setFallbackState(clientId, TransactionEntity.FALLBACK_SKIPPED)
        return reason
    }

    companion object {
        private const val TAG = "OfflineFallback"
        private const val DAY_MS = 24 * 60 * 60 * 1000L

        fun TransactionEntity.toPlannerTx() = FallbackPlanner.Tx(
            clientId = clientId.orEmpty(),
            provider = providerKey,
            providerShort = providerShortName ?: providerName,
            direction = direction,
            amount = amount,
            currency = currency,
            counterparty = counterparty,
            counterpartyAccount = counterpartyAccount,
            accountSuffix = accountSuffix,
            reference = reference,
            reason = reason,
            balance = balance,
            fee = fee,
            occurredAt = Instant.ofEpochMilli(occurredAtMillis),
            flags = flagSet
        )
    }
}
