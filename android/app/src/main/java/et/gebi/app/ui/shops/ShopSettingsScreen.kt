package et.gebi.app.ui.shops

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import et.gebi.app.R
import et.gebi.app.core.Money
import et.gebi.app.data.remote.ShopSettings
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.domain.ShopDomain
import et.gebi.app.ui.components.CenteredLoading
import et.gebi.app.ui.components.ChoiceField
import et.gebi.app.ui.components.ErrorBanner
import et.gebi.app.ui.components.LoadingButton
import et.gebi.app.ui.components.ScreenScaffold
import et.gebi.app.ui.components.SectionCard
import et.gebi.app.ui.components.SwitchRow
import et.gebi.app.ui.components.TextInput
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import java.time.Instant
import javax.inject.Inject

/** Editable copy of ShopSettings; numeric fields are kept as text until saved. */
data class SettingsForm(
    val base: ShopSettings,
    val timezone: String,
    val currency: String,
    val smsAfter: String,
    val emailAfter: String,
    val smsOffline: Boolean,
    val mode: String,
    val maxPerDay: String,
    val template: String,
    val autoVerify: Boolean,
    val requireVerify: Boolean,
    val tolerance: String,
    val silentMinutes: String,
    val storeRaw: Boolean,
    val lateMinutes: String,
    val rejectNumeric: Boolean,
    val flagDupRef: Boolean
) {
    fun toSettings(): ShopSettings? {
        fun int(s: String, range: IntRange) = s.trim().toIntOrNull()?.takeIf { it in range }
        return base.copy(
            timezone = timezone.trim().ifBlank { return null },
            currency = currency.trim().uppercase().ifBlank { return null },
            escalation = base.escalation.copy(
                smsAfterSeconds = int(smsAfter, 0..86_400) ?: return null,
                emailAfterSeconds = int(emailAfter, 0..604_800) ?: return null,
                smsImmediatelyWhenOffline = smsOffline
            ),
            smsFallback = base.smsFallback.copy(mode = mode, maxPerDay = int(maxPerDay, 0..100_000) ?: return null),
            smsTemplate = template.takeIf { it.isNotBlank() && it.length <= 480 } ?: return null,
            verification = base.verification.copy(
                auto = autoVerify,
                requireForNotify = requireVerify,
                amountTolerance = Money.normalize(tolerance) ?: return null
            ),
            capture = base.capture.copy(
                silentAlertMinutes = int(silentMinutes, 5..10_080) ?: return null,
                storeRawSms = storeRaw,
                lateCaptureMinutes = int(lateMinutes, 1..1_440) ?: return null
            ),
            fraud = base.fraud.copy(rejectNumericSenders = rejectNumeric, flagDuplicateReference = flagDupRef)
        )
    }

    companion object {
        fun of(s: ShopSettings) = SettingsForm(
            base = s, timezone = s.timezone, currency = s.currency,
            smsAfter = s.escalation.smsAfterSeconds.toString(), emailAfter = s.escalation.emailAfterSeconds.toString(),
            smsOffline = s.escalation.smsImmediatelyWhenOffline, mode = s.smsFallback.mode, maxPerDay = s.smsFallback.maxPerDay.toString(),
            template = s.smsTemplate, autoVerify = s.verification.auto, requireVerify = s.verification.requireForNotify,
            tolerance = s.verification.amountTolerance, silentMinutes = s.capture.silentAlertMinutes.toString(),
            storeRaw = s.capture.storeRawSms, lateMinutes = s.capture.lateCaptureMinutes.toString(),
            rejectNumeric = s.fraud.rejectNumericSenders, flagDupRef = s.fraud.flagDuplicateReference
        )
    }
}

@HiltViewModel
class ShopSettingsViewModel @Inject constructor(savedState: SavedStateHandle, private val repo: ShopRepository) : ViewModel() {
    private val shopId: String = savedState["shopId"] ?: ""
    val form = MutableStateFlow<SettingsForm?>(null)
    val shopName = MutableStateFlow("")
    val busy = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)
    val saved = MutableStateFlow(false)

    init {
        viewModelScope.launch {
            repo.shop(shopId).onSuccess { form.value = SettingsForm.of(it.settings); shopName.value = it.name }.onFailure { error.value = it.message }
        }
    }

    fun edit(t: (SettingsForm) -> SettingsForm) { form.value = form.value?.let(t); saved.value = false }

    fun save() = viewModelScope.launch {
        val s = form.value?.toSettings() ?: run { error.value = "Check the highlighted values"; return@launch }
        busy.value = true
        error.value = null
        repo.updateSettings(shopId, s)
            .onSuccess { form.value = SettingsForm.of(it.settings); saved.value = true; repo.refreshCaptureConfig() }
            .onFailure { error.value = it.message }
        busy.value = false
    }
}

