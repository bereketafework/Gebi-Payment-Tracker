package et.gebi.app.ui.settings

import android.content.Context
import androidx.biometric.BiometricManager
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import et.gebi.app.BuildConfig
import et.gebi.app.R
import et.gebi.app.capture.DeviceEnvironment
import et.gebi.app.data.prefs.AppPrefs
import et.gebi.app.data.prefs.SecureStore
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.ApiClient
import et.gebi.app.data.remote.AppRelease
import et.gebi.app.data.remote.Shop
import et.gebi.app.data.remote.User
import et.gebi.app.data.repo.DeviceRepository
import et.gebi.app.data.repo.SessionRepository
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.domain.ShopDomain
import et.gebi.app.parser.RulesRepository
import et.gebi.app.ui.AppViewModel
import et.gebi.app.ui.components.ChoiceField
import et.gebi.app.ui.components.ErrorBanner
import et.gebi.app.ui.components.SectionCard
import et.gebi.app.ui.components.SwitchRow
import et.gebi.app.ui.components.TextInput
import et.gebi.app.update.UpdateRepository
import et.gebi.app.work.WorkScheduler
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.io.File
import javax.inject.Inject

@HiltViewModel
class SettingsViewModel @Inject constructor(
    private val settings: SettingsStore,
    private val secure: SecureStore,
    private val session: SessionRepository,
    private val shops: ShopRepository,
    private val devices: DeviceRepository,
    private val rules: RulesRepository,
    private val updates: UpdateRepository,
    private val api: ApiClient,
    private val scheduler: WorkScheduler,
    val env: DeviceEnvironment
) : ViewModel() {
    val prefs: StateFlow<AppPrefs?> = settings.prefs.stateIn(viewModelScope, SharingStarted.Eagerly, null)
    val user: StateFlow<User?> = session.user.stateIn(viewModelScope, SharingStarted.Eagerly, null)
    val managedShops: StateFlow<List<Shop>> = shops.shops.map { l -> l.filter { ShopDomain.isManagerRole(it.myRole) } }
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())
    val rulesVersion: StateFlow<Int> = rules.engineFlow.map { it?.patternVersion ?: 0 }.stateIn(viewModelScope, SharingStarted.Eagerly, 0)
    val rulesError: StateFlow<String?> = rules.lastSyncError
    val message = MutableStateFlow<String?>(null)
    val release = MutableStateFlow<AppRelease?>(null)
    val checkedUpdate = MutableStateFlow(false)
    val progress = MutableStateFlow<Float?>(null)
    val downloaded = MutableStateFlow<File?>(null)

    fun set(block: suspend SettingsStore.() -> Unit) = viewModelScope.launch { settings.block() }

    fun saveServer(url: String) = viewModelScope.launch {
        settings.setServerUrl(et.gebi.app.data.remote.ServerUrls.normalize(url))
    }

    fun testServer() = viewModelScope.launch {
        message.value = api.callUnit { healthLive() }.fold({ "✓" }, { it.message })
    }

    fun setCaptureEnabled(on: Boolean) = viewModelScope.launch {
        if (!on) devices.setCaptureShop(null).onFailure { message.value = it.message }
        settings.setCaptureEnabled(on && settings.snapshot().captureShopId != null)
        scheduler.schedulePeriodic(settings.snapshot().captureEnabled)
        devices.syncCapabilities()
    }

    fun setCaptureShop(id: String) = viewModelScope.launch {
        devices.setCaptureShop(id).onSuccess { shops.refreshCaptureConfig(); scheduler.schedulePeriodic(true) }
            .onFailure { message.value = it.message }
    }

    fun setGateway(on: Boolean) = viewModelScope.launch { settings.setActAsSmsGateway(on); devices.syncCapabilities() }

    fun setPin(pin: String) { secure.setPin(pin); set { setAppLock(true) } }
    fun clearPin() { secure.clearPin(); set { setAppLock(false); setBiometric(false) } }

    fun syncRules() = viewModelScope.launch {
        message.value = rules.sync().fold({ "Rules v$it" }, { it.message })
    }

    fun resetKey() = viewModelScope.launch { rules.resetPinnedKey(); message.value = "OK" }

    fun checkUpdate() = viewModelScope.launch {
        updates.latest().onSuccess { r -> release.value = r?.takeIf { updates.isNewer(it) }; checkedUpdate.value = true }
            .onFailure { message.value = it.message }
    }

    fun download() = viewModelScope.launch {
        val r = release.value ?: return@launch
        progress.value = 0f
        updates.download(r) { progress.value = it }
            .onSuccess { downloaded.value = it }
            .onFailure { message.value = it.message }
        progress.value = null
    }

    fun install(context: Context) {
        val apk = downloaded.value ?: return
        if (!env.canInstallPackages) { context.startActivity(env.unknownSourcesIntent()); return }
        context.startActivity(updates.installIntent(apk))
    }

    fun logout() = viewModelScope.launch {
        settings.snapshot().deviceId?.let { devices.updatePushToken(null) }
        scheduler.cancelAll()
        session.logout()
    }

    fun dismissMessage() { message.value = null }
}

