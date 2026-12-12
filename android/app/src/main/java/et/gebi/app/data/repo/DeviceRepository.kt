package et.gebi.app.data.repo

import et.gebi.app.BuildConfig
import et.gebi.app.capture.DeviceEnvironment
import et.gebi.app.capture.UploadPolicy
import et.gebi.app.data.db.TransactionDao
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.ApiClient
import et.gebi.app.data.remote.Device
import et.gebi.app.data.remote.DeviceCapabilities
import et.gebi.app.data.remote.HeartbeatResponse
import et.gebi.app.data.remote.RegisterDeviceRequest
import et.gebi.app.data.remote.SmsJobResult
import et.gebi.app.push.PushManager
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import javax.inject.Inject
import javax.inject.Singleton

/** Device registration, push token, capture-shop link, heartbeat and SMS-gateway job results (contract §4.2). */
@Singleton
class DeviceRepository @Inject constructor(
    private val api: ApiClient,
    private val settings: SettingsStore,
    private val env: DeviceEnvironment,
    private val push: PushManager,
    private val txDao: TransactionDao
) {
    private suspend fun capabilities(): DeviceCapabilities {
        val p = settings.snapshot()
        return DeviceCapabilities(
            smsCapture = p.captureEnabled && env.hasTelephony && env.hasSmsCapturePermissions,
            smsSend = env.hasTelephony && env.hasSendSms && p.actAsSmsGateway
        )
    }

    /** Upserts this installation on the server (idempotent by installationId) and stores the device id. */
    suspend fun register(): Result<Device> {
        val token = push.tokenOrNull()
        val req = RegisterDeviceRequest(
            installationId = settings.installationId(),
            platform = "ANDROID",
            name = env.deviceName,
            model = android.os.Build.MODEL,
            osVersion = android.os.Build.VERSION.RELEASE,
            appVersion = BuildConfig.VERSION_NAME,
            appVersionCode = BuildConfig.VERSION_CODE,
            pushProvider = if (token != null) "FCM" else "NONE",
            pushToken = token,
            capabilities = capabilities()
        )
        return api.call { registerDevice(req) }.onSuccess { settings.setDeviceId(it.id) }
    }

    suspend fun deviceId(): String? = settings.snapshot().deviceId ?: register().getOrNull()?.id

    suspend fun updatePushToken(token: String?): Result<Device> {
        val id = settings.snapshot().deviceId ?: return register()
        val body = buildJsonObject {
            put("pushProvider", if (token != null) "FCM" else "NONE")
            if (token != null) put("pushToken", token) else put("pushToken", JsonNull)
        }
        return api.call { updateDevice(id, body) }
    }

    suspend fun syncCapabilities(): Result<Device> {
        val id = settings.snapshot().deviceId ?: return register()
        val caps = capabilities()
        val body = buildJsonObject {
            putJsonObject("capabilities") {
                put("smsCapture", caps.smsCapture)
                put("smsSend", caps.smsSend)
            }
        }
        return api.call { updateDevice(id, body) }
    }

    /** Links this phone as the capture device for [shopId] (null = unlink). */
    suspend fun setCaptureShop(shopId: String?): Result<Device> {
        val id = deviceId() ?: return Result.failure(IllegalStateException("Device not registered"))
        val body = buildJsonObject {
            if (shopId != null) put("captureShopId", shopId) else put("captureShopId", JsonNull)
            val caps = capabilities()
            putJsonObject("capabilities") {
                put("smsCapture", shopId != null && env.hasTelephony && env.hasSmsCapturePermissions)
                put("smsSend", caps.smsSend)
            }
        }
        return api.call { updateDevice(id, body) }.onSuccess {
            settings.setCaptureShopId(shopId)
            settings.setCaptureEnabled(shopId != null)
        }
    }

    suspend fun heartbeat(): Result<HeartbeatResponse> {
        val id = deviceId() ?: return Result.failure(IllegalStateException("Device not registered"))
        val p = settings.snapshot()
        val health = env.health(txDao.countPendingUploads(), p.lastSmsAtMillis, BuildConfig.VERSION_NAME, UploadPolicy.reported(p))
        return api.call { heartbeat(id, health) }.onSuccess { settings.setLastHeartbeat(System.currentTimeMillis()) }
    }

    suspend fun myDevices(): Result<List<Device>> = api.call { myDevices() }

    suspend fun delete(id: String): Result<Unit> = api.callUnit { deleteDevice(id) }.onSuccess {
        if (settings.snapshot().deviceId == id) settings.setDeviceId(null)
    }

    suspend fun reportSmsJob(jobId: String, status: String, error: String?): Result<Unit> {
        val id = deviceId() ?: return Result.failure(IllegalStateException("Device not registered"))
        return api.callUnit { smsJobResult(id, jobId, SmsJobResult(status, error)) }
    }
}
