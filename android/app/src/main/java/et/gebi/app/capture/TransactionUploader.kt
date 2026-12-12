package et.gebi.app.capture

import et.gebi.app.core.Times
import et.gebi.app.data.db.DeviceDeliveryDao
import et.gebi.app.data.db.TransactionDao
import et.gebi.app.data.db.TransactionEntity
import et.gebi.app.data.prefs.SecureStore
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.ApiClient
import et.gebi.app.data.remote.ApiException
import et.gebi.app.data.remote.DeviceDeliveryDto
import et.gebi.app.data.remote.IngestTransaction
import et.gebi.app.data.remote.ParseInfo
import et.gebi.app.data.repo.DeviceRepository
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.data.repo.TransactionRepository
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Uploads a captured transaction: `POST /shops/:shopId/transactions/ingest` with
 * `Idempotency-Key = clientId`. Includes SMS the phone already sent offline (`deviceDeliveries`).
 */
@Singleton
class TransactionUploader @Inject constructor(
    private val txDao: TransactionDao,
    private val deliveryDao: DeviceDeliveryDao,
    private val api: ApiClient,
    private val devices: DeviceRepository,
    private val shops: ShopRepository,
    private val transactions: TransactionRepository,
    private val secure: SecureStore,
    private val settings: SettingsStore
) {
    enum class Outcome { DONE, RETRY, FAILED }

    suspend fun upload(clientId: String): Outcome {
        val tx = txDao.getByClientId(clientId) ?: return Outcome.DONE
        if (tx.uploadState == TransactionEntity.UPLOAD_UPLOADED || tx.uploadState == TransactionEntity.UPLOAD_DUPLICATE) return Outcome.DONE
        val shopId = tx.shopId ?: return Outcome.DONE
        if (tx.origin == TransactionEntity.ORIGIN_CAPTURED && !UploadPolicy.allows(tx.providerKey, settings.snapshot())) {
            // The user stopped sending this bank before this one went out: it stays on the phone.
            txDao.setUploadState(clientId, TransactionEntity.UPLOAD_NOT_REQUIRED, UploadPolicy.NOT_SELECTED)
            return Outcome.DONE
        }
        if (!secure.hasSession) return Outcome.RETRY
        if (txDao.claimUpload(clientId) == 0) {
            // The offline fallback is sending SMS right now; upload right after it records deviceDeliveries.
            return Outcome.RETRY
        }
        val deviceId = devices.deviceId()
        if (deviceId == null) {
            txDao.setUploadState(clientId, TransactionEntity.UPLOAD_PENDING, "Device not registered yet")
            return Outcome.RETRY
        }
        val storeRaw = shops.cachedCaptureConfig()?.takeIf { it.shopId == shopId }?.settings?.capture?.storeRawSms == true
        val body = buildIngest(tx, deviceId, storeRaw, deliveryDao.forTransaction(clientId).map {
            DeviceDeliveryDto(userId = it.userId, channel = "SMS", status = it.status, at = Times.toIso(it.atMillis), error = it.error?.take(300))
        })

        val result = api.call { ingest(shopId, clientId, body) }
        return result.fold(
            onSuccess = {
                transactions.onUploaded(clientId, it.id, it.duplicate, it.verificationStatus, it.flags)
                Outcome.DONE
            },
            onFailure = { e ->
                val apiError = e as? ApiException
                if (apiError == null || apiError.isRetryable || apiError.httpStatus == 401) {
                    txDao.setUploadState(clientId, TransactionEntity.UPLOAD_PENDING, e.message)
                    Outcome.RETRY
                } else {
                    // 4xx: invalid payload, device not linked to the shop, no permission… needs user action.
                    txDao.setUploadState(clientId, TransactionEntity.UPLOAD_FAILED, "${apiError.code}: ${apiError.message}")
                    if (apiError.httpStatus == 403) settings.setCaptureConfigJson(null)
                    Outcome.FAILED
                }
            }
        )
    }

    companion object {
        fun buildIngest(tx: TransactionEntity, deviceId: String, storeRawSms: Boolean, deliveries: List<DeviceDeliveryDto>) = IngestTransaction(
            clientId = tx.clientId!!,
            deviceId = deviceId,
            provider = tx.providerKey,
            direction = tx.direction,
            type = tx.type.take(20),
            amount = tx.amount,
            currency = tx.currency,
            counterparty = tx.counterparty?.take(160),
            counterpartyAccount = tx.counterpartyAccount?.take(60),
            reference = tx.reference?.take(80),
            receiptUrl = tx.receiptUrl?.take(400),
            reason = tx.reason?.take(300),
            balance = tx.balance,
            fee = tx.fee,
            accountSuffix = tx.accountSuffix?.take(20),
            occurredAt = Times.toIso(tx.occurredAtMillis),
            receivedAt = Times.toIso(tx.receivedAtMillis),
            sender = (tx.sender ?: tx.providerKey).take(40),
            simSlot = tx.simSlot?.takeIf { it in 0..8 },
            rawBody = if (storeRawSms) tx.rawBody?.take(2000) else null,
            parse = ParseInfo(
                source = tx.matchedBy ?: "PATTERN",
                ruleVersion = tx.ruleVersion ?: 0,
                patternId = tx.patternId?.take(80),
                confidence = if (tx.matchedBy == "FALLBACK") 0.6 else 0.95
            ),
            deviceFlags = tx.flagSet.filter { it in DEVICE_FLAGS }.sorted(),
            deviceDeliveries = deliveries
        )

        /** Flags a device may assert (server schema); others are computed server-side. */
        private val DEVICE_FLAGS = setOf("SPOOF_SUSPECT", "UNKNOWN_FORMAT", "LATE_CAPTURE")
    }
}
