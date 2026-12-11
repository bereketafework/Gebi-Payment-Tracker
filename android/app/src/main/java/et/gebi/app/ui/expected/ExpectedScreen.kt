package et.gebi.app.ui.expected

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import et.gebi.app.R
import et.gebi.app.core.Money
import et.gebi.app.core.Times
import et.gebi.app.data.db.TransactionDao
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.ExpectedPayment
import et.gebi.app.data.remote.Shop
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.data.repo.VerificationRepository
import et.gebi.app.ui.components.ChoiceField
import et.gebi.app.ui.components.EmptyState
import et.gebi.app.ui.components.ErrorBanner
import et.gebi.app.ui.components.LoadingButton
import et.gebi.app.ui.components.TextInput
import et.gebi.app.ui.theme.GebiTheme
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import javax.inject.Inject

/** A request the cashier is watching: OPEN → big "waiting", MATCHED → big PAID. */
data class Watched(val payment: ExpectedPayment, val payer: String? = null)

@HiltViewModel
class ExpectedViewModel @Inject constructor(
    private val repo: VerificationRepository,
    private val shops: ShopRepository,
    private val settings: SettingsStore,
    private val txDao: TransactionDao
) : ViewModel() {
    val shopList: StateFlow<List<Shop>> = shops.shops
    val shopId: StateFlow<String?> = settings.prefs.map { it.selectedShopId }.stateIn(viewModelScope, SharingStarted.Eagerly, null)
    val open = MutableStateFlow<List<ExpectedPayment>>(emptyList())
    val watched = MutableStateFlow<Watched?>(null)
    val busy = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)

    init {
        viewModelScope.launch { shops.refreshShops(); refresh() }
        // Realtime match → flip the big card to PAID immediately.
        repo.matched.onEach { m -> onMatched(m) }.launchIn(viewModelScope)
        // Backup polling while waiting (push/realtime may be unavailable).
        viewModelScope.launch {
            while (isActive) {
                delay(8_000)
                if (watched.value?.payment?.status == "OPEN") refresh()
            }
        }
    }

    fun selectShop(id: String) = viewModelScope.launch { settings.setSelectedShopId(id); refresh() }

    fun refresh() = viewModelScope.launch {
        val shop = shopId.value ?: return@launch
        repo.expected(shop, null).onSuccess { list ->
            open.value = list.filter { it.status == "OPEN" }
            val w = watched.value ?: return@onSuccess
            list.firstOrNull { it.id == w.payment.id }?.let { latest ->
                if (latest.status == "MATCHED" && w.payment.status != "MATCHED") onMatched(latest)
                else if (latest.status != w.payment.status) watched.value = w.copy(payment = latest)
            }
        }.onFailure { error.value = it.message }
    }

    private suspend fun onMatched(m: ExpectedPayment) {
        val w = watched.value
        if (w != null && w.payment.id != m.id) return
        val payer = m.matchedTransactionId?.let { txDao.getByServerId(it)?.counterparty }
        watched.value = Watched(m.copy(status = "MATCHED"), payer)
        open.value = open.value.filterNot { it.id == m.id }
    }

    fun create(amount: String, tolerance: String, note: String, minutes: String) = viewModelScope.launch {
        val shop = shopId.value ?: return@launch
        busy.value = true
        error.value = null
        repo.createExpected(shop, amount, tolerance.ifBlank { null }, null, note, minutes.toIntOrNull())
            .onSuccess { watched.value = Watched(it); refresh() }
            .onFailure { error.value = it.message }
        busy.value = false
    }

    fun watch(p: ExpectedPayment) { watched.value = Watched(p) }

    fun cancel(p: ExpectedPayment) = viewModelScope.launch {
        val shop = shopId.value ?: return@launch
        repo.cancelExpected(shop, p.id).onSuccess {
            if (watched.value?.payment?.id == p.id) watched.value = null
            refresh()
        }.onFailure { error.value = it.message }
    }

    fun clearWatched() { watched.value = null }
}

