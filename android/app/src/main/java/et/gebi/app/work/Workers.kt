package et.gebi.app.work

import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import android.util.Log
import androidx.hilt.work.HiltWorker
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import et.gebi.app.BuildConfig
import et.gebi.app.R
import et.gebi.app.capture.CaptureProcessor
import et.gebi.app.capture.GatewaySmsHandler
import et.gebi.app.capture.InboxReconciler
import et.gebi.app.capture.OfflineFallback
import et.gebi.app.capture.TransactionUploader
import et.gebi.app.data.db.TransactionDao
import et.gebi.app.data.prefs.SecureStore
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.repo.DeviceRepository
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.data.repo.TransactionRepository
import et.gebi.app.notifications.Notifier
import et.gebi.app.parser.RulesRepository
import et.gebi.app.update.UpdateRepository
import dagger.assisted.Assisted
import dagger.assisted.AssistedInject

/** Base for expedited workers: supplies the ForegroundInfo needed when they run as foreground work (< Android 12). */
abstract class ExpeditedWorker(context: Context, params: WorkerParameters, private val notifier: Notifier) :
    CoroutineWorker(context, params) {
    override suspend fun getForegroundInfo(): ForegroundInfo {
        val n = notifier.workerNotification(applicationContext.getString(R.string.worker_processing))
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ForegroundInfo(Notifier.ID_WORKER, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            ForegroundInfo(Notifier.ID_WORKER, n)
        }
    }
}

@HiltWorker
class CaptureWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    notifier: Notifier,
    private val processor: CaptureProcessor
) : ExpeditedWorker(context, params, notifier) {
    override suspend fun doWork(): Result {
        val id = inputData.getLong(WorkScheduler.KEY_OUTBOX_ID, -1)
        if (id <= 0) return Result.failure()
        return try {
            val outcome = processor.process(id)
            Log.d(TAG, "capture $id → $outcome")
            Result.success()
        } catch (e: Exception) {
            if (runAttemptCount < 3) Result.retry() else Result.failure()
        }
    }

    companion object { private const val TAG = "CaptureWorker" }
}

@HiltWorker
class UploadWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    notifier: Notifier,
    private val uploader: TransactionUploader
) : ExpeditedWorker(context, params, notifier) {
    override suspend fun doWork(): Result {
        val clientId = inputData.getString(WorkScheduler.KEY_CLIENT_ID) ?: return Result.failure()
        return when (uploader.upload(clientId)) {
            TransactionUploader.Outcome.DONE -> Result.success()
            TransactionUploader.Outcome.FAILED -> Result.failure()
            // Keep retrying with exponential backoff (capped by WorkManager at 5 h); the heartbeat sweep re-kicks too.
            TransactionUploader.Outcome.RETRY -> if (runAttemptCount < 30) Result.retry() else Result.failure()
        }
    }
}

@HiltWorker
class FallbackWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    private val fallback: OfflineFallback
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val clientId = inputData.getString(WorkScheduler.KEY_CLIENT_ID) ?: return Result.failure()
        Log.d("FallbackWorker", "fallback $clientId → ${fallback.run(clientId)}")
        return Result.success()
    }
}

@HiltWorker
class GatewaySmsWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    notifier: Notifier,
    private val handler: GatewaySmsHandler
) : ExpeditedWorker(context, params, notifier) {
    override suspend fun doWork(): Result {
        val jobId = inputData.getString(WorkScheduler.KEY_JOB_ID) ?: return Result.failure()
        return if (handler.execute(jobId)) Result.success() else if (runAttemptCount < 10) Result.retry() else Result.failure()
    }
}

@HiltWorker
class AckWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    private val transactions: TransactionRepository
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = if (transactions.flushPendingAcks()) Result.success() else Result.retry()
}

@HiltWorker
class FeedSyncWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    private val transactions: TransactionRepository,
    private val secure: SecureStore
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        if (!secure.hasSession) return Result.success()
        return if (transactions.syncFeed(maxPages = 2).isSuccess) Result.success() else if (runAttemptCount < 5) Result.retry() else Result.failure()
    }
}

@HiltWorker
class RulesSyncWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    private val rules: RulesRepository
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val r = rules.sync()
        val e = r.exceptionOrNull() as? et.gebi.app.data.remote.ApiException
        return if (r.isSuccess || e == null || !e.isRetryable) Result.success() else Result.retry()
    }
}

@HiltWorker
class ReconcileWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    private val reconciler: InboxReconciler
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val s = runCatching { reconciler.reconcile() }.getOrElse { return Result.retry() }
        Log.d("ReconcileWorker", "scanned=${s.scanned} enqueued=${s.enqueued}")
        return Result.success()
    }
}

/**
 * Every 15 min: heartbeat with DeviceHealth, rules version check, capture-config refresh, upload sweep,
 * pending-ack flush and app-update notice.
 */
@HiltWorker
class HeartbeatWorker @AssistedInject constructor(
    @Assisted context: Context,
    @Assisted params: WorkerParameters,
    private val secure: SecureStore,
    private val settings: SettingsStore,
    private val devices: DeviceRepository,
    private val shops: ShopRepository,
    private val rules: RulesRepository,
    private val transactions: TransactionRepository,
    private val txDao: TransactionDao,
    private val updates: UpdateRepository,
    private val notifier: Notifier,
    private val scheduler: WorkScheduler
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        if (!secure.hasSession) return Result.success()
        val hb = devices.heartbeat().getOrElse {
            return if ((it as? et.gebi.app.data.remote.ApiException)?.isRetryable != false) Result.retry() else Result.success()
        }
        val prefs = settings.snapshot()

        if ((hb.ruleBundleVersion ?: 0) > rules.engine().patternVersion) rules.sync()
        if (prefs.captureShopId != null) shops.refreshCaptureConfig()
        txDao.pendingUploadClientIds().forEach { scheduler.upload(it) }
        transactions.flushPendingAcks()

        val latest = hb.latestAppVersionCode ?: 0
        if (latest > BuildConfig.VERSION_CODE && latest > prefs.lastNotifiedUpdateCode) {
            updates.latest().getOrNull()?.takeIf { updates.isNewer(it) }?.let {
                notifier.showUpdateAvailable(it.versionName)
                settings.setLastNotifiedUpdate(it.versionCode)
            }
        }
        return Result.success()
    }
}
