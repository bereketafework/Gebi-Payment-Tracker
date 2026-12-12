package et.gebi.app.ui.verify

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import et.gebi.app.R
import et.gebi.app.core.Money
import et.gebi.app.core.Times
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.VerificationProvider
import et.gebi.app.data.remote.VerificationResult
import et.gebi.app.data.repo.VerificationRepository
import et.gebi.app.ui.components.ChoiceField
import et.gebi.app.ui.components.checkLabel
import et.gebi.app.ui.components.ErrorBanner
import et.gebi.app.ui.components.InfoRow
import et.gebi.app.ui.components.LoadingButton
import et.gebi.app.ui.components.SectionCard
import et.gebi.app.ui.components.TextInput
import et.gebi.app.ui.components.VerificationBadge
import et.gebi.app.ui.components.verificationLabel
import et.gebi.app.ui.theme.GebiTheme
import androidx.activity.compose.rememberLauncherForActivityResult
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class VerifyViewModel @Inject constructor(
    private val repo: VerificationRepository,
    private val settings: SettingsStore
) : ViewModel() {
    val providers = MutableStateFlow<List<VerificationProvider>>(emptyList())
    val result = MutableStateFlow<VerificationResult?>(null)
    val busy = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)

    init { loadProviders() }

    fun loadProviders() = viewModelScope.launch {
        repo.providers().onSuccess { providers.value = it }.onFailure { error.value = it.message }
    }

    fun verify(provider: String?, input: String, account: String, phone: String, expected: String) = viewModelScope.launch {
        busy.value = true
        error.value = null
        result.value = null
        val shopId = settings.snapshot().selectedShopId
        repo.verify(provider, input, account, phone, shopId, expected)
            .onSuccess { result.value = it }
            .onFailure { error.value = it.message }
        busy.value = false
    }
}

@Composable
fun VerifyScreen(vm: VerifyViewModel = hiltViewModel()) {
    val providers by vm.providers.collectAsStateWithLifecycle()
    val result by vm.result.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()

    var provider by rememberSaveable { mutableStateOf("") }
    var input by rememberSaveable { mutableStateOf("") }
    var account by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var expected by rememberSaveable { mutableStateOf("") }
    val selected = providers.firstOrNull { it.id == provider }
    val scanPrompt = stringResource(R.string.scan_prompt)

    val scanner = rememberLauncherForActivityResult(ScanContract()) { r ->
        r.contents?.let { input = it.trim() }
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp).padding(top = 28.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(stringResource(R.string.verify_title), style = MaterialTheme.typography.headlineMedium)
        Text(stringResource(R.string.verify_desc), color = MaterialTheme.colorScheme.onSurfaceVariant)

        val geo = stringResource(R.string.provider_geo)
        val beta = stringResource(R.string.provider_beta)
        val off = stringResource(R.string.provider_disabled)
        ChoiceField(
            label = stringResource(R.string.verify_provider),
            options = listOf("" to stringResource(R.string.verify_auto)) + providers.map { p ->
                p.id to p.name + when (p.status) {
                    "GEO_RESTRICTED" -> " · $geo"
                    "BETA" -> " · $beta"
                    "DISABLED" -> " · $off"
                    else -> ""
                }
            },
            selected = provider
        ) { provider = it }

        TextInput(
            input, { input = it }, stringResource(R.string.verify_input),
            trailing = {
                IconButton(onClick = {
                    scanner.launch(
                        ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setPrompt(scanPrompt).setBeepEnabled(true).setOrientationLocked(true)
                    )
                }) { Icon(painterResource(R.drawable.ic_qr), stringResource(R.string.verify_scan)) }
            }
        )
        selected?.inputHint?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        if (selected == null || selected.requiresAccount) {
            TextInput(
                account, { v -> account = v.filter { it.isDigit() }.take(selected?.accountDigits ?: 13) },
                stringResource(R.string.verify_account) + (selected?.accountDigits?.let { " ($it)" } ?: ""),
                keyboardType = KeyboardType.Number
            )
        }
        if (selected?.requiresPhone == true) {
            TextInput(phone, { phone = it }, stringResource(R.string.verify_phone), keyboardType = KeyboardType.Phone)
        }
        TextInput(expected, { expected = it }, stringResource(R.string.verify_expected), keyboardType = KeyboardType.Decimal)
        error?.let { ErrorBanner(it) }
        LoadingButton(stringResource(R.string.verify_button), busy, Modifier.fillMaxWidth(), enabled = input.isNotBlank()) {
            vm.verify(provider.ifEmpty { null }, input, account, phone, expected)
        }
        result?.let { ResultCard(it) }
    }
}

@Composable
private fun ResultCard(r: VerificationResult) {
    val c = GebiTheme.colors
    val ok = r.status == "VERIFIED"
    val bad = r.status == "MISMATCH" || r.status == "NOT_FOUND"
    Card(
        colors = CardDefaults.cardColors(containerColor = if (ok) c.successContainer else if (bad) c.dangerContainer else c.warningContainer),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    if (ok) Icons.Filled.CheckCircle else if (bad) Icons.Filled.Close else Icons.Filled.Warning,
                    null,
                    Modifier.size(36.dp),
                    tint = if (ok) c.success else if (bad) c.danger else c.warning
                )
                Spacer(Modifier.width(10.dp))
                Column {
                    Text(
                        stringResource(if (ok) R.string.verify_result_ok else R.string.verify_result_bad),
                        style = MaterialTheme.typography.titleLarge
                    )
                    Text(stringResource(verificationLabel(r.status)), style = MaterialTheme.typography.bodyMedium)
                }
            }
            r.amount?.let { Text(Money.format(it) + " " + (r.currency ?: "ETB"), style = MaterialTheme.typography.headlineSmall) }
            InfoRow(stringResource(R.string.d_reference), r.reference)
            InfoRow(stringResource(R.string.d_payer), listOfNotNull(r.payerName, r.payerAccount).joinToString(" · ").ifEmpty { null })
            InfoRow(stringResource(R.string.d_receiver), listOfNotNull(r.receiverName, r.receiverAccount).joinToString(" · ").ifEmpty { null })
            InfoRow(stringResource(R.string.d_time), r.date?.let { Times.format(Times.parseIso(it), false) })
            InfoRow(stringResource(R.string.d_reason), r.reason)
            r.error?.let { Text(it, color = c.danger) }
            if (r.checks.isNotEmpty()) SectionCard {
                r.checks.forEach { check ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(if (check.ok) Icons.Filled.CheckCircle else Icons.Filled.Close, null, tint = if (check.ok) c.success else c.danger)
                        Spacer(Modifier.width(8.dp))
                        Text(checkLabel(check.name) + (check.detail?.let { " — $it" } ?: ""), style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            VerificationBadge(r.status)
        }
    }
}
