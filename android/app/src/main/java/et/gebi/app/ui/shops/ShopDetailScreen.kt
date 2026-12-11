package et.gebi.app.ui.shops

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
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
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
import et.gebi.app.data.remote.AccountRequest
import et.gebi.app.data.remote.Member
import et.gebi.app.data.remote.PublicUser
import et.gebi.app.data.remote.Shop
import et.gebi.app.data.remote.ShopAccount
import et.gebi.app.data.repo.SessionRepository
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.domain.ShopDomain
import et.gebi.app.parser.RulesRepository
import et.gebi.app.ui.components.ChoiceField
import et.gebi.app.ui.components.ConfirmDialog
import et.gebi.app.ui.components.ErrorBanner
import et.gebi.app.ui.components.LoadingButton
import et.gebi.app.ui.components.Pill
import et.gebi.app.ui.components.ROLES
import et.gebi.app.ui.components.ScreenScaffold
import et.gebi.app.ui.components.SectionCard
import et.gebi.app.ui.components.SwitchRow
import et.gebi.app.ui.components.TextInput
import et.gebi.app.ui.components.roleLabel
import et.gebi.app.ui.theme.GebiTheme
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class ShopDetailViewModel @Inject constructor(
    savedState: SavedStateHandle,
    private val repo: ShopRepository,
    private val session: SessionRepository,
    rules: RulesRepository
) : ViewModel() {
    val shopId: String = savedState["shopId"] ?: ""
    val shop = MutableStateFlow<Shop?>(null)
    val members = MutableStateFlow<List<Member>>(emptyList())
    val accounts = MutableStateFlow<List<ShopAccount>>(emptyList())
    val searchResults = MutableStateFlow<List<PublicUser>>(emptyList())
    val myUserId = MutableStateFlow<String?>(null)
    val providers = rules.engineFlow
    val busy = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)
    val message = MutableStateFlow<String?>(null)
    private var searchJob: Job? = null

    init { refresh() }

    fun refresh() = viewModelScope.launch {
        myUserId.value = session.currentUser()?.id
        repo.shop(shopId).onSuccess { shop.value = it }.onFailure { error.value = it.message }
        repo.members(shopId).onSuccess { members.value = it }
        repo.accounts(shopId).onSuccess { accounts.value = it }
    }

    val isManager: Boolean get() = ShopDomain.isManagerRole(shop.value?.myRole)

    fun search(q: String) {
        searchJob?.cancel()
        if (q.trim().length < 3) { searchResults.value = emptyList(); return }
        searchJob = viewModelScope.launch {
            delay(350)
            repo.searchUsers(q).onSuccess { searchResults.value = it }.onFailure { error.value = it.message }
        }
    }

    fun invite(user: PublicUser, role: String, onDone: () -> Unit) = act {
        repo.invite(shopId, user.id, role, null).onSuccess { onDone() }
    }

    fun changeRole(m: Member, role: String) = act { repo.changeRole(shopId, m.id, role) }
    fun remove(m: Member) = act { repo.removeMember(shopId, m.id) }
    fun saveDetails(name: String, desc: String) = act { repo.updateDetails(shopId, name, desc) }
    fun saveAccount(id: String?, req: AccountRequest) = act { repo.saveAccount(shopId, id, req) }
    fun deleteAccount(a: ShopAccount) = act { repo.deleteAccount(shopId, a.id) }
    fun deleteShop(onDone: () -> Unit) = act { repo.delete(shopId).onSuccess { onDone() } }

    fun leave(onDone: () -> Unit) = act {
        val me = members.value.firstOrNull { it.user.id == myUserId.value } ?: return@act Result.success(Unit)
        repo.removeMember(shopId, me.id).onSuccess { repo.refreshShops(); onDone() }
    }

    private fun act(block: suspend () -> Result<*>) = viewModelScope.launch {
        busy.value = true
        error.value = block().exceptionOrNull()?.message
        busy.value = false
        refresh()
    }
}