@Composable
fun SettingsScreen(onOpenDevices: () -> Unit, onOpenBanks: () -> Unit, onRerunOnboarding: () -> Unit, vm: SettingsViewModel = hiltViewModel()) {
    val prefs by vm.prefs.collectAsStateWithLifecycle()
    val user by vm.user.collectAsStateWithLifecycle()
    val shops by vm.managedShops.collectAsStateWithLifecycle()
    val rulesVersion by vm.rulesVersion.collectAsStateWithLifecycle()
    val rulesError by vm.rulesError.collectAsStateWithLifecycle()
    val message by vm.message.collectAsStateWithLifecycle()
    val release by vm.release.collectAsStateWithLifecycle()
    val checked by vm.checkedUpdate.collectAsStateWithLifecycle()
    val progress by vm.progress.collectAsStateWithLifecycle()
    val downloaded by vm.downloaded.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val p = prefs ?: return
    var serverDraft by remember(p.serverUrl) { mutableStateOf(p.serverUrl) }
    var pinDialog by remember { mutableStateOf(false) }
    val sims = remember { vm.env.activeSims() }
    val canBiometric = BiometricManager.from(context).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK) == BiometricManager.BIOMETRIC_SUCCESS

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp).padding(top = 28.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(stringResource(R.string.settings_title), style = MaterialTheme.typography.headlineMedium)
        message?.let { ErrorBanner(it) { vm.dismissMessage() } }

        SectionCard(title = stringResource(R.string.s_account)) {
            Text(user?.fullName ?: "", style = MaterialTheme.typography.titleMedium)
            Text(listOfNotNull(user?.phone, user?.email).joinToString(" · "), color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = onOpenDevices) { Text(stringResource(R.string.s_devices)) }
                OutlinedButton(onClick = { vm.logout() }) { Text(stringResource(R.string.s_logout)) }
            }
        }

        SectionCard(title = stringResource(R.string.s_server)) {
            TextInput(serverDraft, { serverDraft = it }, stringResource(R.string.s_server), keyboardType = KeyboardType.Uri)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { vm.saveServer(serverDraft) }, enabled = serverDraft != p.serverUrl) { Text(stringResource(R.string.save)) }
                OutlinedButton(onClick = { vm.testServer() }) { Text(stringResource(R.string.s_server_test)) }
            }
        }

        if (vm.env.hasTelephony) SectionCard(title = stringResource(R.string.s_capture)) {
            SwitchRow(stringResource(R.string.s_capture_enabled), p.captureEnabled) { on ->
                if (on && (p.captureShopId == null || !vm.env.hasSmsCapturePermissions)) onRerunOnboarding() else vm.setCaptureEnabled(on)
            }
            if (shops.isNotEmpty()) ChoiceField(stringResource(R.string.s_capture_shop), shops.map { it.id to it.name }, p.captureShopId) { vm.setCaptureShop(it) }
            Row(
                Modifier.fillMaxWidth().clickable(onClick = onOpenBanks).padding(vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(Modifier.weight(1f)) {
                    Text(stringResource(R.string.s_upload_banks), style = MaterialTheme.typography.bodyLarge)
                    val noneSelected = !p.uploadAllProviders && p.uploadProviderKeys.isEmpty()
                    Text(
                        when {
                            p.uploadAllProviders -> stringResource(R.string.s_upload_banks_all)
                            noneSelected -> stringResource(R.string.s_upload_banks_none)
                            else -> stringResource(R.string.s_upload_banks_some, p.uploadProviderKeys.size)
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = if (noneSelected) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                OutlinedButton(onClick = onOpenBanks) { Text(stringResource(R.string.s_choose)) }
            }
            if (sims.size > 1) {
                Text(stringResource(R.string.s_capture_sim), style = MaterialTheme.typography.labelLarge)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = p.captureSubIds.isEmpty(), onCheckedChange = { vm.set { setCaptureSubIds(emptySet()) } })
                    Text(stringResource(R.string.all_sims))
                }
                sims.forEach { sim ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(
                            checked = sim.subscriptionId in p.captureSubIds,
                            onCheckedChange = { on -> vm.set { setCaptureSubIds(if (on) p.captureSubIds + sim.subscriptionId else p.captureSubIds - sim.subscriptionId) } }
                        )
                        Text("SIM ${sim.slotIndex + 1} · ${sim.label}")
                    }
                }
                ChoiceField(
                    stringResource(R.string.s_send_sim),
                    listOf("-1" to stringResource(R.string.sim_default)) + sims.map { it.subscriptionId.toString() to "SIM ${it.slotIndex + 1} · ${it.label}" },
                    p.sendSubId.toString()
                ) { v -> vm.set { setSendSubId(v.toInt()) } }
            }
            var window by remember(p.fallbackWindowSeconds) { mutableStateOf(p.fallbackWindowSeconds.toString()) }
            TextInput(window, { v ->
                window = v.filter(Char::isDigit)
                window.toIntOrNull()?.let { s -> vm.set { setFallbackWindowSeconds(s) } }
            }, stringResource(R.string.s_fallback_window), keyboardType = KeyboardType.Number)
            SwitchRow(stringResource(R.string.s_gateway), p.actAsSmsGateway) { vm.setGateway(it) }
            SwitchRow(stringResource(R.string.s_unknown_sender), p.allowUnknownSenderFallback) { v -> vm.set { setAllowUnknownSenderFallback(v) } }
            SwitchRow(stringResource(R.string.s_share_unknown), p.shareUnknownFormats) { v -> vm.set { setShareUnknownFormats(v) } }
        }

        SectionCard(title = stringResource(R.string.s_notifications)) {
            SwitchRow(stringResource(R.string.s_notif_enabled), p.notificationsEnabled) { v -> vm.set { setNotificationsEnabled(v) } }
            SwitchRow(stringResource(R.string.s_notif_credit), p.notifyCredit, enabled = p.notificationsEnabled) { v -> vm.set { setNotifyCredit(v) } }
            SwitchRow(stringResource(R.string.s_notif_debit), p.notifyDebit, enabled = p.notificationsEnabled) { v -> vm.set { setNotifyDebit(v) } }
            SwitchRow(stringResource(R.string.s_notif_balance), p.showBalanceInOwnNotification) { v -> vm.set { setShowBalanceOwn(v) } }
            TextButton(onClick = { context.startActivity(vm.env.notificationSettingsIntent()) }) { Text(stringResource(R.string.open_settings)) }
        }

        SectionCard(title = stringResource(R.string.s_display)) {
            SwitchRow(stringResource(R.string.s_ethiopian), p.ethiopianCalendar) { v -> vm.set { setEthiopianCalendar(v) } }
            ChoiceField(
                stringResource(R.string.s_theme),
                listOf("system" to stringResource(R.string.theme_system), "light" to stringResource(R.string.theme_light), "dark" to stringResource(R.string.theme_dark)),
                p.themeMode
            ) { v -> vm.set { setThemeMode(v) } }
            ChoiceField(
                stringResource(R.string.s_language),
                listOf("" to stringResource(R.string.lang_system), "en" to stringResource(R.string.lang_en), "am" to stringResource(R.string.lang_am)),
                AppViewModel.currentLanguage()
            ) { AppViewModel.applyLanguage(it) }
        }

        SectionCard(title = stringResource(R.string.s_security)) {
            SwitchRow(stringResource(R.string.s_app_lock), p.appLockEnabled) { on -> if (on) pinDialog = true else vm.clearPin() }
            if (p.appLockEnabled && canBiometric) SwitchRow(stringResource(R.string.s_biometric), p.biometricEnabled) { v -> vm.set { setBiometric(v) } }
        }

        SectionCard(title = stringResource(R.string.s_rules)) {
            Text(stringResource(R.string.s_rules_version, rulesVersion))
            rulesError?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { vm.syncRules() }) { Text(stringResource(R.string.s_rules_sync)) }
                TextButton(onClick = { vm.resetKey() }) { Text(stringResource(R.string.s_reset_key)) }
            }
        }

        SectionCard(title = stringResource(R.string.s_update)) {
            Text(stringResource(R.string.s_version, BuildConfig.VERSION_NAME + " (" + BuildConfig.VERSION_CODE + ")"))
            val r = release
            when {
                r != null -> {
                    Text(stringResource(R.string.s_update_available, r.versionName), style = MaterialTheme.typography.titleSmall)
                    r.changelog?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                    if ((r.minSupportedVersionCode ?: 0) > BuildConfig.VERSION_CODE) Text(stringResource(R.string.s_mandatory_update), color = MaterialTheme.colorScheme.error)
                    progress?.let { LinearProgressIndicator(progress = { it }, modifier = Modifier.fillMaxWidth()) }
                    if (downloaded == null) OutlinedButton(onClick = { vm.download() }, enabled = progress == null) { Text(stringResource(R.string.s_download_install)) }
                    else {
                        if (!vm.env.canInstallPackages) Text(stringResource(R.string.s_install_permission), style = MaterialTheme.typography.bodySmall)
                        OutlinedButton(onClick = { vm.install(context) }) { Text(stringResource(R.string.s_download_install)) }
                    }
                }
                checked -> Text(stringResource(R.string.s_up_to_date), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            OutlinedButton(onClick = { vm.checkUpdate() }) { Text(stringResource(R.string.s_check_update)) }
        }

        TextButton(onClick = onRerunOnboarding, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.s_rerun_onboarding)) }
    }

    if (pinDialog) PinDialog(onDismiss = { pinDialog = false }) { vm.setPin(it); pinDialog = false }
}

@Composable
private fun PinDialog(onDismiss: () -> Unit, onSet: (String) -> Unit) {
    var pin by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    val mismatch = confirm.isNotEmpty() && pin != confirm
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.s_app_lock)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    pin, { v -> pin = v.filter(Char::isDigit).take(8) }, label = { Text(stringResource(R.string.pin_new)) },
                    visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword), singleLine = true
                )
                OutlinedTextField(
                    confirm, { v -> confirm = v.filter(Char::isDigit).take(8) }, label = { Text(stringResource(R.string.pin_confirm)) },
                    visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword), singleLine = true,
                    isError = mismatch, supportingText = if (mismatch) ({ Text(stringResource(R.string.pin_mismatch)) }) else null
                )
            }
        },
        confirmButton = { TextButton(enabled = pin.length >= 4 && pin == confirm, onClick = { onSet(pin) }) { Text(stringResource(R.string.save)) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } }
    )
}
