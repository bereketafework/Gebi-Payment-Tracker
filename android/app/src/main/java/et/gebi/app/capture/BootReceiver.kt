package et.gebi.app.capture

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.work.WorkScheduler
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import javax.inject.Inject

/** After reboot / app update: re-assert periodic work and immediately reconcile SMS missed while off. */
@AndroidEntryPoint
class BootReceiver : BroadcastReceiver() {
    @Inject lateinit var scheduler: WorkScheduler
    @Inject lateinit var settings: SettingsStore

    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            try {
                val prefs = settings.snapshot()
                scheduler.schedulePeriodic(prefs.captureEnabled)
                if (prefs.captureEnabled) scheduler.reconcileNow()
                scheduler.heartbeatNow()
            } finally {
                pending.finish()
            }
        }
    }
}
