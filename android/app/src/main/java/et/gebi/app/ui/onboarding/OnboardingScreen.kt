package et.gebi.app.ui.onboarding

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import et.gebi.app.R
import et.gebi.app.capture.DeviceEnvironment
import et.gebi.app.capture.OemGuides
import et.gebi.app.capture.SimInfo
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.Shop
import et.gebi.app.data.repo.DeviceRepository
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.domain.ShopDomain
import et.gebi.app.parser.RulesRepository
import et.gebi.app.ui.components.ErrorBanner
import et.gebi.app.ui.components.LoadingButton
import et.gebi.app.ui.components.TextInput
import et.gebi.app.ui.theme.GebiTheme
import et.gebi.app.work.WorkScheduler
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

private enum class Step { ROLE, SHOP, SMS, SEND, SIM, NOTIFICATIONS, BATTERY, DONE }

@HiltViewModel
class OnboardingViewModel @Inject constructor(
    private val settings: SettingsStore,
    private val shopsRepo: ShopRepository,
    private val devices: DeviceRepository,
    private val rules: RulesRepository,
    private val scheduler: WorkScheduler,
    val env: DeviceEnvironment
) : ViewModel() {
    val managedShops: StateFlow<List<Shop>> = shopsRepo.shops.map { list -> list.filter { ShopDomain.isManagerRole(it.myRole) } }
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())
    val busy = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)
    val initialCapture = MutableStateFlow<Boolean?>(null)
    val initialShop = MutableStateFlow<String?>(null)

    init {
        viewModelScope.launch {
            val p = settings.snapshot()
            initialCapture.value = p.captureEnabled
            initialShop.value = p.captureShopId
            shopsRepo.refreshShops()
        }
    }

    fun createShop(name: String, onCreated: (String) -> Unit) = viewModelScope.launch {
        busy.value = true
        error.value = null
        shopsRepo.create(name, null).onSuccess { onCreated(it.id) }.onFailure { error.value = it.message }
        busy.value = false
    }

    fun finish(capture: Boolean, receive: Boolean, shopId: String?, sims: Set<Int>, onDone: () -> Unit) = viewModelScope.launch {
        busy.value = true
        error.value = null
        settings.setReceiveEnabled(receive)
        if (capture && shopId != null) {
            settings.setCaptureSubIds(sims)
            val linked = devices.setCaptureShop(shopId)
            if (linked.isFailure) {
                error.value = linked.exceptionOrNull()?.message
                busy.value = false
                return@launch
            }
            shopsRepo.refreshCaptureConfig()
            scheduler.reconcileNow()
        } else if (!capture && settings.snapshot().captureShopId != null) {
            devices.setCaptureShop(null)
        }
        settings.setCaptureEnabled(capture && shopId != null)
        devices.syncCapabilities()
        scheduler.schedulePeriodic(capture && shopId != null)
        rules.sync()
        settings.setOnboardingDone(true)
        busy.value = false
        onDone()
    }
}

