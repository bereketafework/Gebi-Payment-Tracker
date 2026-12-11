package et.gebi.app.ui.shops

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import et.gebi.app.R
import et.gebi.app.data.remote.Member
import et.gebi.app.data.remote.Shop
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.realtime.RealtimeClient
import et.gebi.app.ui.components.EmptyState
import et.gebi.app.ui.components.ErrorBanner
import et.gebi.app.ui.components.Pill
import et.gebi.app.ui.components.TextInput
import et.gebi.app.ui.components.roleLabel
import et.gebi.app.ui.theme.GebiTheme
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class ShopsViewModel @Inject constructor(private val repo: ShopRepository, realtime: RealtimeClient) : ViewModel() {
    val shops: StateFlow<List<Shop>> = repo.shops
    val invitations = MutableStateFlow<List<Member>>(emptyList())
    val busy = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)

    init {
        refresh()
        realtime.events.filter { it == RealtimeClient.EVENT_INVITATIONS }.onEach { refresh() }.launchIn(viewModelScope)
    }

    fun refresh() = viewModelScope.launch {
        error.value = repo.refreshShops().exceptionOrNull()?.message
        repo.invitations().onSuccess { invitations.value = it }
    }

    fun create(name: String, description: String) = act { repo.create(name, description) }
    fun accept(m: Member) = act { repo.accept(m.id) }
    fun decline(m: Member) = act { repo.decline(m.id) }

    private fun act(block: suspend () -> Result<*>) = viewModelScope.launch {
        busy.value = true
        error.value = block().exceptionOrNull()?.message
        busy.value = false
        refresh()
    }
}

@Composable
fun ShopsScreen(onOpenShop: (String) -> Unit, vm: ShopsViewModel = hiltViewModel()) {
    val shops by vm.shops.collectAsStateWithLifecycle()
    val invitations by vm.invitations.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    var creating by remember { mutableStateOf(false) }

    Scaffold(
        floatingActionButton = {
            ExtendedFloatingActionButton(onClick = { creating = true }, icon = { Icon(Icons.Filled.Add, null) }, text = { Text(stringResource(R.string.shop_create)) })
        }
    ) { padding ->
        LazyColumn(
            Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 40.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            item { Text(stringResource(R.string.shops_title), style = MaterialTheme.typography.headlineMedium) }
            error?.let { item { ErrorBanner(it) { vm.refresh() } } }
            if (invitations.isNotEmpty()) {
                item { Text(stringResource(R.string.invitations), style = MaterialTheme.typography.titleMedium) }
                items(invitations, key = { "inv-" + it.id }) { inv ->
                    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer), modifier = Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                stringResource(R.string.invitation_from, inv.shop?.name ?: "—", stringResource(roleLabel(inv.role))),
                                style = MaterialTheme.typography.titleSmall
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(onClick = { vm.accept(inv) }) { Text(stringResource(R.string.accept)) }
                                OutlinedButton(onClick = { vm.decline(inv) }) { Text(stringResource(R.string.decline)) }
                            }
                        }
                    }
                }
            }
            if (shops.isEmpty()) item {
                EmptyState(Icons.Filled.ShoppingCart, stringResource(R.string.onb_no_shops), "")
            }
            items(shops, key = { it.id }) { shop ->
                Card(
                    onClick = { onOpenShop(shop.id) },
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Filled.ShoppingCart, null, tint = MaterialTheme.colorScheme.primary)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(shop.name, style = MaterialTheme.typography.titleMedium)
                            shop.description?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                        }
                        Pill(stringResource(roleLabel(shop.myRole)), GebiTheme.colors.neutralContainer, MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }

    if (creating) {
        var name by remember { mutableStateOf("") }
        var desc by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { creating = false },
            title = { Text(stringResource(R.string.shop_create)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextInput(name, { name = it }, stringResource(R.string.shop_name))
                    TextInput(desc, { desc = it }, stringResource(R.string.shop_description))
                }
            },
            confirmButton = {
                TextButton(enabled = name.isNotBlank(), onClick = { vm.create(name, desc); creating = false }) { Text(stringResource(R.string.save)) }
            },
            dismissButton = { TextButton(onClick = { creating = false }) { Text(stringResource(R.string.cancel)) } }
        )
    }
}