@Composable
fun ShopSettingsScreen(onBack: () -> Unit, vm: ShopSettingsViewModel = hiltViewModel()) {
    val form by vm.form.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val saved by vm.saved.collectAsStateWithLifecycle()
    val shopName by vm.shopName.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    val savedText = stringResource(R.string.saved)
    LaunchedEffect(saved) { if (saved) snackbar.showSnackbar(savedText) }

    ScreenScaffold(title = stringResource(R.string.shop_settings), onBack = onBack, snackbar = snackbar) { padding ->
        val f = form
        if (f == null) {
            Column(Modifier.padding(padding).padding(16.dp)) { error?.let { ErrorBanner(it) } ?: CenteredLoading() }
            return@ScreenScaffold
        }
        fun num(s: String) = s.filter { it.isDigit() }
        Column(
            Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            SectionCard(title = stringResource(R.string.ss_general)) {
                TextInput(f.timezone, { v -> vm.edit { it.copy(timezone = v) } }, stringResource(R.string.ss_timezone))
                TextInput(f.currency, { v -> vm.edit { it.copy(currency = v.take(5)) } }, stringResource(R.string.ss_currency))
            }
            SectionCard(title = stringResource(R.string.ss_escalation)) {
                TextInput(f.smsAfter, { v -> vm.edit { it.copy(smsAfter = num(v)) } }, stringResource(R.string.ss_sms_after), keyboardType = KeyboardType.Number)
                TextInput(f.emailAfter, { v -> vm.edit { it.copy(emailAfter = num(v)) } }, stringResource(R.string.ss_email_after), keyboardType = KeyboardType.Number)
                SwitchRow(stringResource(R.string.ss_sms_offline), f.smsOffline) { v -> vm.edit { it.copy(smsOffline = v) } }
            }
            SectionCard(title = stringResource(R.string.ss_fallback)) {
                ChoiceField(
                    stringResource(R.string.ss_fallback_mode),
                    listOf(
                        "OFF" to stringResource(R.string.mode_OFF),
                        "DEVICE" to stringResource(R.string.mode_DEVICE),
                        "GATEWAY" to stringResource(R.string.mode_GATEWAY),
                        "DEVICE_THEN_GATEWAY" to stringResource(R.string.mode_DEVICE_THEN_GATEWAY)
                    ),
                    f.mode
                ) { v -> vm.edit { it.copy(mode = v) } }
                TextInput(f.maxPerDay, { v -> vm.edit { it.copy(maxPerDay = num(v)) } }, stringResource(R.string.ss_max_per_day), keyboardType = KeyboardType.Number)
            }
            SectionCard(title = stringResource(R.string.ss_template)) {
                TextInput(
                    f.template, { v -> vm.edit { it.copy(template = v.take(480)) } }, stringResource(R.string.ss_template),
                    singleLine = false, minLines = 3
                )
                Text(stringResource(R.string.ss_template_help), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(stringResource(R.string.ss_preview), style = MaterialTheme.typography.labelLarge)
                Surface(color = MaterialTheme.colorScheme.surfaceVariant, shape = MaterialTheme.shapes.small, modifier = Modifier.fillMaxWidth()) {
                    Text(previewOf(f, shopName), Modifier.padding(12.dp), fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
                }
            }
            SectionCard(title = stringResource(R.string.ss_verification)) {
                SwitchRow(stringResource(R.string.ss_auto_verify), f.autoVerify) { v -> vm.edit { it.copy(autoVerify = v) } }
                SwitchRow(stringResource(R.string.ss_require_verify), f.requireVerify) { v -> vm.edit { it.copy(requireVerify = v) } }
                TextInput(
                    f.tolerance, { v -> vm.edit { it.copy(tolerance = v) } }, stringResource(R.string.ss_tolerance),
                    keyboardType = KeyboardType.Decimal, error = if (Money.normalize(f.tolerance) == null) stringResource(R.string.invalid_amount) else null
                )
            }
            SectionCard(title = stringResource(R.string.ss_capture)) {
                TextInput(f.silentMinutes, { v -> vm.edit { it.copy(silentMinutes = num(v)) } }, stringResource(R.string.ss_silent), keyboardType = KeyboardType.Number)
                TextInput(f.lateMinutes, { v -> vm.edit { it.copy(lateMinutes = num(v)) } }, stringResource(R.string.ss_late), keyboardType = KeyboardType.Number)
                SwitchRow(stringResource(R.string.ss_store_raw), f.storeRaw) { v -> vm.edit { it.copy(storeRaw = v) } }
            }
            SectionCard(title = stringResource(R.string.ss_fraud)) {
                SwitchRow(stringResource(R.string.ss_reject_numeric), f.rejectNumeric) { v -> vm.edit { it.copy(rejectNumeric = v) } }
                SwitchRow(stringResource(R.string.ss_dup_ref), f.flagDupRef) { v -> vm.edit { it.copy(flagDupRef = v) } }
            }
            error?.let { ErrorBanner(it) }
            Row { LoadingButton(stringResource(R.string.save), busy, Modifier.fillMaxWidth(), enabled = f.toSettings() != null) { vm.save() } }
        }
    }
}

/** Renders the template with a sample payment, exactly as the server / offline fallback would. */
private fun previewOf(f: SettingsForm, shopName: String): String = ShopDomain.renderSmsTemplate(
    f.template,
    ShopDomain.TemplateInput(
        masked = ShopDomain.MaskableTx(
            balance = null, counterparty = "ABEBE KEBEDE", counterpartyAccount = null,
            reason = "Payment for goods", reference = "FT24345ABCDE", fee = null
        ),
        direction = "CREDIT",
        amount = "1500.00",
        currency = f.currency.ifBlank { "ETB" },
        providerShort = "CBE",
        verificationStatus = "VERIFIED",
        occurredAt = Instant.parse("2026-12-10T08:15:00Z"),
        timezone = f.timezone.ifBlank { "Africa/Addis_Ababa" },
        shopName = shopName
    )
)
