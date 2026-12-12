package et.gebi.app.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import et.gebi.app.R
import et.gebi.app.data.prefs.AppPrefs
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.parser.RuleEngine
import et.gebi.app.parser.RulesRepository
import et.gebi.app.parser.model.ProviderRule
import et.gebi.app.ui.components.ScreenScaffold
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/** A bank or wallet from the rule bundle, or "other senders" (RuleEngine.CUSTOM_KEY). */
private data class BankChoice(val key: String, val title: String, val subtitle: String)

@HiltViewModel
class BanksViewModel @Inject constructor(
    private val settings: SettingsStore,
    rules: RulesRepository
) : ViewModel() {
    val prefs: StateFlow<AppPrefs?> = settings.prefs.stateIn(viewModelScope, SharingStarted.Eagerly, null)
    val providers: StateFlow<List<ProviderRule>> = rules.engineFlow.map { it?.providers.orEmpty() }
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    fun setSendAll(all: Boolean, everyKey: Set<String>) = viewModelScope.launch { settings.setUploadAllProviders(all, everyKey) }
    fun toggle(key: String, on: Boolean) = viewModelScope.launch { settings.toggleUploadProvider(key, on) }
    fun select(keys: Set<String>) = viewModelScope.launch { settings.setUploadProviderKeys(keys) }
}

/** Settings → Banks to send: all banks, or only the ones ticked here. The rest stay on this phone. */
@Composable
fun BanksScreen(onBack: () -> Unit, vm: BanksViewModel = hiltViewModel()) {
    val prefs by vm.prefs.collectAsStateWithLifecycle()
    val providers by vm.providers.collectAsStateWithLifecycle()
    val otherTitle = stringResource(R.string.banks_other)
    val otherHint = stringResource(R.string.banks_other_hint)
    val choices = remember(providers, otherTitle, otherHint) {
        providers.map { BankChoice(it.key, it.shortName, it.displayName.takeIf { name -> name != it.shortName }.orEmpty()) } +
            BankChoice(RuleEngine.CUSTOM_KEY, otherTitle, otherHint)
    }
    val everyKey = remember(choices) { choices.map { it.key }.toSet() }
    var query by rememberSaveable { mutableStateOf("") }
    val shown = remember(choices, query) {
        val q = query.trim()
        if (q.isEmpty()) choices else choices.filter { it.title.contains(q, ignoreCase = true) || it.subtitle.contains(q, ignoreCase = true) }
    }
    val p = prefs ?: return
    val selectedCount = p.uploadProviderKeys.count { it in everyKey }
    val muted = MaterialTheme.colorScheme.onSurfaceVariant

    ScreenScaffold(title = stringResource(R.string.s_upload_banks), onBack = onBack) { padding ->
        LazyColumn(
            Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            item {
                Text(stringResource(R.string.banks_intro), style = MaterialTheme.typography.bodyMedium, color = muted, modifier = Modifier.padding(bottom = 8.dp))
            }
            item {
                ModeRow(p.uploadAllProviders, stringResource(R.string.banks_all), stringResource(R.string.banks_all_hint)) { vm.setSendAll(true, everyKey) }
            }
            item {
                ModeRow(!p.uploadAllProviders, stringResource(R.string.banks_some), stringResource(R.string.banks_some_hint)) { vm.setSendAll(false, everyKey) }
            }
            if (!p.uploadAllProviders) {
                if (selectedCount == 0) item {
                    Text(stringResource(R.string.banks_none_warning), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
                }
                item {
                    OutlinedTextField(
                        value = query,
                        onValueChange = { query = it },
                        label = { Text(stringResource(R.string.banks_search)) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp)
                    )
                }
                item {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        TextButton(onClick = { vm.select(everyKey) }) { Text(stringResource(R.string.banks_select_all)) }
                        TextButton(onClick = { vm.select(emptySet()) }) { Text(stringResource(R.string.banks_clear)) }
                        Spacer(Modifier.weight(1f))
                        Text("$selectedCount / ${everyKey.size}", style = MaterialTheme.typography.labelLarge, color = muted)
                    }
                }
                items(shown, key = { it.key }) { c ->
                    BankRow(c, c.key in p.uploadProviderKeys) { on -> vm.toggle(c.key, on) }
                }
            }
            item {
                Text(stringResource(R.string.banks_note), style = MaterialTheme.typography.bodySmall, color = muted, modifier = Modifier.padding(top = 12.dp))
            }
        }
    }
}

@Composable
private fun ModeRow(selected: Boolean, title: String, hint: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().selectable(selected = selected, onClick = onClick, role = Role.RadioButton).padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        RadioButton(selected = selected, onClick = null)
        Column(Modifier.padding(start = 12.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            Text(hint, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun BankRow(choice: BankChoice, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().toggleable(value = checked, onValueChange = onChange, role = Role.Checkbox).padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Checkbox(checked = checked, onCheckedChange = null)
        Column(Modifier.padding(start = 12.dp)) {
            Text(choice.title, style = MaterialTheme.typography.bodyLarge)
            if (choice.subtitle.isNotEmpty()) {
                Text(choice.subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}
