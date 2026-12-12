package et.gebi.app.ui.feed

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import et.gebi.app.R
import et.gebi.app.core.EAT
import et.gebi.app.core.Money
import et.gebi.app.data.db.TransactionEntity
import et.gebi.app.data.prefs.AppPrefs
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.Shop
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.data.repo.TransactionRepository
import et.gebi.app.notifications.Notifier
import et.gebi.app.realtime.ConnectionState
import et.gebi.app.realtime.RealtimeClient
import et.gebi.app.ui.AppViewModel
import et.gebi.app.ui.components.ChoiceField
import et.gebi.app.ui.components.EmptyState
import et.gebi.app.ui.components.ErrorBanner
import et.gebi.app.ui.components.TransactionRow
import et.gebi.app.ui.theme.GebiTheme
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate
import javax.inject.Inject

data class DayTotals(val credit: BigDecimal, val debit: BigDecimal)

@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class FeedViewModel @Inject constructor(
    private val transactions: TransactionRepository,
    private val shops: ShopRepository,
    private val settings: SettingsStore,
    private val notifier: Notifier,
    realtime: RealtimeClient
) : ViewModel() {
    val direction = MutableStateFlow<String?>(null)
    val prefs: StateFlow<AppPrefs?> = settings.prefs.stateIn(viewModelScope, SharingStarted.Eagerly, null)
    val shopList: StateFlow<List<Shop>> = shops.shops

    private val shopFilter = MutableStateFlow<String?>(null)
    val selectedShop: StateFlow<String?> = shopFilter

    val items: StateFlow<List<TransactionEntity>> = combine(shopFilter, direction) { s, d -> s to d }
        .flatMapLatest { (s, d) -> transactions.observeFeed(s, d) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    val refreshing = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)
    val invitationCount = MutableStateFlow(0)

    init {
        refresh()
        realtime.events.filter { it == RealtimeClient.EVENT_INVITATIONS }.onEach { loadInvitations() }.launchIn(viewModelScope)
    }

    fun setShop(id: String?) { shopFilter.value = id }

    /**
     * The feed has been on screen for a moment: what it lists has been seen. Clears the payment
     * notifications (and so the launcher badge count) and tells the server, which stops escalating.
     */
    suspend fun onSeenOnScreen() {
        delay(SEEN_AFTER_MS)
        notifier.cancelPaymentNotifications()
        transactions.markAllSeen()
    }

    fun refresh() = viewModelScope.launch {
        refreshing.value = true
        error.value = transactions.syncFeed().exceptionOrNull()?.message
        shops.refreshShops()
        loadInvitations()
        refreshing.value = false
    }

    private suspend fun loadInvitations() {
        shops.invitations().onSuccess { invitationCount.value = it.size }
    }

    fun totals(list: List<TransactionEntity>, today: LocalDate): DayTotals {
        var credit = BigDecimal.ZERO
        var debit = BigDecimal.ZERO
        list.forEach { t ->
            if (Instant.ofEpochMilli(t.occurredAtMillis).atZone(EAT).toLocalDate() != today) return@forEach
            if ("SPOOF_SUSPECT" in t.flagSet) return@forEach
            val a = t.amount.toBigDecimalOrNull() ?: return@forEach
            if (t.direction == "CREDIT") credit += a else debit += a
        }
        return DayTotals(credit, debit)
    }

    companion object {
        /** Long enough to notice which rows are new (bold) before they turn normal. */
        const val SEEN_AFTER_MS = 2_000L
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FeedScreen(
    onOpen: (Long) -> Unit,
    onOpenInvitations: () -> Unit,
    connection: StateFlow<ConnectionState>,
    vm: FeedViewModel = hiltViewModel()
) {
    val items by vm.items.collectAsStateWithLifecycle()
    val direction by vm.direction.collectAsStateWithLifecycle()
    val refreshing by vm.refreshing.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val prefs by vm.prefs.collectAsStateWithLifecycle()
    val shops by vm.shopList.collectAsStateWithLifecycle()
    val selectedShop by vm.selectedShop.collectAsStateWithLifecycle()
    val invitations by vm.invitationCount.collectAsStateWithLifecycle()
    val conn by connection.collectAsStateWithLifecycle()
    val ethiopian = prefs?.ethiopianCalendar == true
    val amharic = AppViewModel.currentLanguage() == "am"
    val totals = vm.totals(items, LocalDate.now(EAT))

    // While the feed is in front of the user (resumed), new and unseen payments count as seen.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val resumed by lifecycle.currentStateFlow.collectAsState()
    val newest = items.firstOrNull()?.id
    val unseenCount = items.count { !it.seen }
    LaunchedEffect(resumed.isAtLeast(Lifecycle.State.RESUMED), newest, unseenCount) {
        if (resumed.isAtLeast(Lifecycle.State.RESUMED)) vm.onSeenOnScreen()
    }

    PullToRefreshBox(isRefreshing = refreshing, onRefresh = { vm.refresh() }, modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            item {
                Row(
                    Modifier.fillMaxWidth().padding(top = 28.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(stringResource(R.string.tab_feed), style = MaterialTheme.typography.headlineMedium, modifier = Modifier.weight(1f))
                    ConnectionPill(conn)
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    TotalCard(stringResource(R.string.today_in), "+" + Money.format(totals.credit), GebiTheme.colors.credit, Modifier.weight(1f))
                    TotalCard(stringResource(R.string.today_out), "−" + Money.format(totals.debit), GebiTheme.colors.debit, Modifier.weight(1f))
                }
            }
            if (invitations > 0) item {
                Card(
                    onClick = onOpenInvitations,
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Filled.Notifications, null)
                        Spacer(Modifier.width(10.dp))
                        Text(stringResource(R.string.invitations_banner, invitations), fontWeight = FontWeight.SemiBold)
                    }
                }
            }
            item {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (shops.size > 1) {
                        ChoiceField(
                            label = stringResource(R.string.d_shop),
                            options = listOf("" to stringResource(R.string.all_shops)) + shops.map { it.id to it.name },
                            selected = selectedShop ?: ""
                        ) { vm.setShop(it.ifEmpty { null }) }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(selected = direction == null, onClick = { vm.direction.value = null }, label = { Text(stringResource(R.string.filter_all)) })
                        FilterChip(selected = direction == "CREDIT", onClick = { vm.direction.value = "CREDIT" }, label = { Text(stringResource(R.string.filter_in)) })
                        FilterChip(selected = direction == "DEBIT", onClick = { vm.direction.value = "DEBIT" }, label = { Text(stringResource(R.string.filter_out)) })
                    }
                }
            }
            error?.let { msg -> item { ErrorBanner(msg) { vm.refresh() } } }
            if (items.isEmpty()) item {
                EmptyState(Icons.Filled.Home, stringResource(R.string.feed_empty_title), stringResource(R.string.feed_empty_desc))
            }
            items(items, key = { it.id }) { tx ->
                TransactionRow(tx, ethiopian, amharic) { onOpen(tx.id) }
            }
        }
    }
}

@Composable
private fun ConnectionPill(state: ConnectionState) {
    val c = GebiTheme.colors
    val (label, color) = when (state) {
        ConnectionState.CONNECTED -> stringResource(R.string.conn_live) to c.success
        ConnectionState.CONNECTING -> stringResource(R.string.conn_connecting) to c.warning
        ConnectionState.DISCONNECTED -> stringResource(R.string.conn_offline) to MaterialTheme.colorScheme.onSurfaceVariant
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Surface(Modifier.size(9.dp), shape = CircleShape, color = color) {}
        Spacer(Modifier.width(6.dp))
        Text(label, style = MaterialTheme.typography.labelMedium, color = color)
    }
}

@Composable
private fun TotalCard(label: String, value: String, color: androidx.compose.ui.graphics.Color, modifier: Modifier) {
    Card(modifier, colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer)) {
        Column(Modifier.padding(14.dp)) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text("$value ETB", style = MaterialTheme.typography.titleLarge, color = color, maxLines = 1)
        }
    }
}
