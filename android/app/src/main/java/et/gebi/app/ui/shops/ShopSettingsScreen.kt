package et.gebi.app.ui.shops

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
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
import et.gebi.app.data.remote.PolicyFields
import et.gebi.app.data.remote.SharingPolicy
import et.gebi.app.data.remote.ShopSettings
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.parser.RulesRepository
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
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.math.BigDecimal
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
    val flagDupRef: Boolean,
    /** Only owners may change the shop-wide rule (the server refuses it from managers). */
    val owner: Boolean = false,
    val polIn: Boolean = true,
    val polOut: Boolean = true,
    val polOnlySome: Boolean = false,
    val polProviders: Set<String> = emptySet(),
    val polMin: String = "",
    val polMax: String = "",
    val polFields: PolicyFields = PolicyFields()
) {
    /** The shop-wide rule as entered, or null with [policyError] explaining why. */
    fun policy(): SharingPolicy? {
        if (policyError() != null) return null
        return SharingPolicy(
            directions = listOfNotNull("CREDIT".takeIf { polIn }, "DEBIT".takeIf { polOut }),
            providers = if (polOnlySome) polProviders.sorted() else emptyList(),
            minAmount = Money.normalize(polMin.ifBlank { null }),
            maxAmount = Money.normalize(polMax.ifBlank { null }),
            fields = polFields
        )
    }

    /** Which policy input is wrong: the string resource to show, or null. */
    fun policyError(): Int? {
        if (!polIn && !polOut) return R.string.pol_err_direction
        if (polOnlySome && polProviders.isEmpty()) return R.string.pol_err_banks
        val min = if (polMin.isBlank()) null else Money.normalize(polMin) ?: return R.string.invalid_amount
        val max = if (polMax.isBlank()) null else Money.normalize(polMax) ?: return R.string.invalid_amount
        if (min != null && max != null && BigDecimal(min) > BigDecimal(max)) return R.string.pol_err_range
        return null
    }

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
            fraud = base.fraud.copy(rejectNumericSenders = rejectNumeric, flagDuplicateReference = flagDupRef),
            sharing = if (owner) policy() ?: return null else base.sharing
        )
    }

    companion object {
        fun of(s: ShopSettings, owner: Boolean = false) = SettingsForm(
            base = s, timezone = s.timezone, currency = s.currency,
            smsAfter = s.escalation.smsAfterSeconds.toString(), emailAfter = s.escalation.emailAfterSeconds.toString(),
            smsOffline = s.escalation.smsImmediatelyWhenOffline, mode = s.smsFallback.mode, maxPerDay = s.smsFallback.maxPerDay.toString(),
            template = s.smsTemplate, autoVerify = s.verification.auto, requireVerify = s.verification.requireForNotify,
            tolerance = s.verification.amountTolerance, silentMinutes = s.capture.silentAlertMinutes.toString(),
            storeRaw = s.capture.storeRawSms, lateMinutes = s.capture.lateCaptureMinutes.toString(),
            rejectNumeric = s.fraud.rejectNumericSenders, flagDupRef = s.fraud.flagDuplicateReference,
            owner = owner,
            polIn = "CREDIT" in (s.sharing ?: SharingPolicy()).directions,
            polOut = "DEBIT" in (s.sharing ?: SharingPolicy()).directions,
            polOnlySome = (s.sharing?.providers ?: emptyList()).isNotEmpty(),
            polProviders = (s.sharing?.providers ?: emptyList()).toSet(),
            polMin = s.sharing?.minAmount.orEmpty(),
            polMax = s.sharing?.maxAmount.orEmpty(),
            polFields = s.sharing?.fields ?: PolicyFields()
        )
    }
}