@Composable
fun OnboardingScreen(onFinished: () -> Unit, vm: OnboardingViewModel = hiltViewModel()) {
    val context = LocalContext.current
    val env = vm.env
    val shops by vm.managedShops.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val initialCapture by vm.initialCapture.collectAsStateWithLifecycle()
    val initialShop by vm.initialShop.collectAsStateWithLifecycle()

    var capture by rememberSaveable { mutableStateOf(false) }
    var receive by rememberSaveable { mutableStateOf(true) }
    var shopId by rememberSaveable { mutableStateOf<String?>(null) }
    var sims by remember { mutableStateOf(emptySet<Int>()) }
    var stepIndex by rememberSaveable { mutableIntStateOf(0) }
    var smsAsked by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(initialCapture) { initialCapture?.let { capture = it && env.hasTelephony } }
    LaunchedEffect(initialShop, shops) { if (shopId == null) shopId = initialShop ?: shops.singleOrNull()?.id }

    // Re-read permission state whenever we come back from system settings.
    var tick by remember { mutableIntStateOf(0) }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) tick++ }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }

    val steps = buildList {
        add(Step.ROLE)
        if (capture) { add(Step.SHOP); add(Step.SMS); add(Step.SEND); add(Step.SIM) }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Step.NOTIFICATIONS)
        add(Step.BATTERY)
        add(Step.DONE)
    }
    val step = steps[stepIndex.coerceIn(0, steps.lastIndex)]

    val permLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { tick++ }

    Column(
        Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        LinearProgressIndicator(progress = { (stepIndex + 1f) / steps.size }, modifier = Modifier.fillMaxWidth())
        Text(stringResource(R.string.step_of, stepIndex + 1, steps.size), style = MaterialTheme.typography.labelMedium)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            @Suppress("UNUSED_EXPRESSION") tick // recompose on resume
            AnimatedContent(step, label = "step") { s ->
                Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    when (s) {
                        Step.ROLE -> {
                            Title(stringResource(R.string.onb_title_role))
                            if (env.hasTelephony) {
                                ChoiceCard(Icons.Filled.Phone, stringResource(R.string.onb_role_capture), stringResource(R.string.onb_role_capture_desc), capture) { capture = !capture }
                            }
                            ChoiceCard(Icons.Filled.Notifications, stringResource(R.string.onb_role_receive), stringResource(R.string.onb_role_receive_desc), receive) { receive = !receive }
                        }
                        Step.SHOP -> {
                            Title(stringResource(R.string.onb_choose_shop))
                            if (shops.isEmpty()) Text(stringResource(R.string.onb_no_shops))
                            shops.forEach { shop ->
                                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                                    RadioButton(selected = shopId == shop.id, onClick = { shopId = shop.id })
                                    Text(shop.name, style = MaterialTheme.typography.bodyLarge)
                                }
                            }
                            var newName by remember { mutableStateOf("") }
                            TextInput(newName, { newName = it }, stringResource(R.string.shop_name))
                            OutlinedButton(onClick = { vm.createShop(newName.trim()) { shopId = it; newName = "" } }, enabled = newName.isNotBlank() && !busy) {
                                Text(stringResource(R.string.onb_create_shop))
                            }
                        }
                        Step.SMS -> {
                            Title(stringResource(R.string.onb_perm_sms_title))
                            Body(stringResource(R.string.onb_perm_sms_desc))
                            PermissionButton(env.hasSmsCapturePermissions) {
                                smsAsked = true
                                permLauncher.launch(arrayOf(Manifest.permission.RECEIVE_SMS, Manifest.permission.READ_SMS))
                            }
                            if (!env.hasSmsCapturePermissions && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && env.isSideloaded) {
                                Guidance(
                                    Icons.Filled.Warning,
                                    stringResource(R.string.onb_restricted_title),
                                    stringResource(R.string.onb_restricted_desc) +
                                        if (Build.VERSION.SDK_INT >= 35) "\n\n" + stringResource(R.string.onb_restricted_15) else ""
                                )
                                if (smsAsked) OutlinedButton(onClick = { context.startActivity(env.appDetailsIntent()) }) {
                                    Text(stringResource(R.string.open_settings))
                                }
                            }
                        }
                        Step.SEND -> {
                            Title(stringResource(R.string.onb_perm_send_title))
                            Body(stringResource(R.string.onb_perm_send_desc))
                            PermissionButton(env.hasSendSms) { permLauncher.launch(arrayOf(Manifest.permission.SEND_SMS)) }
                        }
                        Step.SIM -> {
                            Title(stringResource(R.string.onb_sim_title))
                            Body(stringResource(R.string.onb_perm_phone_desc))
                            PermissionButton(env.hasPhoneState) { permLauncher.launch(arrayOf(Manifest.permission.READ_PHONE_STATE)) }
                            val list: List<SimInfo> = remember(tick, env.hasPhoneState) { env.activeSims() }
                            if (list.size > 1) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Checkbox(checked = sims.isEmpty(), onCheckedChange = { sims = emptySet() })
                                    Text(stringResource(R.string.all_sims))
                                }
                                list.forEach { sim ->
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Checkbox(
                                            checked = sim.subscriptionId in sims,
                                            onCheckedChange = { on -> sims = if (on) sims + sim.subscriptionId else sims - sim.subscriptionId }
                                        )
                                        Text("SIM ${sim.slotIndex + 1} · ${sim.label}")
                                    }
                                }
                            }
                        }
                        Step.NOTIFICATIONS -> {
                            Title(stringResource(R.string.onb_notif_title))
                            Body(stringResource(R.string.onb_notif_desc))
                            PermissionButton(env.hasNotificationPermission) {
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                                    permLauncher.launch(arrayOf(Manifest.permission.POST_NOTIFICATIONS))
                                }
                            }
                        }
                        Step.BATTERY -> {
                            Title(stringResource(R.string.onb_battery_title))
                            Body(stringResource(R.string.onb_battery_desc))
                            if (env.isIgnoringBatteryOptimizations) GrantedRow()
                            else FilledTonalButton(onClick = { runCatching { context.startActivity(env.batteryOptimizationSettingsIntent()) } }) {
                                Text(stringResource(R.string.onb_battery_button))
                            }
                            val guide = OemGuides.guideFor(env.oem)
                            Guidance(Icons.Filled.Info, stringResource(R.string.onb_oem_title, guide.brand), guide.steps.joinToString("\n") { "• $it" })
                            env.oemAutostartIntent()?.let { intent ->
                                OutlinedButton(onClick = { runCatching { context.startActivity(intent) } }) { Text(stringResource(R.string.onb_oem_open)) }
                            }
                            Body(stringResource(R.string.onb_recents_tip))
                        }
                        Step.DONE -> {
                            Icon(Icons.Filled.CheckCircle, null, Modifier.size(72.dp), tint = GebiTheme.colors.success)
                            Title(stringResource(R.string.onb_done_title))
                            Body(stringResource(R.string.onb_done_desc))
                        }
                    }
                }
            }
            error?.let { ErrorBanner(it) }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            if (stepIndex > 0) TextButton(onClick = { stepIndex-- }) { Text(stringResource(R.string.back)) }
            Spacer(Modifier.weight(1f))
            if (step == Step.DONE) {
                LoadingButton(stringResource(R.string.onb_finish), busy) {
                    vm.finish(capture, receive, shopId, sims, onFinished)
                }
            } else {
                val canNext = when (step) {
                    Step.ROLE -> capture || receive
                    Step.SHOP -> shopId != null
                    else -> true
                }
                LoadingButton(stringResource(R.string.next), false, enabled = canNext) { stepIndex++ }
            }
        }
    }
}

