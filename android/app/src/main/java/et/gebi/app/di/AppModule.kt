package et.gebi.app.di

import android.content.Context
import androidx.room.Room
import et.gebi.app.data.db.AppDatabase
import et.gebi.app.data.db.DeviceDeliveryDao
import et.gebi.app.data.db.GatewayJobDao
import et.gebi.app.data.db.OutboxDao
import et.gebi.app.data.db.PendingAckDao
import et.gebi.app.data.db.TransactionDao
import et.gebi.app.data.prefs.SecureStore
import et.gebi.app.data.prefs.SettingsStore
import et.gebi.app.data.remote.ApiClient
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import javax.inject.Inject
import javax.inject.Qualifier
import javax.inject.Singleton

@Qualifier
@Retention(AnnotationRetention.BINARY)
annotation class AppScope

/**
 * In-memory mirror of the server URL / installation id so OkHttp interceptors never block on DataStore.
 * Initialised synchronously once, then kept current by collecting preference changes.
 */
@Singleton
class ServerConfig @Inject constructor(settings: SettingsStore, @AppScope scope: CoroutineScope) {
    @Volatile var serverUrl: String
        private set
    @Volatile var installationId: String
        private set

    init {
        val first = runBlocking { settings.installationId(); settings.snapshot() }
        serverUrl = first.serverUrl
        installationId = first.installationId
        settings.prefs.onEach {
            serverUrl = it.serverUrl
            if (it.installationId.isNotEmpty()) installationId = it.installationId
        }.launchIn(scope)
    }
}

@Module
@InstallIn(SingletonComponent::class)
object AppModule {

    @Provides
    @Singleton
    @AppScope
    fun appScope(): CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @Provides
    @Singleton
    fun json(): Json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        encodeDefaults = true
        explicitNulls = true
        coerceInputValues = true
    }

    @Provides
    @Singleton
    fun database(@ApplicationContext context: Context): AppDatabase =
        Room.databaseBuilder(context, AppDatabase::class.java, "gebi.db")
            .fallbackToDestructiveMigration(dropAllTables = true)
            .build()

    @Provides fun outboxDao(db: AppDatabase): OutboxDao = db.outboxDao()
    @Provides fun transactionDao(db: AppDatabase): TransactionDao = db.transactionDao()
    @Provides fun deviceDeliveryDao(db: AppDatabase): DeviceDeliveryDao = db.deviceDeliveryDao()
    @Provides fun pendingAckDao(db: AppDatabase): PendingAckDao = db.pendingAckDao()
    @Provides fun gatewayJobDao(db: AppDatabase): GatewayJobDao = db.gatewayJobDao()

    @Provides
    @Singleton
    fun apiClient(json: Json, secureStore: SecureStore, serverConfig: ServerConfig): ApiClient =
        ApiClient(
            json = json,
            secureStore = secureStore,
            serverUrlProvider = { serverConfig.serverUrl },
            installationIdProvider = { serverConfig.installationId }
        )
}