@HiltViewModel
class ShopSettingsViewModel @Inject constructor(
    savedState: SavedStateHandle,
    private val repo: ShopRepository,
    rules: RulesRepository
) : ViewModel() {
    private val shopId: String = savedState["shopId"] ?: ""
    /** Banks and wallets the shop-wide rule can name: (key, short name). */
    val providers: StateFlow<List<Pair<String, String>>> = rules.engineFlow
        .map { e -> e?.providers.orEmpty().map { it.key to it.shortName } }
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())
    private var owner = false
    val form = MutableStateFlow<SettingsForm?>(null)
    val shopName = MutableStateFlow("")
    val busy = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)
    val saved = MutableStateFlow(false)

    init {
        viewModelScope.launch {
            repo.shop(shopId).onSuccess {
                owner = it.myRole == "OWNER"
                form.value = SettingsForm.of(it.settings, owner)
                shopName.value = it.name
            }.onFailure { error.value = it.message }
        }
    }

    fun edit(t: (SettingsForm) -> SettingsForm) { form.value = form.value?.let(t); saved.value = false }

    fun save() = viewModelScope.launch {
        val s = form.value?.toSettings() ?: run { error.value = "Check the highlighted values"; return@launch }
        busy.value = true
        error.value = null
        repo.updateSettings(shopId, s)
            .onSuccess { form.value = SettingsForm.of(it.settings, owner); saved.value = true; repo.refreshCaptureConfig() }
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
    val providers by vm.providers.collectAsStateWithLifecycle()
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
            SectionCard(title = stringResource(R.string.pol_title)) {
                Text(stringResource(R.string.pol_intro), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (!f.owner) Text(stringResource(R.string.pol_owner_only), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                val on = f.owner
                SwitchRow(stringResource(R.string.pol_money_in), f.polIn, enabled = on) { v -> vm.edit { it.copy(polIn = v) } }
                SwitchRow(stringResource(R.string.pol_money_out), f.polOut, enabled = on) { v -> vm.edit { it.copy(polOut = v) } }
                TextInput(
                    f.polMin, { v -> vm.edit { it.copy(polMin = v) } }, stringResource(R.string.pol_min),
                    keyboardType = KeyboardType.Decimal, enabled = on
                )
                TextInput(
                    f.polMax, { v -> vm.edit { it.copy(polMax = v) } }, stringResource(R.string.pol_max),
                    keyboardType = KeyboardType.Decimal, enabled = on
                )
                SwitchRow(
                    stringResource(R.string.pol_only_some), f.polOnlySome,
                    subtitle = stringResource(if (f.polOnlySome) R.string.pol_only_some_on else R.string.pol_only_some_off), enabled = on
                ) { v -> vm.edit { it.copy(polOnlySome = v) } }
                if (f.polOnlySome) {
                    providers.forEach { (key, name) ->
                        val checked = key in f.polProviders
                        Row(
                            Modifier.fillMaxWidth().clickable(enabled = on) {
                                vm.edit { it.copy(polProviders = if (checked) it.polProviders - key else it.polProviders + key) }
                            },
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Checkbox(checked = checked, enabled = on, onCheckedChange = { c ->
                                vm.edit { it.copy(polProviders = if (c) it.polProviders + key else it.polProviders - key) }
                            })
                            Text(name)
                        }
                    }
                }
                Text(stringResource(R.string.pol_details), style = MaterialTheme.typography.labelLarge)
                val pf = f.polFields
                SwitchRow(stringResource(R.string.pol_show_balance), pf.showBalance, enabled = on) { v -> vm.edit { it.copy(polFields = it.polFields.copy(showBalance = v)) } }
                SwitchRow(stringResource(R.string.pol_show_counterparty), pf.showCounterparty, enabled = on) { v -> vm.edit { it.copy(polFields = it.polFields.copy(showCounterparty = v)) } }
                SwitchRow(stringResource(R.string.pol_show_reference), pf.showReference, enabled = on) { v -> vm.edit { it.copy(polFields = it.polFields.copy(showReference = v)) } }
                SwitchRow(stringResource(R.string.pol_show_reason), pf.showReason, enabled = on) { v -> vm.edit { it.copy(polFields = it.polFields.copy(showReason = v)) } }
                SwitchRow(stringResource(R.string.pol_show_account), pf.showAccount, enabled = on) { v -> vm.edit { it.copy(polFields = it.polFields.copy(showAccount = v)) } }
                SwitchRow(stringResource(R.string.pol_show_fee), pf.showFee, enabled = on) { v -> vm.edit { it.copy(polFields = it.polFields.copy(showFee = v)) } }
                if (on) f.policyError()?.let { Text(stringResource(it), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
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