@Composable
fun ExpectedScreen(vm: ExpectedViewModel = hiltViewModel()) {
    val shops by vm.shopList.collectAsStateWithLifecycle()
    val shopId by vm.shopId.collectAsStateWithLifecycle()
    val open by vm.open.collectAsStateWithLifecycle()
    val watched by vm.watched.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()

    var amount by rememberSaveable { mutableStateOf("") }
    var tolerance by rememberSaveable { mutableStateOf("") }
    var note by rememberSaveable { mutableStateOf("") }
    var minutes by rememberSaveable { mutableStateOf("30") }
    LaunchedEffect(shops) { if (shopId == null) shops.firstOrNull()?.let { vm.selectShop(it.id) } }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp).padding(top = 28.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(stringResource(R.string.expected_title), style = MaterialTheme.typography.headlineMedium)
        if (shops.isEmpty()) {
            EmptyState(Icons.Filled.CheckCircle, stringResource(R.string.expected_need_shop), "")
            return@Column
        }
        if (shops.size > 1) ChoiceField(stringResource(R.string.d_shop), shops.map { it.id to it.name }, shopId) { vm.selectShop(it) }

        val w = watched
        if (w != null) {
            BigStatusCard(w, onCancel = { vm.cancel(w.payment) }, onNew = { vm.clearWatched(); amount = "" })
        } else {
            OutlinedTextField(
                value = amount,
                onValueChange = { v -> amount = v.filter { it.isDigit() || it == '.' || it == ',' } },
                label = { Text(stringResource(R.string.expected_amount)) },
                textStyle = TextStyle(fontSize = 34.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextInput(tolerance, { tolerance = it }, stringResource(R.string.expected_tolerance), Modifier.weight(1f), keyboardType = KeyboardType.Decimal)
                TextInput(minutes, { minutes = it.filter(Char::isDigit) }, stringResource(R.string.expected_minutes), Modifier.weight(1f), keyboardType = KeyboardType.Number)
            }
            TextInput(note, { note = it }, stringResource(R.string.expected_note))
            LoadingButton(stringResource(R.string.expected_start), busy, Modifier.fillMaxWidth(), enabled = Money.normalize(amount) != null) {
                vm.create(amount, tolerance, note, minutes)
            }
        }
        error?.let { ErrorBanner(it) { vm.refresh() } }

        Text(stringResource(R.string.expected_open), style = MaterialTheme.typography.titleMedium)
        if (open.isEmpty()) Text(stringResource(R.string.expected_none), color = MaterialTheme.colorScheme.onSurfaceVariant)
        open.forEach { p ->
            Card(onClick = { vm.watch(p) }, colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer), modifier = Modifier.fillMaxWidth()) {
                Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(Money.format(p.amount) + " ETB", style = MaterialTheme.typography.titleMedium)
                        Text(
                            listOfNotNull(p.note, p.expiresAt?.let { stringResource(R.string.expected_expires, Times.format(Times.parseIso(it), false)) })
                                .joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    TextButton(onClick = { vm.cancel(p) }) { Text(stringResource(R.string.expected_cancel)) }
                }
            }
        }
    }
}

@Composable
private fun BigStatusCard(w: Watched, onCancel: () -> Unit, onNew: () -> Unit) {
    val c = GebiTheme.colors
    val paid = w.payment.status == "MATCHED"
    val closed = !paid && w.payment.status != "OPEN"
    val pulse by rememberInfiniteTransition(label = "pulse").animateFloat(
        initialValue = 0.55f, targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "alpha"
    )
    Card(
        colors = CardDefaults.cardColors(containerColor = if (paid) c.success else MaterialTheme.colorScheme.primaryContainer),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (paid) {
                Icon(Icons.Filled.CheckCircle, null, Modifier.size(88.dp), tint = Color.White)
                Text(stringResource(R.string.expected_paid), style = TextStyle(fontSize = 56.sp, fontWeight = FontWeight.Black), color = Color.White)
                Text(Money.format(w.payment.amount) + " ETB", style = MaterialTheme.typography.headlineSmall, color = Color.White)
                w.payer?.let { Text(stringResource(R.string.expected_paid_by, it), color = Color.White) }
                TextButton(onClick = onNew) { Text(stringResource(R.string.expected_new_sale), color = Color.White) }
            } else {
                if (!closed) CircularProgressIndicator(Modifier.size(48.dp).alpha(pulse))
                Text(
                    stringResource(R.string.expected_waiting_for, Money.format(w.payment.amount)),
                    style = MaterialTheme.typography.headlineMedium,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.alpha(if (closed) 1f else pulse)
                )
                w.payment.note?.let { Text(it) }
                if (closed) Text(w.payment.status, color = c.warning)
                w.payment.expiresAt?.let { Text(stringResource(R.string.expected_expires, Times.format(Times.parseIso(it), false)), style = MaterialTheme.typography.bodySmall) }
                TextButton(onClick = if (closed) onNew else onCancel) {
                    Text(stringResource(if (closed) R.string.expected_new_sale else R.string.expected_cancel))
                }
            }
        }
    }
}