@Composable
fun ShopDetailScreen(
    onBack: () -> Unit,
    onOpenRule: (String, String, String) -> Unit,
    onOpenSettings: (String) -> Unit,
    onOpenDevices: () -> Unit,
    vm: ShopDetailViewModel = hiltViewModel()
) {
    val shop by vm.shop.collectAsStateWithLifecycle()
    val members by vm.members.collectAsStateWithLifecycle()
    val accounts by vm.accounts.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val me by vm.myUserId.collectAsStateWithLifecycle()
    val engine by vm.providers.collectAsStateWithLifecycle()
    val providerOptions = engine?.providers.orEmpty().map { it.key to it.displayName }
    var tab by remember { mutableIntStateOf(0) }
    var menu by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    var confirmLeave by remember { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    val manager = ShopDomain.isManagerRole(shop?.myRole)

    ScreenScaffold(
        title = shop?.name ?: "…",
        onBack = onBack,
        snackbar = snackbar,
        actions = {
            if (manager) IconButton(onClick = { onOpenSettings(vm.shopId) }) { Icon(Icons.Filled.Settings, stringResource(R.string.shop_settings)) }
            IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, null) }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                if (manager) DropdownMenuItem(text = { Text(stringResource(R.string.s_devices)) }, onClick = { menu = false; onOpenDevices() })
                DropdownMenuItem(text = { Text(stringResource(R.string.leave_shop)) }, onClick = { menu = false; confirmLeave = true })
                if (shop?.myRole == "OWNER") DropdownMenuItem(text = { Text(stringResource(R.string.delete_shop)) }, onClick = { menu = false; confirmDelete = true })
            }
        }
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            TabRow(selectedTabIndex = tab) {
                Tab(tab == 0, { tab = 0 }, text = { Text(stringResource(R.string.members)) })
                Tab(tab == 1, { tab = 1 }, text = { Text(stringResource(R.string.accounts)) })
                Tab(tab == 2, { tab = 2 }, text = { Text(stringResource(R.string.shop_details)) })
            }
            Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                error?.let { ErrorBanner(it) { vm.refresh() } }
                when (tab) {
                    0 -> MembersTab(vm, members, me, manager, busy, onOpenRule)
                    1 -> AccountsTab(vm, accounts, manager, providerOptions)
                    2 -> DetailsTab(vm, shop, manager, busy)
                }
            }
        }
    }
    if (confirmDelete) ConfirmDialog(
        stringResource(R.string.delete_shop), stringResource(R.string.delete_shop_confirm), stringResource(R.string.delete),
        onConfirm = { vm.deleteShop(onBack) }, onDismiss = { confirmDelete = false }
    )
    if (confirmLeave) ConfirmDialog(
        stringResource(R.string.leave_shop), shop?.name ?: "", stringResource(R.string.leave_shop),
        onConfirm = { vm.leave(onBack) }, onDismiss = { confirmLeave = false }
    )
}

@Composable
private fun MembersTab(
    vm: ShopDetailViewModel,
    members: List<Member>,
    me: String?,
    manager: Boolean,
    busy: Boolean,
    onOpenRule: (String, String, String) -> Unit
) {
    var inviting by remember { mutableStateOf(false) }
    var roleFor by remember { mutableStateOf<Member?>(null) }
    var removeFor by remember { mutableStateOf<Member?>(null) }
    if (manager) OutlinedButton(onClick = { inviting = true }, modifier = Modifier.fillMaxWidth()) {
        Icon(Icons.Filled.Add, null); Spacer(Modifier.width(6.dp)); Text(stringResource(R.string.invite_member))
    }
    members.forEach { m ->
        SectionCard {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.Person, null, tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(m.user.fullName + if (m.user.id == me) " (" + stringResource(R.string.you) + ")" else "", style = MaterialTheme.typography.titleSmall)
                    Text(listOfNotNull(m.user.username?.let { "@$it" }, m.user.phoneMasked).joinToString(" · "), style = MaterialTheme.typography.bodySmall)
                }
                Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Pill(stringResource(roleLabel(m.role)), GebiTheme.colors.neutralContainer, MaterialTheme.colorScheme.onSurfaceVariant)
                    if (m.status == "INVITED") Pill(stringResource(R.string.status_INVITED), GebiTheme.colors.warningContainer, GebiTheme.colors.warning)
                }
            }
            if (manager) Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(onClick = { onOpenRule(vm.shopId, m.id, m.user.fullName) }) { Text(stringResource(R.string.member_rule)) }
                TextButton(onClick = { roleFor = m }) { Text(stringResource(R.string.role)) }
                if (m.user.id != me) TextButton(onClick = { removeFor = m }) { Text(stringResource(R.string.remove)) }
            }
        }
    }
    if (inviting) InviteDialog(vm, busy) { inviting = false }
    roleFor?.let { m ->
        var role by remember(m.id) { mutableStateOf(m.role) }
        AlertDialog(
            onDismissRequest = { roleFor = null },
            title = { Text(m.user.fullName) },
            text = { ChoiceField(stringResource(R.string.role), ROLES.map { it to stringResource(roleLabel(it)) }, role) { role = it } },
            confirmButton = { TextButton(onClick = { vm.changeRole(m, role); roleFor = null }) { Text(stringResource(R.string.save)) } },
            dismissButton = { TextButton(onClick = { roleFor = null }) { Text(stringResource(R.string.cancel)) } }
        )
    }
    removeFor?.let { m ->
        ConfirmDialog(
            stringResource(R.string.remove_member), stringResource(R.string.remove_member_confirm, m.user.fullName), stringResource(R.string.remove),
            onConfirm = { vm.remove(m) }, onDismiss = { removeFor = null }
        )
    }
}

