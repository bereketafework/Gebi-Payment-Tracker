package et.gebi.app.ui

import androidx.appcompat.app.AppCompatDelegate
import androidx.core.os.LocaleListCompat
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import et.gebi.app.data.prefs.AppPrefs
import et.gebi.app.data.prefs.SecureStore
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.repo.SessionRepository
import et.gebi.app.data.repo.ShopRepository
import et.gebi.app.realtime.ConnectionState
import et.gebi.app.realtime.RealtimeClient
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/** A navigation request coming from a notification tap. */
sealed interface DeepLink {
    data class Transaction(val localId: Long) : DeepLink
    data class Route(val route: String) : DeepLink
}

@HiltViewModel
class AppViewModel @Inject constructor(
    private val session: SessionRepository,
    private val settings: SettingsStore,
    private val secure: SecureStore,
    private val shops: ShopRepository,
    realtime: RealtimeClient
) : ViewModel() {

    val loggedIn: StateFlow<Boolean> = session.loggedIn
    val prefs: StateFlow<AppPrefs?> = settings.prefs.stateIn(viewModelScope, SharingStarted.Eagerly, null)
    val connection: StateFlow<ConnectionState> = realtime.state

    private val _locked = MutableStateFlow(true)
    val locked: StateFlow<Boolean> = _locked.asStateFlow()

    private val _deepLink = MutableStateFlow<DeepLink?>(null)
    val deepLink: StateFlow<DeepLink?> = _deepLink.asStateFlow()

    init {
        viewModelScope.launch {
            val p = settings.prefs.first()
            _locked.value = p.appLockEnabled && secure.hasPin()
            if (session.loggedIn.value) shops.refreshShops()
        }
    }

    fun openDeepLink(link: DeepLink?) { _deepLink.value = link }
    fun consumeDeepLink() { _deepLink.value = null }

    /** Called when the app goes to the background: re-lock if app lock is on. */
    fun onBackgrounded() {
        val p = prefs.value ?: return
        if (p.appLockEnabled && secure.hasPin()) _locked.value = true
    }

    fun tryPin(pin: String): Boolean {
        val ok = secure.verifyPin(pin)
        if (ok) _locked.value = false
        return ok
    }

    fun unlockWithBiometric() { _locked.value = false }

    fun completeOnboarding() = viewModelScope.launch { settings.setOnboardingDone(true) }

    companion object {
        /** Applies the per-app language (""/system, "en", "am") via AppCompat. */
        fun applyLanguage(tag: String) {
            AppCompatDelegate.setApplicationLocales(
                if (tag.isBlank()) LocaleListCompat.getEmptyLocaleList() else LocaleListCompat.forLanguageTags(tag)
            )
        }

        fun currentLanguage(): String = AppCompatDelegate.getApplicationLocales().toLanguageTags().substringBefore('-')
    }
}
