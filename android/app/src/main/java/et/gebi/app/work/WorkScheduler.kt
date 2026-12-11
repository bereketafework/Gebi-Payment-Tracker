package et.gebi.app.work

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf
import dagger.hilt.android.qualifiers.ApplicationContext
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/** Single place that names and enqueues all background work (unique names make every enqueue idempotent). */
@Singleton
class WorkScheduler @Inject constructor(@ApplicationContext private val context: Context) {

    private val wm: WorkManager get() = WorkManager.getInstance(context)
    private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    /** Parse a freshly captured SMS. Expedited: runs immediately even under Doze/app-standby. */
    fun capture(outboxId: Long, clientId: String) {
        val req = OneTimeWorkRequestBuilder<CaptureWorker>()
            .setInputData(workDataOf(KEY_OUTBOX_ID to outboxId, KEY_CLIENT_ID to clientId))
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .setBackoffCriteria(BackoffPolicy.LINEAR, 10, TimeUnit.SECONDS)
            .addTag(TAG_CAPTURE)
            .build()
        wm.enqueueUniqueWork("capture-$outboxId", ExistingWorkPolicy.KEEP, req)
    }

    /** Upload a captured transaction; retried with exponential backoff while offline. */
    fun upload(clientId: String) {
        val req = OneTimeWorkRequestBuilder<UploadWorker>()
            .setInputData(workDataOf(KEY_CLIENT_ID to clientId))
            .setConstraints(online)
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
            .addTag(TAG_UPLOAD)
            .build()
        wm.enqueueUniqueWork("upload-$clientId", ExistingWorkPolicy.KEEP, req)
    }

    /** Offline-SMS fallback check after the configured window. No network constraint on purpose. */
    fun fallbackCheck(clientId: String, delaySeconds: Long) {
        val req = OneTimeWorkRequestBuilder<FallbackWorker>()
            .setInputData(workDataOf(KEY_CLIENT_ID to clientId))
            .setInitialDelay(delaySeconds.coerceAtLeast(5), TimeUnit.SECONDS)
            .addTag(TAG_FALLBACK)
            .build()
        wm.enqueueUniqueWork("fallback-$clientId", ExistingWorkPolicy.KEEP, req)
    }

    fun gatewaySms(jobId: String) {
        val req = OneTimeWorkRequestBuilder<GatewaySmsWorker>()
            .setInputData(workDataOf(KEY_JOB_ID to jobId))
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
            .build()
        wm.enqueueUniqueWork("gateway-$jobId", ExistingWorkPolicy.KEEP, req)
    }

    fun flushAcks() {
        wm.enqueueUniqueWork("acks", ExistingWorkPolicy.KEEP, oneTimeOnline<AckWorker>(10))
    }

    fun feedSync() {
        wm.enqueueUniqueWork("feed-sync", ExistingWorkPolicy.REPLACE, oneTimeOnline<FeedSyncWorker>(15))
    }

    fun rulesSyncNow() {
        wm.enqueueUniqueWork("rules-sync-now", ExistingWorkPolicy.REPLACE, oneTimeOnline<RulesSyncWorker>(30))
    }

    fun reconcileNow() {
        wm.enqueueUniqueWork("reconcile-now", ExistingWorkPolicy.REPLACE, OneTimeWorkRequestBuilder<ReconcileWorker>().build())
    }

    fun heartbeatNow() {
        wm.enqueueUniqueWork("heartbeat-now", ExistingWorkPolicy.REPLACE, oneTimeOnline<HeartbeatWorker>(30))
    }

    /** Periodic jobs: heartbeat/config/upload sweep (15 min), inbox reconciliation (15 min), rules (12 h). */
    fun schedulePeriodic(captureEnabled: Boolean) {
        wm.enqueueUniquePeriodicWork(
            "heartbeat",
            ExistingPeriodicWorkPolicy.UPDATE,
            PeriodicWorkRequestBuilder<HeartbeatWorker>(15, TimeUnit.MINUTES).setConstraints(online)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES).build()
        )
        wm.enqueueUniquePeriodicWork(
            "rules-sync",
            ExistingPeriodicWorkPolicy.UPDATE,
            PeriodicWorkRequestBuilder<RulesSyncWorker>(12, TimeUnit.HOURS).setConstraints(online).build()
        )
        if (captureEnabled) {
            wm.enqueueUniquePeriodicWork(
                "reconcile",
                ExistingPeriodicWorkPolicy.UPDATE,
                PeriodicWorkRequestBuilder<ReconcileWorker>(15, TimeUnit.MINUTES).build()
            )
        } else {
            wm.cancelUniqueWork("reconcile")
        }
    }

    fun cancelAll() = wm.cancelAllWork()

    private inline fun <reified W : androidx.work.ListenableWorker> oneTimeOnline(backoffSeconds: Long): OneTimeWorkRequest =
        OneTimeWorkRequestBuilder<W>()
            .setConstraints(online)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, backoffSeconds, TimeUnit.SECONDS)
            .build()

    companion object {
        const val KEY_OUTBOX_ID = "outbox_id"
        const val KEY_CLIENT_ID = "client_id"
        const val KEY_JOB_ID = "job_id"
        const val TAG_CAPTURE = "capture"
        const val TAG_UPLOAD = "upload"
        const val TAG_FALLBACK = "fallback"
    }
}
