package et.gebi.app.ui.shops

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import et.gebi.app.R
import et.gebi.app.core.Money
import et.gebi.app.data.remote.QuietHours
import et.gebi.app.data.remote.ShareRule
import et.gebi.app.data.remote.ShopAccount
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.parser.RulesRepository
import et.gebi.app.ui.components.CenteredLoading
import et.gebi.app.ui.components.ErrorBanner
import et.gebi.app.ui.components.LoadingButton
import et.gebi.app.ui.components.ScreenScaffold
import et.gebi.app.ui.components.SectionCard
import et.gebi.app.ui.components.SwitchRow
import et.gebi.app.ui.components.TextInput
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

private val HHMM = Regex("^([01]\\d|2[0-3]):[0-5]\\d$")

@HiltViewModel
class MemberRuleViewModel @Inject constructor(
    savedState: SavedStateHandle,
    private val repo: ShopRepository,
    rules: RulesRepository
) : ViewModel() {
    val shopId: String = savedState["shopId"] ?: ""
    val memberId: String = savedState["memberId"] ?: ""
    val name: String = savedState["name"] ?: ""
    val rule = MutableStateFlow<ShareRule?>(null)
    val accounts = MutableStateFlow<List<ShopAccount>>(emptyList())
    val providers = rules.engineFlow
    val busy = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)
    val saved = MutableStateFlow(false)

    init {
        viewModelScope.launch {
            repo.rule(shopId, memberId).onSuccess { rule.value = it }.onFailure { error.value = it.message }
            repo.accounts(shopId).onSuccess { accounts.value = it }
        }
    }

    fun update(transform: (ShareRule) -> ShareRule) { rule.value = rule.value?.let(transform); saved.value = false }

    fun save(r: ShareRule) = viewModelScope.launch {
        busy.value = true
        error.value = null
        repo.saveRule(shopId, memberId, r).onSuccess { rule.value = it; saved.value = true }.onFailure { error.value = it.message }
        busy.value = false
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MemberRuleScreen(onBack: () -> Unit, vm: MemberRuleViewModel = hiltViewModel()) {
    val rule by vm.rule.collectAsStateWithLifecycle()
    val accounts by vm.accounts.collectAsStateWithLifecycle()
    val engine by vm.providers.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val saved by vm.saved.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    val savedText = stringResource(R.string.saved)
    LaunchedEffect(saved) { if (saved) snackbar.showSnackbar(savedText) }

    ScreenScaffold(title = vm.name.ifBlank { stringResource(R.string.member_rule) }, onBack = onBack, snackbar = snackbar) { padding ->
        val r = rule
        if (r == null) {
            Column(Modifier.padding(padding).padding(16.dp)) { error?.let { ErrorBanner(it) } ?: CenteredLoading() }
            return@ScreenScaffold
        }
        // Text fields keep raw input; validated on save.
        var min by remember(r.minAmount == null) { mutableStateOf(r.minAmount.orEmpty()) }
        var max by remember(r.maxAmount == null) { mutableStateOf(r.maxAmount.orEmpty()) }
        var smsPhone by remember { mutableStateOf(r.smsPhone.orEmpty()) }
        var email by remember { mutableStateOf(r.email.orEmpty()) }
        var quietOn by remember { mutableStateOf(r.quietHours != null) }
        var qStart by remember { mutableStateOf(r.quietHours?.start ?: "22:00") }
        var qEnd by remember { mutableStateOf(r.quietHours?.end ?: "06:00") }

        val invalidAmount = stringResource(R.string.invalid_amount)
        val invalidTime = stringResource(R.string.invalid_time)
        val minErr = if (min.isNotBlank() && Money.normalize(min) == null) invalidAmount else null
        val maxErr = if (max.isNotBlank() && Money.normalize(max) == null) invalidAmount else null
        val rangeErr = run {
            val a = Money.normalize(min)?.toBigDecimal(); val b = Money.normalize(max)?.toBigDecimal()
            if (a != null && b != null && a > b) stringResource(R.string.min_gt_max) else null
        }
        val quietErr = quietOn && (!HHMM.matches(qStart) || !HHMM.matches(qEnd))

        Column(
            Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            SectionCard {
                SwitchRow(stringResource(R.string.rule_enabled), r.enabled) { on -> vm.update { it.copy(enabled = on) } }
            }
            SectionCard(title = stringResource(R.string.rule_directions)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("CREDIT" to R.string.filter_in, "DEBIT" to R.string.filter_out).forEach { (d, label) ->
                        FilterChip(
                            selected = d in r.directions,
                            onClick = { vm.update { it.copy(directions = if (d in it.directions) it.directions - d else it.directions + d) } },
                            label = { Text(stringResource(label)) }
                        )
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextInput(min, { min = it }, stringResource(R.string.rule_min), Modifier.weight(1f), KeyboardType.Decimal, error = minErr ?: rangeErr)
                    TextInput(max, { max = it }, stringResource(R.string.rule_max), Modifier.weight(1f), KeyboardType.Decimal, error = maxErr)
                }
            }
            SectionCard(title = stringResource(R.string.rule_providers)) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    engine?.providers.orEmpty().forEach { p ->
                        FilterChip(
                            selected = p.key in r.providers,
                            onClick = { vm.update { it.copy(providers = if (p.key in it.providers) it.providers - p.key else it.providers + p.key) } },
                            label = { Text(p.shortName) }
                        )
                    }
                }
            }
            if (accounts.isNotEmpty()) SectionCard(title = stringResource(R.string.rule_accounts)) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    accounts.forEach { a ->
                        FilterChip(
                            selected = a.id in r.accountIds,
                            onClick = { vm.update { it.copy(accountIds = if (a.id in it.accountIds) it.accountIds - a.id else it.accountIds + a.id) } },
                            label = { Text(listOfNotNull(a.label ?: a.provider, a.accountSuffix?.let { "…$it" }).joinToString(" ")) }
                        )
                    }
                }
            }
            SectionCard(title = stringResource(R.string.rule_fields)) {
                val f = r.fields
                SwitchRow(stringResource(R.string.field_counterparty), f.showCounterparty) { v -> vm.update { it.copy(fields = it.fields.copy(showCounterparty = v)) } }
                SwitchRow(stringResource(R.string.field_reference), f.showReference) { v -> vm.update { it.copy(fields = it.fields.copy(showReference = v)) } }
                SwitchRow(stringResource(R.string.field_reason), f.showReason) { v -> vm.update { it.copy(fields = it.fields.copy(showReason = v)) } }
                SwitchRow(stringResource(R.string.field_account), f.showAccount) { v -> vm.update { it.copy(fields = it.fields.copy(showAccount = v)) } }
                SwitchRow(stringResource(R.string.field_fee), f.showFee) { v -> vm.update { it.copy(fields = it.fields.copy(showFee = v)) } }
                SwitchRow(stringResource(R.string.field_balance), f.showBalance) { v -> vm.update { it.copy(fields = it.fields.copy(showBalance = v)) } }
            }
            SectionCard(title = stringResource(R.string.rule_channels)) {
                val c = r.channels
                SwitchRow(stringResource(R.string.ch_realtime), c.realtime) { v -> vm.update { it.copy(channels = it.channels.copy(realtime = v)) } }
                SwitchRow(stringResource(R.string.ch_push), c.push) { v -> vm.update { it.copy(channels = it.channels.copy(push = v)) } }
                SwitchRow(stringResource(R.string.ch_sms), c.sms) { v -> vm.update { it.copy(channels = it.channels.copy(sms = v)) } }
                if (c.sms) TextInput(smsPhone, { smsPhone = it }, stringResource(R.string.rule_sms_phone), keyboardType = KeyboardType.Phone)
                SwitchRow(stringResource(R.string.ch_email), c.email) { v -> vm.update { it.copy(channels = it.channels.copy(email = v)) } }
                if (c.email) TextInput(email, { email = it }, stringResource(R.string.rule_email), keyboardType = KeyboardType.Email)
            }
            SectionCard(title = stringResource(R.string.rule_quiet)) {
                SwitchRow(stringResource(R.string.rule_quiet), quietOn) { quietOn = it }
                if (quietOn) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextInput(qStart, { qStart = it }, stringResource(R.string.quiet_start), Modifier.weight(1f), error = if (!HHMM.matches(qStart)) invalidTime else null)
                    TextInput(qEnd, { qEnd = it }, stringResource(R.string.quiet_end), Modifier.weight(1f), error = if (!HHMM.matches(qEnd)) invalidTime else null)
                }
            }
            error?.let { ErrorBanner(it) }
            LoadingButton(
                stringResource(R.string.save), busy, Modifier.fillMaxWidth(),
                enabled = minErr == null && maxErr == null && rangeErr == null && !quietErr
            ) {
                vm.save(
                    r.copy(
                        minAmount = Money.normalize(min),
                        maxAmount = Money.normalize(max),
                        smsPhone = smsPhone.trim().ifBlank { null },
                        email = email.trim().ifBlank { null },
                        quietHours = if (quietOn) QuietHours(qStart, qEnd) else null
                    )
                )
            }
        }
    }
}