@Composable private fun Title(text: String) = Text(text, style = MaterialTheme.typography.headlineSmall)

@Composable private fun Body(text: String) =
    Text(text, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
private fun GrantedRow() {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Filled.CheckCircle, null, tint = GebiTheme.colors.success)
        Spacer(Modifier.width(8.dp))
        Text(stringResource(R.string.granted), color = GebiTheme.colors.success, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun PermissionButton(granted: Boolean, onRequest: () -> Unit) {
    if (granted) GrantedRow() else FilledTonalButton(onClick = onRequest) { Text(stringResource(R.string.grant)) }
}

@Composable
private fun ChoiceCard(icon: ImageVector, title: String, desc: String, selected: Boolean, onClick: () -> Unit) {
    Card(
        onClick = onClick,
        colors = CardDefaults.cardColors(
            containerColor = if (selected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainer
        ),
        border = if (selected) BorderStroke(2.dp, MaterialTheme.colorScheme.primary) else null,
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, Modifier.size(32.dp), tint = MaterialTheme.colorScheme.primary)
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleMedium)
                Text(desc, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Checkbox(checked = selected, onCheckedChange = { onClick() })
        }
    }
}

@Composable
private fun Guidance(icon: ImageVector, title: String, text: String) {
    val c = GebiTheme.colors
    Card(colors = CardDefaults.cardColors(containerColor = c.warningContainer), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(icon, null, tint = c.warning)
                Spacer(Modifier.width(8.dp))
                Text(title, style = MaterialTheme.typography.titleSmall, color = c.warning)
            }
            Text(text, style = MaterialTheme.typography.bodyMedium)
        }
    }
}
