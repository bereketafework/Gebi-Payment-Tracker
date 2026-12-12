package et.gebi.app.capture

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.telephony.SubscriptionManager
import androidx.core.content.ContextCompat
import et.gebi.app.data.remote.DeviceHealth
import dagger.hilt.android.qualifiers.ApplicationContext
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

data class SimInfo(val subscriptionId: Int, val slotIndex: Int, val label: String)

/** Reads permission / battery / SIM state of this phone (used by onboarding, heartbeat and settings). */
@Singleton
class DeviceEnvironment @Inject constructor(@ApplicationContext private val context: Context) {

    private fun granted(p: String) = ContextCompat.checkSelfPermission(context, p) == PackageManager.PERMISSION_GRANTED

    val hasTelephony: Boolean get() = context.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY)
    val hasReceiveSms: Boolean get() = granted(Manifest.permission.RECEIVE_SMS)
    val hasReadSms: Boolean get() = granted(Manifest.permission.READ_SMS)
    val hasSmsCapturePermissions: Boolean get() = hasReceiveSms && hasReadSms
    val hasSendSms: Boolean get() = granted(Manifest.permission.SEND_SMS)
    val hasPhoneState: Boolean get() = granted(Manifest.permission.READ_PHONE_STATE)
    val hasNotificationPermission: Boolean
        get() = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || granted(Manifest.permission.POST_NOTIFICATIONS)

    val isIgnoringBatteryOptimizations: Boolean
        get() = context.getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(context.packageName) == true

    val canInstallPackages: Boolean
        get() = context.packageManager.canRequestPackageInstalls()

    val oem: String get() = Build.MANUFACTURER.orEmpty().uppercase()
    val deviceName: String get() = "${Build.MANUFACTURER.orEmpty().replaceFirstChar { it.uppercase() }} ${Build.MODEL.orEmpty()}".trim()

    /** True when installed outside Google Play → Android 13+/15+ "restricted settings" may apply. */
    val isSideloaded: Boolean
        get() = runCatching {
            val installer = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                context.packageManager.getInstallSourceInfo(context.packageName).installingPackageName
            } else {
                @Suppress("DEPRECATION") context.packageManager.getInstallerPackageName(context.packageName)
            }
            installer != "com.android.vending"
        }.getOrDefault(true)

    @SuppressLint("MissingPermission")
    fun activeSims(): List<SimInfo> {
        if (!hasPhoneState) return emptyList()
        return runCatching {
            val sm = context.getSystemService(SubscriptionManager::class.java) ?: return emptyList()
            sm.activeSubscriptionInfoList.orEmpty().map {
                SimInfo(
                    subscriptionId = it.subscriptionId,
                    slotIndex = it.simSlotIndex,
                    label = listOfNotNull(it.displayName?.toString(), it.carrierName?.toString())
                        .distinct().joinToString(" · ").ifBlank { "SIM ${it.simSlotIndex + 1}" }
                )
            }
        }.getOrDefault(emptyList())
    }

    fun health(pendingOutbox: Int, lastSmsAtMillis: Long, appVersion: String, uploadProviders: List<String>?): DeviceHealth = DeviceHealth(
        smsPermission = hasSmsCapturePermissions,
        notificationPermission = hasNotificationPermission,
        batteryOptimizationIgnored = isIgnoringBatteryOptimizations,
        notificationListener = false,
        lastSmsAt = lastSmsAtMillis.takeIf { it > 0 }?.let { Instant.ofEpochMilli(it).toString() },
        pendingOutbox = pendingOutbox,
        simCount = activeSims().size.takeIf { it > 0 } ?: if (hasTelephony) 1 else 0,
        oem = oem.take(40).ifBlank { null },
        appVersion = appVersion,
        appVersionCode = et.gebi.app.BuildConfig.VERSION_CODE,
        uploadProviders = uploadProviders
    )

    // ---- intents used by onboarding/settings ------------------------------------------------------------
    fun appDetailsIntent(): Intent =
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    fun batteryOptimizationSettingsIntent(): Intent =
        Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    fun notificationSettingsIntent(): Intent =
        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    fun unknownSourcesIntent(): Intent =
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    /** Returns the first OEM auto-start / power-manager screen that resolves on this phone, if any. */
    fun oemAutostartIntent(): Intent? = OemGuides.autostartComponents(oem)
        .map { (pkg, cls) -> Intent().setClassName(pkg, cls).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
        .firstOrNull { intent ->
            runCatching { context.packageManager.resolveActivity(intent, 0) != null }.getOrDefault(false)
        }
}
