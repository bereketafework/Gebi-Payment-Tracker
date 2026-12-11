package et.gebi.app.capture

import et.gebi.app.data.db.GatewayJobDao
import et.gebi.app.data.db.GatewaySmsJobEntity
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.SmsSendCommand
import et.gebi.app.data.repo.DeviceRepository
import et.gebi.app.work.WorkScheduler
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Device-as-SMS-gateway: the server asks the shop's capture phone to SMS a member (`device.sms.send`,
 * via Socket.IO and/or FCM). The same job can arrive on both channels; `jobId` de-duplicates.
 */
@Singleton
class GatewaySmsHandler @Inject constructor(
    private val jobs: GatewayJobDao,
    private val settings: SettingsStore,
    private val sender: SmsSender,
    private val devices: DeviceRepository,
    private val scheduler: WorkScheduler
) {
    /** Records the command and hands it to an expedited worker. Safe to call from a socket thread or FCM. */
    suspend fun accept(cmd: SmsSendCommand) {
        if (cmd.jobId.isBlank() || cmd.to.isBlank() || cmd.body.isBlank()) return
        val inserted = jobs.insertIgnore(GatewaySmsJobEntity(jobId = cmd.jobId, to = cmd.to, body = cmd.body, deliveryId = cmd.deliveryId))
        if (inserted <= 0) {
            // Duplicate delivery of the same job: if we already finished it, make sure the server heard.
            val existing = jobs.get(cmd.jobId)
            if (existing != null && existing.status != GatewaySmsJobEntity.STATUS_PENDING && !existing.reported) scheduler.gatewaySms(cmd.jobId)
            return
        }
        scheduler.gatewaySms(cmd.jobId)
    }

    /** Executes (once) and reports a job. Returns false if reporting must be retried. */
    suspend fun execute(jobId: String): Boolean {
        var job = jobs.get(jobId) ?: return true
        if (job.status == GatewaySmsJobEntity.STATUS_PENDING) {
            val prefs = settings.snapshot()
            val outcome = when {
                !prefs.actAsSmsGateway -> SmsSender.Outcome(false, "SMS gateway disabled on this phone")
                !sender.canSend() -> SmsSender.Outcome(false, "SEND_SMS permission not granted")
                else -> sender.send(job.to, job.body, prefs.sendSubId.takeIf { it >= 0 })
            }
            val status = if (outcome.sent) GatewaySmsJobEntity.STATUS_SENT else GatewaySmsJobEntity.STATUS_FAILED
            jobs.setStatus(jobId, status, outcome.error)
            job = job.copy(status = status, error = outcome.error)
        }
        if (job.reported) return true
        val ok = devices.reportSmsJob(jobId, job.status, job.error?.take(500)).isSuccess
        if (ok) jobs.markReported(jobId)
        return ok
    }
}
