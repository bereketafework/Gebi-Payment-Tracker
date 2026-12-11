package et.gebi.app.ui.devices

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import et.gebi.app.R
import et.gebi.app.capture.DeviceEnvironment
import et.gebi.app.core.Times
import et.gebi.app.data.db.TransactionDao
import et.gebi.app.data.prefs.AppPrefs
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.Device
import et.gebi.app.data.repo.DeviceRepository
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.domain.ShopDomain
import et.gebi.app.ui.components.ErrorBanner
import et.gebi.app.ui.components.InfoRow
import et.gebi.app.ui.components.ScreenScaffold
import et.gebi.app.ui.components.SectionCard
import et.gebi.app.ui.theme.GebiTheme
import et.gebi.app.work.WorkScheduler
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class DevicesViewModel @Inject constructor(
    private val devices: DeviceRepository,
    private val shops: ShopRepository,
    private val txDao: TransactionDao,
    private val scheduler: WorkScheduler,
    settings: SettingsStore,
    val env: DeviceEnvironment
) : ViewModel() {
    val prefs: StateFlow<AppPrefs?> = settings.prefs.stateIn(viewModelScope, SharingStarted.Eagerly, null)
    val pending: StateFlow<Int> = txDao.observePendingUploads().stateIn(viewModelScope, SharingStarted.Eagerly, 0)
    val failed: StateFlow<Int> = txDao.observeFailedUploads().stateIn(viewModelScope, SharingStarted.Eagerly, 0)
    val mine = MutableStateFlow<List<Device>>(emptyList())
    val shopDevices = MutableStateFlow<Map<String, List<Device>>>(emptyMap())
    val error = MutableStateFlow<String?>(null)

    init { refresh() }

    fun refresh() = viewModelScope.launch {
        devices.heartbeat()
        devices.myDevices().onSuccess { mine.value = it }.onFailure { error.value = it.message }
        val managed = shops.shops.value.filter { ShopDomain.isManagerRole(it.myRole) }
        shopDevices.value = managed.associate { s -> s.name to shops.shopDevices(s.id).getOrDefault(emptyList()) }
    }

    fun retryFailed() = viewModelScope.launch {
        txDao.resetFailedUploads()
        txDao.pendingUploadClientIds().forEach { scheduler.upload(it) }
    }

    fun reconcileNow() = scheduler.reconcileNow()

    fun remove(d: Device) = viewModelScope.launch {
        devices.delete(d.id).onFailure { error.value = it.message }
        refresh()
    }
}

@Composable
fun DevicesScreen(onBack: () -> Unit, vm: DevicesViewModel = hiltViewModel()) {
    val prefs by vm.prefs.collectAsStateWithLifecycle()
    val pending by vm.pending.collectAsStateWithLifecycle()
    val failed by vm.failed.collectAsStateWithLifecycle()
    val mine by vm.mine.collectAsStateWithLifecycle()
    val shopDevices by vm.shopDevices.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val env = vm.env
    val eth = prefs?.ethiopianCalendar == true

    ScreenScaffold(title = stringResource(R.string.devices_title), onBack = onBack) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            error?.let { ErrorBanner(it) { vm.refresh() } }
            SectionCard(title = stringResource(R.string.dev_this) + " · " + env.deviceName) {
                HealthRow(stringResource(R.string.dev_sms_perm), env.hasSmsCapturePermissions)
                HealthRow(stringResource(R.string.dev_notif_perm), env.hasNotificationPermission)
                HealthRow(stringResource(R.string.dev_battery), env.isIgnoringBatteryOptimizations)
                InfoRow(stringResource(R.string.dev_pending), pending.toString())
                InfoRow(stringResource(R.string.dev_failed), failed.toString(), valueColor = if (failed > 0) GebiTheme.colors.danger else androidx.compose.ui.graphics.Color.Unspecified)
                InfoRow(stringResource(R.string.dev_last_sms), prefs?.lastSmsAtMillis?.takeIf { it > 0 }?.let { Times.formatMillis(it, eth) })
                InfoRow(stringResource(R.string.dev_sims), env.activeSims().joinToString { "SIM ${it.slotIndex + 1} ${it.label}" }.ifEmpty { "—" })
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (failed > 0) OutlinedButton(onClick = { vm.retryFailed() }) { Text(stringResource(R.string.dev_retry_uploads)) }
                    if (prefs?.captureEnabled == true) OutlinedButton(onClick = { vm.reconcileNow() }) { Text(stringResource(R.string.dev_reconcile_now)) }
                }
            }
            Text(stringResource(R.string.dev_my_devices), style = MaterialTheme.typography.titleMedium)
            if (mine.isEmpty()) Text(stringResource(R.string.dev_none))
            mine.forEach { d -> DeviceCard(d, eth, isThis = d.id == prefs?.deviceId, onRemove = { vm.remove(d) }) }
            shopDevices.forEach { (shopName, list) ->
                Text(stringResource(R.string.dev_shop_devices) + " · " + shopName, style = MaterialTheme.typography.titleMedium)
                if (list.isEmpty()) Text(stringResource(R.string.dev_none))
                list.forEach { d -> DeviceCard(d, eth, isThis = d.id == prefs?.deviceId, onRemove = null) }
            }
        }
    }
}

@Composable
private fun HealthRow(label: String, ok: Boolean) {
    val c = GebiTheme.colors
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(if (ok) Icons.Filled.CheckCircle else Icons.Filled.Warning, null, tint = if (ok) c.success else c.danger)
        Spacer(Modifier.width(8.dp))
        Text(label)
    }
}

@Composable
private fun DeviceCard(d: Device, eth: Boolean, isThis: Boolean, onRemove: (() -> Unit)?) {
    SectionCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text((d.name ?: d.model ?: d.platform) + if (isThis) " · " + stringResource(R.string.dev_this) else "", style = MaterialTheme.typography.titleSmall)
                Text(
                    listOfNotNull(d.platform, d.osVersion?.let { "OS $it" }, d.appVersion?.let { "v$it" }).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall
                )
                d.lastSeenAt?.let { Text(stringResource(R.string.dev_last_seen, Times.relative(Times.parseIso(it))), style = MaterialTheme.typography.bodySmall) }
            }
            if (onRemove != null && !isThis) IconButton(onClick = onRemove) { Icon(Icons.Filled.Delete, stringResource(R.string.dev_remove)) }
        }
        d.health?.let { h ->
            HealthRow(stringResource(R.string.dev_sms_perm), h.smsPermission)
            HealthRow(stringResource(R.string.dev_notif_perm), h.notificationPermission)
            HealthRow(stringResource(R.string.dev_battery), h.batteryOptimizationIgnored)
            InfoRow(stringResource(R.string.dev_pending), h.pendingOutbox.toString())
            InfoRow(stringResource(R.string.dev_last_sms), h.lastSmsAt?.let { Times.format(Times.parseIso(it), eth) })
        }
        HealthRow(stringResource(R.string.dev_push), d.hasPushToken)
        Spacer(Modifier.fillMaxWidth())
    }
}
