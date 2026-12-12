package et.gebi.app.capture

import android.util.Log
import et.gebi.app.data.db.OutboxDao
import et.gebi.app.data.db.OutboxSmsEntity
import et.gebi.app.data.db.TransactionDao
import et.gebi.app.data.db.TransactionEntity
import et.gebi.app.data.prefs.SecureStore
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.ApiClient
import et.gebi.app.data.remote.UnknownFormatReport
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.notifications.Notifier
import et.gebi.app.parser.RuleEngine
import et.gebi.app.parser.RulesRepository
import et.gebi.app.parser.model.ParsedTransaction
import et.gebi.app.parser.model.TxFlags
import et.gebi.app.work.WorkScheduler
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Step 2 of the capture pipeline (runs in an expedited worker): outbox row → parse → local transaction →
 * owner notification → schedule upload + offline-fallback check. Idempotent: a row is processed once.
 */
@Singleton
class CaptureProcessor @Inject constructor(
    private val outboxDao: OutboxDao,
    private val txDao: TransactionDao,
    private val rules: RulesRepository,
    private val settings: SettingsStore,
    private val secure: SecureStore,
    private val shops: ShopRepository,
    private val notifier: Notifier,
    private val scheduler: WorkScheduler,
    private val api: ApiClient
) {
    sealed interface Outcome {
        data class Captured(val localId: Long, val clientId: String) : Outcome
        data class Ignored(val reason: String) : Outcome
    }

    suspend fun process(outboxId: Long): Outcome {
        val row = outboxDao.getById(outboxId) ?: return Outcome.Ignored("missing row")
        if (row.state != OutboxSmsEntity.STATE_RECEIVED) return Outcome.Ignored("already ${row.state}")
        return try {
            processRow(row)
        } catch (e: Exception) {
            Log.e(TAG, "Processing outbox $outboxId failed", e)
            outboxDao.setState(row.id, OutboxSmsEntity.STATE_FAILED, e.message)
            throw e
        }
    }

    private suspend fun processRow(row: OutboxSmsEntity): Outcome {
        val prefs = settings.snapshot()
        val engine = rules.engine()
        val senderProvider = engine.matchProvider(row.sender, row.body)?.key ?: RuleEngine.CUSTOM_KEY
        // "Last bank SMS" goes to the server in the heartbeat: only for banks this phone sends.
        if (UploadPolicy.allows(senderProvider, prefs)) settings.setLastSmsAt(maxOf(prefs.lastSmsAtMillis, row.receivedAtMillis))

        if (prefs.captureSubIds.isNotEmpty() && row.subscriptionId != null && row.subscriptionId !in prefs.captureSubIds) {
            return ignore(row, "SIM not selected for capture")
        }

        val parsed = engine.parse(row.sender, row.body, prefs.allowUnknownSenderFallback)
        if (parsed == null) {
            maybeReportUnknown(row, senderProvider, prefs.shareUnknownFormats && UploadPolicy.allows(senderProvider, prefs))
            return ignore(row, "not a transaction")
        }

        // Duplicate SMS (e.g. delivered to both SIMs or re-imported) for an already captured reference.
        val captureShop = prefs.captureShopId
        if (parsed.reference != null && captureShop != null &&
            txDao.countReference(captureShop, parsed.providerKey, parsed.direction.name, parsed.reference) > 0
        ) {
            return ignore(row, "duplicate reference ${parsed.reference}")
        }

        val config = shops.cachedCaptureConfig()?.takeIf { it.shopId == captureShop }
        val lateMinutes = config?.settings?.capture?.lateCaptureMinutes ?: 10
        val flags = parsed.flags.toMutableSet()
        if (row.capturedAtMillis - row.receivedAtMillis > lateMinutes * 60_000L) flags += TxFlags.LATE_CAPTURE

        // A bank the user did not select is still saved and shown here, but stays on this phone only.
        val uploadable = captureShop != null && secure.hasSession && prefs.captureEnabled &&
            UploadPolicy.allows(parsed.providerKey, prefs)
        val entity = toEntity(row, parsed, flags, captureShop, config?.shopName, engine.patternVersion, uploadable)
        val localId = txDao.insertIgnore(entity)
        if (localId <= 0) return ignore(row, "duplicate clientId")
        outboxDao.setState(row.id, OutboxSmsEntity.STATE_PARSED)

        val saved = entity.copy(id = localId)
        if (prefs.notificationsEnabled &&
            (TxFlags.SPOOF_SUSPECT in flags ||
                (saved.direction == "CREDIT" && prefs.notifyCredit) || (saved.direction == "DEBIT" && prefs.notifyDebit))
        ) {
            notifier.showCaptured(saved, prefs.showBalanceInOwnNotification, prefs.ethiopianCalendar)
        }

        if (uploadable) {
            scheduler.upload(row.clientId)
            scheduler.fallbackCheck(row.clientId, prefs.fallbackWindowSeconds.toLong())
        }
        return Outcome.Captured(localId, row.clientId)
    }

    private suspend fun ignore(row: OutboxSmsEntity, reason: String): Outcome {
        outboxDao.setState(row.id, OutboxSmsEntity.STATE_IGNORED, reason)
        return Outcome.Ignored(reason)
    }

    private fun toEntity(
        row: OutboxSmsEntity,
        p: ParsedTransaction,
        flags: Set<String>,
        shopId: String?,
        shopName: String?,
        ruleVersion: Int,
        uploadable: Boolean
    ) = TransactionEntity(
        clientId = row.clientId,
        origin = TransactionEntity.ORIGIN_CAPTURED,
        shopId = shopId,
        shopName = shopName,
        providerKey = p.providerKey,
        providerName = p.providerName,
        providerShortName = p.providerShortName,
        direction = p.direction.name,
        type = p.type,
        amount = p.amountString,
        currency = p.currency,
        counterparty = p.counterparty,
        counterpartyAccount = p.counterpartyAccount,
        accountSuffix = p.accountSuffix,
        reference = p.reference,
        receiptUrl = p.receiptUrl,
        reason = p.reason,
        balance = p.balanceString,
        fee = p.feeString,
        occurredAtMillis = row.receivedAtMillis,
        receivedAtMillis = row.capturedAtMillis,
        sender = row.sender,
        rawBody = row.body,
        simSlot = row.simSlot,
        matchedBy = p.matchedBy.name,
        patternId = p.patternId,
        ruleVersion = ruleVersion,
        flags = flags.sorted().joinToString(","),
        uploadState = if (uploadable) TransactionEntity.UPLOAD_PENDING else TransactionEntity.UPLOAD_NOT_REQUIRED,
        seen = false
    )

    /**
     * Consent-only, anonymized report of a bank-looking SMS that no rule could parse. Best effort.
     * [consent] is false for banks the user keeps on this phone. [providerKey] is CUSTOM_KEY for unknown senders.
     */
    private suspend fun maybeReportUnknown(row: OutboxSmsEntity, providerKey: String, consent: Boolean) {
        if (!consent) return
        val providerGuess = providerKey.takeIf { it != RuleEngine.CUSTOM_KEY }
        if (providerGuess == null && !SmsSkeleton.looksFinancial(row.body)) return
        val skeleton = SmsSkeleton.of(row.body)
        api.callUnit {
            reportUnknown(
                UnknownFormatReport(
                    sender = row.sender.take(40),
                    skeleton = skeleton,
                    skeletonHash = DedupeKeys.sha256(skeleton),
                    providerGuess = providerGuess
                )
            )
        }
    }

    companion object {
        private const val TAG = "CaptureProcessor"
    }
}
