package et.gebi.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import et.gebi.app.notifications.Notifier
import et.gebi.app.ui.AppViewModel
import et.gebi.app.ui.DeepLink
import et.gebi.app.ui.GebiRoot
import et.gebi.app.ui.theme.GebiTheme
import dagger.hilt.android.AndroidEntryPoint

/** Single activity. AppCompatActivity (a FragmentActivity) is needed for BiometricPrompt and per-app locales. */
@AndroidEntryPoint
class MainActivity : AppCompatActivity() {

    private val appViewModel: AppViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        handleIntent(intent)
        setContent {
            val prefs by appViewModel.prefs.collectAsStateWithLifecycle()
            GebiTheme(themeMode = prefs?.themeMode ?: "system") {
                GebiRoot(appViewModel)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations) appViewModel.onBackgrounded()
    }

    private fun handleIntent(intent: Intent?) {
        intent ?: return
        val txId = intent.getLongExtra(Notifier.EXTRA_TX_LOCAL_ID, -1L)
        val route = intent.getStringExtra(Notifier.EXTRA_ROUTE)
        when {
            txId > 0 -> appViewModel.openDeepLink(DeepLink.Transaction(txId))
            route != null -> appViewModel.openDeepLink(DeepLink.Route(route))
        }
        intent.removeExtra(Notifier.EXTRA_TX_LOCAL_ID)
        intent.removeExtra(Notifier.EXTRA_ROUTE)
    }
}
