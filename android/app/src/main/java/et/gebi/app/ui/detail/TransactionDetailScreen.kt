package et.gebi.app.ui.detail

import android.content.Intent
import android.net.Uri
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
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import et.gebi.app.R
import et.gebi.app.core.Money
import et.gebi.app.core.PaymentShare
import et.gebi.app.core.Times
import et.gebi.app.data.db.DeviceDeliveryDao
import et.gebi.app.data.db.DeviceDeliveryEntity
import et.gebi.app.data.db.TransactionEntity
import et.gebi.app.data.prefs.SecureStore
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.Delivery
import et.gebi.app.data.remote.VerificationSummary
import et.gebi.app.data.repo.TransactionRepository
import et.gebi.app.data.repo.VerificationRepository
import et.gebi.app.notifications.Notifier
import et.gebi.app.parser.RulesRepository
import et.gebi.app.parser.model.TxFlags
import et.gebi.app.realtime.RealtimeClient
import et.gebi.app.ui.AppViewModel
import et.gebi.app.ui.components.AmountText
import et.gebi.app.ui.components.CenteredLoading
import et.gebi.app.ui.components.ErrorBanner
import et.gebi.app.ui.components.FlagPills
import et.gebi.app.ui.components.InfoRow
import et.gebi.app.ui.components.LoadingButton
import et.gebi.app.ui.components.ScreenScaffold
import et.gebi.app.ui.components.SectionCard
import et.gebi.app.ui.components.SpoofWarning
import et.gebi.app.ui.components.Pill
import et.gebi.app.ui.components.VerificationBadge
import et.gebi.app.ui.components.checkLabel
import et.gebi.app.ui.theme.GebiTheme
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class TransactionDetailViewModel @Inject constructor(
    savedState: SavedStateHandle,
    private val transactions: TransactionRepository,
    private val deviceDeliveries: DeviceDeliveryDao,
    private val realtime: RealtimeClient,
    private val verification: VerificationRepository,
    private val secure: SecureStore,
    private val rules: RulesRepository,
    private val notifier: Notifier,
    settings: SettingsStore
) : ViewModel() {
    private val id: Long = savedState["id"] ?: -1L
    val tx: StateFlow<TransactionEntity?> = transactions.observe(id).stateIn(viewModelScope, SharingStarted.Eagerly, null)
    val ethiopian: StateFlow<Boolean> = settings.prefs.map { it.ethiopianCalendar }.stateIn(viewModelScope, SharingStarted.Eagerly, false)
    val deliveries = MutableStateFlow<List<Delivery>>(emptyList())
    val phoneSms = MutableStateFlow<List<DeviceDeliveryEntity>>(emptyList())
    val busy = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)

    init {
        viewModelScope.launch {
            val e = tx.filterNotNull().first()
            notifier.cancelFor(e)
            // SEEN ack: socket when connected, else HTTP (queued when offline).
            if (!e.seen) {
                val viaSocket = e.origin == TransactionEntity.ORIGIN_REMOTE && e.serverId != null &&
                    realtime.ackSeen(e.deliveryId, if (e.deliveryId == null) e.serverId else null)
                if (viaSocket) transactions.markSeenLocal(e.id) else transactions.markSeen(e)
            }
            e.clientId?.let { phoneSms.value = deviceDeliveries.forTransaction(it) }
            loadDetail(e)
        }
    }

    private suspend fun loadDetail(e: TransactionEntity) {
        val shopId = e.shopId ?: return
        val serverId = e.serverId ?: return
        transactions.fetchDetail(shopId, serverId).onSuccess { deliveries.value = it.deliveries.orEmpty() }
    }

    fun verification(e: TransactionEntity): VerificationSummary? = transactions.verificationOf(e)

    fun reverify() = viewModelScope.launch {
        val e = tx.value ?: return@launch
        val shopId = e.shopId ?: return@launch
        val serverId = e.serverId ?: return@launch
        busy.value = true
        error.value = transactions.reverify(shopId, serverId).exceptionOrNull()?.message
        busy.value = false
    }

    fun refresh() = viewModelScope.launch { tx.value?.let { loadDetail(it) } }

    /**
     * Payments that never reached a shop (personal use, or a bank kept on this phone) are checked with the
     * bank from here. Needs an account (the server fetches the receipt) and a bank Gebi can verify.
     */
    fun canVerifyHere(e: TransactionEntity): Boolean =
        e.serverId == null && secure.hasSession &&
            (!e.reference.isNullOrBlank() || !e.receiptUrl.isNullOrBlank()) &&
            rules.engineFlow.value?.providers?.firstOrNull { it.key == e.providerKey }?.verifier != null

    fun verifyHere() = viewModelScope.launch {
        val e = tx.value ?: return@launch
        busy.value = true
        error.value = null
        verification.verifyOwnPayment(e)
            .onSuccess { r ->
                transactions.saveLocalVerification(e.id, r)
                if (r.status != "VERIFIED" && r.checks.isEmpty()) error.value = r.error
            }
            .onFailure { error.value = it.message }
        busy.value = false
    }
}

