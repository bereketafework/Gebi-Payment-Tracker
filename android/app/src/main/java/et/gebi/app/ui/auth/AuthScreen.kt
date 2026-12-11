package et.gebi.app.ui.auth

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import et.gebi.app.R
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.ServerUrls
import et.gebi.app.data.repo.SessionRepository
import et.gebi.app.ui.components.ErrorBanner
import et.gebi.app.ui.components.LoadingButton
import et.gebi.app.ui.components.TextInput
import et.gebi.app.ui.theme.Emerald
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class AuthViewModel @Inject constructor(
    private val session: SessionRepository,
    private val settings: SettingsStore
) : ViewModel() {
    val serverUrl: StateFlow<String> = settings.prefs.map { it.serverUrl }.stateIn(viewModelScope, SharingStarted.Eagerly, "")
    val busy = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)

    fun setServer(url: String) = viewModelScope.launch { settings.setServerUrl(ServerUrls.normalize(url)) }

    fun login(identifier: String, password: String) = run { session.login(identifier, password) }

    fun register(name: String, phone: String, password: String, email: String, username: String) = run {
        if (password.length < 8) Result.failure<et.gebi.app.data.remote.User>(IllegalArgumentException("Password must be at least 8 characters"))
        else session.register(name, phone, password, email, username)
    }

    private fun run(block: suspend () -> Result<*>) {
        if (busy.value) return
        viewModelScope.launch {
            busy.value = true
            error.value = null
            block().onFailure { error.value = it.message }
            busy.value = false
        }
    }
}

@Composable
fun AuthScreen(vm: AuthViewModel = hiltViewModel()) {
    val busy by vm.busy.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val server by vm.serverUrl.collectAsStateWithLifecycle()
    var registerMode by remember { mutableStateOf(false) }
    var editServer by remember { mutableStateOf(false) }
    var serverDraft by remember(server) { mutableStateOf(server) }
    var identifier by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }

    Box(
        Modifier
            .fillMaxSize()
            .background(Brush.verticalGradient(listOf(Emerald, MaterialTheme.colorScheme.background), endY = 900f))
    ) {
        Column(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                IconButton(onClick = { editServer = !editServer }) {
                    Icon(Icons.Filled.Settings, contentDescription = stringResource(R.string.server_label), tint = MaterialTheme.colorScheme.onPrimary)
                }
            }
            Box(
                Modifier.size(72.dp).background(MaterialTheme.colorScheme.onPrimary, RoundedCornerShape(20.dp)).align(Alignment.CenterHorizontally),
                contentAlignment = Alignment.Center
            ) { Icon(Icons.Filled.Lock, null, tint = Emerald, modifier = Modifier.size(36.dp)) }
            Text(
                stringResource(R.string.app_name),
                style = MaterialTheme.typography.headlineMedium,
                color = MaterialTheme.colorScheme.onPrimary,
                modifier = Modifier.fillMaxWidth(),
                textAlign = TextAlign.Center
            )
            Text(
                stringResource(R.string.auth_welcome),
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onPrimary,
                modifier = Modifier.fillMaxWidth(),
                textAlign = TextAlign.Center
            )
            Text(
                stringResource(R.string.auth_subtitle),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.85f),
                modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp),
                textAlign = TextAlign.Center
            )

            AnimatedVisibility(editServer) {
                Column(
                    Modifier.background(MaterialTheme.colorScheme.surfaceContainer, MaterialTheme.shapes.medium).padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    TextInput(serverDraft, { serverDraft = it }, stringResource(R.string.s_server), keyboardType = KeyboardType.Uri)
                    TextButton(onClick = { vm.setServer(serverDraft); editServer = false }, modifier = Modifier.align(Alignment.End)) {
                        Text(stringResource(R.string.save))
                    }
                }
            }

            Column(
                Modifier.background(MaterialTheme.colorScheme.surfaceContainer, MaterialTheme.shapes.large).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    stringResource(if (registerMode) R.string.register else R.string.login),
                    style = MaterialTheme.typography.titleLarge
                )
                if (registerMode) {
                    TextInput(name, { name = it }, stringResource(R.string.full_name))
                    TextInput(phone, { phone = it }, stringResource(R.string.phone_label), keyboardType = KeyboardType.Phone)
                    TextInput(email, { email = it }, stringResource(R.string.email_optional), keyboardType = KeyboardType.Email)
                    TextInput(username, { username = it }, stringResource(R.string.username_optional))
                } else {
                    TextInput(identifier, { identifier = it }, stringResource(R.string.identifier_label))
                }
                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    label = { Text(stringResource(R.string.password_label)) },
                    singleLine = true,
                    supportingText = if (registerMode) ({ Text(stringResource(R.string.password_rule)) }) else null,
                    visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    trailingIcon = {
                        TextButton(onClick = { showPassword = !showPassword }) { Text(if (showPassword) "🙈" else "👁") }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    shape = MaterialTheme.shapes.small
                )
                error?.let { ErrorBanner(it) }
                LoadingButton(
                    text = stringResource(if (registerMode) R.string.register else R.string.login),
                    loading = busy,
                    enabled = if (registerMode) name.isNotBlank() && phone.isNotBlank() && password.isNotBlank()
                    else identifier.isNotBlank() && password.isNotBlank(),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (registerMode) vm.register(name, phone, password, email, username) else vm.login(identifier, password)
                }
                TextButton(onClick = { registerMode = !registerMode }, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                    Text(stringResource(if (registerMode) R.string.have_account else R.string.no_account))
                }
                Text(
                    server,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.fillMaxWidth(),
                    textAlign = TextAlign.Center
                )
            }
        }
    }
}
