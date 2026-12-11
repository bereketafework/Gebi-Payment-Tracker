package et.gebi.app.data.repo

import et.gebi.app.data.db.AppDatabase
import et.gebi.app.data.prefs.SecureStore
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.ApiClient
import et.gebi.app.data.remote.AuthResponse
import et.gebi.app.data.remote.LoginRequest
import et.gebi.app.data.remote.PasswordChangeRequest
import et.gebi.app.data.remote.RefreshRequest
import et.gebi.app.data.remote.RegisterRequest
import et.gebi.app.data.remote.User
import et.gebi.app.di.AppScope
import et.gebi.app.core.PhoneNumbers
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import javax.inject.Inject
import javax.inject.Singleton

/** Authentication state, profile and logout (contract §4.1). */
@Singleton
class SessionRepository @Inject constructor(
    private val api: ApiClient,
    private val secure: SecureStore,
    private val settings: SettingsStore,
    private val db: AppDatabase,
    private val json: Json,
    @AppScope scope: CoroutineScope
) {
    private val _loggedIn = MutableStateFlow(secure.hasSession)
    val loggedIn: StateFlow<Boolean> = _loggedIn

    val user: Flow<User?> = settings.prefs.map { p ->
        p.userJson?.let { runCatching { json.decodeFromString(User.serializer(), it) }.getOrNull() }
    }

    init {
        // Refresh token rejected / reused → the server revoked the token family; drop local session.
        api.sessionExpired.onEach { clearLocal() }.launchIn(scope)
    }

    suspend fun currentUser(): User? =
        settings.snapshot().userJson?.let { runCatching { json.decodeFromString(User.serializer(), it) }.getOrNull() }

    suspend fun login(identifier: String, password: String): Result<User> {
        val id = identifier.trim().let { PhoneNumbers.normalize(it) ?: it }
        return api.call { login(LoginRequest(id, password)) }.map { onAuthenticated(it) }
    }

    suspend fun register(fullName: String, phone: String, password: String, email: String?, username: String?): Result<User> {
        val normalized = PhoneNumbers.normalize(phone)
            ?: return Result.failure(IllegalArgumentException("Enter a valid Ethiopian phone number (e.g. 0911 22 33 44)"))
        return api.call {
            register(
                RegisterRequest(
                    fullName = fullName.trim(),
                    phone = normalized,
                    password = password,
                    email = email?.trim()?.ifBlank { null },
                    username = username?.trim()?.ifBlank { null }
                )
            )
        }.map { onAuthenticated(it) }
    }

    private suspend fun onAuthenticated(resp: AuthResponse): User {
        val previous = currentUser()
        secure.saveTokens(resp.tokens.accessToken, resp.tokens.refreshToken)
        if (previous != null && previous.id != resp.user.id) {
            // A different account on this phone: never show the previous user's ledger.
            withContext(Dispatchers.IO) { db.clearAllTables() }
            settings.clearSession()
        }
        settings.setUserJson(json.encodeToString(User.serializer(), resp.user))
        _loggedIn.value = true
        return resp.user
    }

    suspend fun refreshMe(): Result<User> = api.call { me() }.onSuccess {
        settings.setUserJson(json.encodeToString(User.serializer(), it))
    }

    suspend fun updateProfile(fullName: String?, email: String?, username: String?, locale: String?): Result<User> {
        val body = buildJsonObject {
            fullName?.let { put("fullName", it.trim()) }
            email?.let { put("email", it.trim()) }
            username?.let { put("username", it.trim()) }
            locale?.let { put("locale", it) }
        }
        return api.call { updateMe(body) }.onSuccess { settings.setUserJson(json.encodeToString(User.serializer(), it)) }
    }

    suspend fun changePassword(current: String, new: String): Result<Unit> =
        api.callUnit { changePassword(PasswordChangeRequest(current, new)) }

    /** Revokes the refresh token server-side (best effort) and wipes local account data. */
    suspend fun logout() = withContext(NonCancellable) {
        secure.refreshToken?.let { rt -> api.callUnit { logout(RefreshRequest(rt)) } }
        clearLocal()
    }

    private suspend fun clearLocal() {
        secure.clearTokens()
        settings.clearSession()
        withContext(Dispatchers.IO) { db.transactionDao().clearRemote() }
        _loggedIn.value = false
    }
}