@Composable
fun TransactionDetailScreen(onBack: () -> Unit, vm: TransactionDetailViewModel = hiltViewModel()) {
    val tx by vm.tx.collectAsStateWithLifecycle()
    val deliveries by vm.deliveries.collectAsStateWithLifecycle()
    val phoneSms by vm.phoneSms.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val ethiopian by vm.ethiopian.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val amharic = AppViewModel.currentLanguage() == "am"

    val shareLabels = PaymentShare.Labels(
        received = stringResource(R.string.share_received),
        sent = stringResource(R.string.share_sent),
        airtime = stringResource(R.string.share_airtime),
        from = stringResource(R.string.d_from),
        to = stringResource(R.string.d_to),
        reference = stringResource(R.string.d_reference),
        reason = stringResource(R.string.d_reason),
        verified = stringResource(R.string.share_verified),
        receipt = stringResource(R.string.d_open_receipt),
        footer = stringResource(R.string.share_footer)
    )
    val shareTitle = stringResource(R.string.share_title)

    ScreenScaffold(
        title = stringResource(R.string.detail_title),
        onBack = onBack,
        actions = {
            tx?.let { e ->
                IconButton(onClick = {
                    val text = PaymentShare.text(e, Times.formatMillis(e.occurredAtMillis, ethiopian, amharic), shareLabels)
                    runCatching { context.startActivity(PaymentShare.chooser(text, shareTitle)) }
                }) { Icon(Icons.Filled.Share, stringResource(R.string.share)) }
            }
            IconButton(onClick = { vm.refresh() }) { Icon(Icons.Filled.Refresh, stringResource(R.string.refresh)) }
        }
    ) { padding ->
        val e = tx
        if (e == null) { CenteredLoading(Modifier.padding(padding)); return@ScreenScaffold }
        val v = vm.verification(e)
        val hidden = e.hiddenSet
        val credit = e.direction == "CREDIT"
        Column(
            Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (TxFlags.SPOOF_SUSPECT in e.flagSet) SpoofWarning()
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                AmountText(e.direction, e.amount, e.currency, big = true)
                Text(e.providerName, style = MaterialTheme.typography.titleMedium)
                if (e.type == "AIRTIME") Pill(stringResource(R.string.airtime), GebiTheme.colors.neutralContainer, MaterialTheme.colorScheme.onSurfaceVariant)
                Text(Times.formatMillis(e.occurredAtMillis, ethiopian, amharic), color = MaterialTheme.colorScheme.onSurfaceVariant)
                VerificationBadge(e.verificationStatus)
                FlagPills(e.flagSet)
            }
            error?.let { ErrorBanner(it) }

            SectionCard {
                InfoRow(
                    stringResource(if (e.type == "AIRTIME") R.string.d_airtime_for else if (credit) R.string.d_from else R.string.d_to),
                    e.counterparty,
                    hidden = "counterparty" in hidden
                )
                InfoRow(stringResource(R.string.d_account), e.counterpartyAccount ?: e.accountSuffix?.let { "…$it" }, hidden = "counterpartyAccount" in hidden)
                InfoRow(stringResource(R.string.d_reference), e.reference, hidden = "reference" in hidden)
                InfoRow(stringResource(R.string.d_reason), e.reason, hidden = "reason" in hidden)
                InfoRow(stringResource(R.string.d_fee), e.fee?.let { Money.format(it) + " " + e.currency }, hidden = "fee" in hidden)
                InfoRow(stringResource(R.string.d_balance), e.balance?.let { Money.format(it) + " " + e.currency }, hidden = "balance" in hidden)
                InfoRow(stringResource(R.string.d_shop), e.shopName)
                InfoRow(stringResource(R.string.d_captured_by), e.capturedByName ?: e.sender)
                if (e.origin == TransactionEntity.ORIGIN_CAPTURED) InfoRow(stringResource(R.string.d_upload_state), e.uploadState + (e.lastUploadError?.let { " · $it" } ?: ""))
            }

            SectionCard(title = stringResource(R.string.d_checks)) {
                Row(verticalAlignment = Alignment.CenterVertically) { VerificationBadge(e.verificationStatus) }
                if (v != null) {
                    InfoRow(stringResource(R.string.d_payer), v.payerName)
                    InfoRow(stringResource(R.string.d_receiver), v.receiverName)
                    InfoRow(stringResource(R.string.d_verified_amount), v.verifiedAmount?.let { Money.format(it) })
                    v.checks.forEach { check ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(
                                if (check.ok) Icons.Filled.CheckCircle else Icons.Filled.Close,
                                null,
                                tint = if (check.ok) GebiTheme.colors.success else GebiTheme.colors.danger
                            )
                            Spacer(Modifier.width(8.dp))
                            Column {
                                Text(checkLabel(check.name))
                                check.detail?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                            }
                        }
                    }
                    v.sourceUrl?.let { url ->
                        OutlinedButton(onClick = { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } }) {
                            Text(stringResource(R.string.d_open_receipt))
                        }
                    }
                }
                if (e.serverId != null && e.shopId != null) {
                    LoadingButton(stringResource(R.string.d_reverify), busy, Modifier.fillMaxWidth()) { vm.reverify() }
                } else if (vm.canVerifyHere(e)) {
                    if (v == null) Text(stringResource(R.string.d_verify_here_hint), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    LoadingButton(stringResource(if (v == null) R.string.d_verify_here else R.string.d_reverify), busy, Modifier.fillMaxWidth()) { vm.verifyHere() }
                }
            }

            if (deliveries.isNotEmpty()) SectionCard(title = stringResource(R.string.d_deliveries)) {
                deliveries.forEach { d ->
                    InfoRow(d.channel, listOfNotNull(d.status, d.provider, d.error).joinToString(" · "))
                }
            }
            if (phoneSms.isNotEmpty()) SectionCard(title = stringResource(R.string.d_sms_fallback)) {
                phoneSms.forEach { d -> InfoRow(d.phone, d.status + (d.error?.let { " · $it" } ?: "")) }
            }
            if (e.rawBody != null) SectionCard(title = stringResource(R.string.d_raw_sms)) {
                Text(e.sender.orEmpty(), style = MaterialTheme.typography.labelMedium)
                Text(e.rawBody, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
            }
            e.receiptUrl?.let { url ->
                OutlinedButton(onClick = { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } }, modifier = Modifier.fillMaxWidth()) {
                    Text(stringResource(R.string.d_open_receipt))
                }
            }
        }
    }
}