@Composable
private fun InviteDialog(vm: ShopDetailViewModel, busy: Boolean, onDismiss: () -> Unit) {
    val results by vm.searchResults.collectAsStateWithLifecycle()
    var query by remember { mutableStateOf("") }
    var picked by remember { mutableStateOf<PublicUser?>(null) }
    var role by remember { mutableStateOf("CASHIER") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.invite_member)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                TextInput(query, { query = it; picked = null; vm.search(it) }, stringResource(R.string.search_users_hint))
                results.forEach { u ->
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                        androidx.compose.material3.RadioButton(selected = picked?.id == u.id, onClick = { picked = u })
                        Column {
                            Text(u.fullName)
                            Text(listOfNotNull(u.username?.let { "@$it" }, u.phoneMasked).joinToString(" · "), style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
                ChoiceField(stringResource(R.string.role), ROLES.map { it to stringResource(roleLabel(it)) }, role) { role = it }
            }
        },
        confirmButton = {
            TextButton(enabled = picked != null && !busy, onClick = { picked?.let { vm.invite(it, role, onDismiss) } }) { Text(stringResource(R.string.invite_member)) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } }
    )
}

@Composable
private fun AccountsTab(vm: ShopDetailViewModel, accounts: List<ShopAccount>, manager: Boolean, providers: List<Pair<String, String>>) {
    var editing by remember { mutableStateOf<ShopAccount?>(null) }
    var adding by remember { mutableStateOf(false) }
    if (manager) OutlinedButton(onClick = { adding = true }, modifier = Modifier.fillMaxWidth()) {
        Icon(Icons.Filled.Add, null); Spacer(Modifier.width(6.dp)); Text(stringResource(R.string.account_add))
    }
    if (accounts.isEmpty()) Text(stringResource(R.string.no_accounts), color = MaterialTheme.colorScheme.onSurfaceVariant)
    accounts.forEach { a ->
        SectionCard {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(a.label ?: providers.firstOrNull { it.first == a.provider }?.second ?: a.provider, style = MaterialTheme.typography.titleSmall)
                    Text(
                        listOfNotNull(providers.firstOrNull { it.first == a.provider }?.second, a.accountSuffix?.let { "…$it" }, a.holderName).joinToString(" · "),
                        style = MaterialTheme.typography.bodySmall
                    )
                }
                if (!a.active) Pill("OFF", GebiTheme.colors.neutralContainer, MaterialTheme.colorScheme.onSurfaceVariant)
                if (manager) {
                    IconButton(onClick = { editing = a }) { Icon(Icons.Filled.Edit, stringResource(R.string.edit)) }
                    IconButton(onClick = { vm.deleteAccount(a) }) { Icon(Icons.Filled.Delete, stringResource(R.string.delete)) }
                }
            }
        }
    }
    if (adding || editing != null) {
        val a = editing
        var provider by remember(a) { mutableStateOf(a?.provider ?: providers.firstOrNull()?.first ?: "") }
        var label by remember(a) { mutableStateOf(a?.label.orEmpty()) }
        var suffix by remember(a) { mutableStateOf(a?.accountSuffix.orEmpty()) }
        var holder by remember(a) { mutableStateOf(a?.holderName.orEmpty()) }
        var active by remember(a) { mutableStateOf(a?.active ?: true) }
        val close = { adding = false; editing = null }
        AlertDialog(
            onDismissRequest = close,
            title = { Text(stringResource(if (a == null) R.string.account_add else R.string.edit)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    ChoiceField(stringResource(R.string.d_provider), providers, provider) { provider = it }
                    TextInput(label, { label = it }, stringResource(R.string.account_label))
                    TextInput(suffix, { v -> suffix = v.filter { it.isDigit() }.take(8) }, stringResource(R.string.account_suffix), keyboardType = KeyboardType.Number)
                    TextInput(holder, { holder = it }, stringResource(R.string.account_holder))
                    SwitchRow(stringResource(R.string.account_active), active) { active = it }
                }
            },
            confirmButton = {
                TextButton(enabled = provider.isNotBlank(), onClick = {
                    vm.saveAccount(a?.id, AccountRequest(provider, label.ifBlank { null }, suffix.ifBlank { null }, holder.ifBlank { null }, active))
                    close()
                }) { Text(stringResource(R.string.save)) }
            },
            dismissButton = { TextButton(onClick = close) { Text(stringResource(R.string.cancel)) } }
        )
    }
}

@Composable
private fun DetailsTab(vm: ShopDetailViewModel, shop: Shop?, manager: Boolean, busy: Boolean) {
    var name by remember(shop?.name) { mutableStateOf(shop?.name.orEmpty()) }
    var desc by remember(shop?.description) { mutableStateOf(shop?.description.orEmpty()) }
    TextInput(name, { name = it }, stringResource(R.string.shop_name), enabled = manager)
    TextInput(desc, { desc = it }, stringResource(R.string.shop_description), enabled = manager, singleLine = false, minLines = 2)
    if (manager) LoadingButton(stringResource(R.string.save), busy, Modifier.fillMaxWidth(), enabled = name.isNotBlank()) { vm.saveDetails(name, desc) }
}
