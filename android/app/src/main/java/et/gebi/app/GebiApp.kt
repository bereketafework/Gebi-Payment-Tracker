package et.gebi.app

import android.app.Application
import androidx.hilt.work.HiltWorkerFactory
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import androidx.work.Configuration
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.repo.DeviceRepository
import et.gebi.app.data.repo.SessionRepository
import et.gebi.app.di.AppScope
import et.gebi.app.notifications.Notifier
import et.gebi.app.parser.RulesRepository
import et.gebi.app.push.PushManager
import et.gebi.app.realtime.RealtimeClient
import et.gebi.app.work.WorkScheduler
import dagger.hilt.android.HiltAndroidApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltAndroidApp
class GebiApp : Application(), Configuration.Provider {

    @Inject lateinit var workerFactory: HiltWorkerFactory
    @Inject lateinit var notifier: Notifier
    @Inject lateinit var push: PushManager
    @Inject lateinit var realtime: RealtimeClient
    @Inject lateinit var scheduler: WorkScheduler
    @Inject lateinit var settings: SettingsStore
    @Inject lateinit var session: SessionRepository
    @Inject lateinit var devices: DeviceRepository
    @Inject lateinit var rules: RulesRepository
    @Inject @AppScope lateinit var scope: CoroutineScope

    override val workManagerConfiguration: Configuration
        get() = Configuration.Builder()
            .setWorkerFactory(workerFactory)
            .setMinimumLoggingLevel(if (BuildConfig.DEBUG) android.util.Log.DEBUG else android.util.Log.WARN)
            .build()

    @Volatile private var foreground = false

    override fun onCreate() {
        super.onCreate()
        notifier.ensureChannels()
        push.initialize()

        scope.launch {
            rules.load()
            if (session.loggedIn.value) {
                devices.register()
                scheduler.schedulePeriodic(settings.snapshot().captureEnabled)
            }
        }

        // Realtime only while the app is visible; background delivery uses FCM + server SMS escalation.
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) {
                foreground = true
                startRealtimeIfWanted()
            }

            override fun onStop(owner: LifecycleOwner) {
                foreground = false
                realtime.stopSoon()
            }
        })
        session.loggedIn.onEach { loggedIn ->
            if (loggedIn) {
                startRealtimeIfWanted()
                devices.register()
                scheduler.schedulePeriodic(settings.snapshot().captureEnabled)
            } else {
                realtime.stop()
            }
        }.launchIn(scope)
    }

    private fun startRealtimeIfWanted() {
        if (!foreground || !session.loggedIn.value) return
        realtime.start()
    }
}
