package et.gebi.app.data.remote

import android.util.Log
import et.gebi.app.BuildConfig
import et.gebi.app.data.prefs.SecureStore
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.serializer
import okhttp3.Authenticator
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.ResponseBody
import okhttp3.Route
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Converter
import retrofit2.HttpException
import retrofit2.Retrofit
import java.io.IOException
import java.lang.reflect.Type
import java.util.concurrent.TimeUnit

/** Retrofit converter backed by kotlinx.serialization (no extra converter artifact needed). */
class KotlinxConverterFactory(private val json: Json) : Converter.Factory() {
    private val media = "application/json; charset=utf-8".toMediaType()

    override fun responseBodyConverter(type: Type, annotations: Array<out Annotation>, retrofit: Retrofit): Converter<ResponseBody, *> {
        @Suppress("UNCHECKED_CAST")
        val serializer = json.serializersModule.serializer(type) as KSerializer<Any?>
        return Converter<ResponseBody, Any?> { body -> body.use { json.decodeFromString(serializer, it.string()) } }
    }

    override fun requestBodyConverter(
        type: Type,
        parameterAnnotations: Array<out Annotation>,
        methodAnnotations: Array<out Annotation>,
        retrofit: Retrofit
    ): Converter<*, RequestBody> {
        @Suppress("UNCHECKED_CAST")
        val serializer = json.serializersModule.serializer(type) as KSerializer<Any?>
        return Converter<Any?, RequestBody> { value -> json.encodeToString(serializer, value).toRequestBody(media) }
    }
}

/** Typed API failure (server error envelope or transport problem). */
class ApiException(
    val code: String,
    override val message: String,
    val httpStatus: Int? = null,
    cause: Throwable? = null
) : Exception(message, cause) {
    val isNetwork: Boolean get() = code == NETWORK
    val isRetryable: Boolean get() = isNetwork || (httpStatus != null && (httpStatus >= 500 || httpStatus == 429 || httpStatus == 408))

    companion object {
        const val NETWORK = "NETWORK"
    }
}

/** Server base URL helpers: user enters `https://host`, API lives at `https://host/api/v1/`. */
object ServerUrls {
    fun normalize(raw: String): String {
        var u = raw.trim().trimEnd('/')
        if (!u.startsWith("http://") && !u.startsWith("https://")) u = "https://$u"
        return u.removeSuffix("/api/v1")
    }

    fun api(base: String): String = normalize(base) + "/api/v1/"
    fun socket(base: String): String = normalize(base) + "/rt"

    /** Resolves a possibly relative URL (e.g. APK download path) against the server. */
    fun resolve(base: String, url: String): String =
        if (url.startsWith("http://") || url.startsWith("https://")) url else normalize(base) + "/" + url.trimStart('/')
}

/**
 * Builds and caches the Retrofit API for the current server URL, attaches bearer tokens, and refreshes
 * rotating refresh tokens on 401 (single-flight). A failed refresh emits [sessionExpired].
 */
class ApiClient(
    private val json: Json,
    private val secureStore: SecureStore,
    private val serverUrlProvider: () -> String,
    private val installationIdProvider: () -> String
) {
    private val _sessionExpired = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val sessionExpired: SharedFlow<Unit> = _sessionExpired

    private val refreshLock = Any()

    private val baseClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .addInterceptor(clientHeaders())
        .apply {
            if (BuildConfig.DEBUG) addInterceptor(HttpLoggingInterceptor { Log.d("HTTP", it) }.setLevel(HttpLoggingInterceptor.Level.BASIC))
        }
        .build()

    /** Client used for authenticated API calls. Also used by Socket.IO and downloads. */
    val okHttp: OkHttpClient = baseClient.newBuilder()
        .addInterceptor(bearer())
        .authenticator(TokenAuthenticator())
        .build()

    @Volatile private var cached: Pair<String, GebiApi>? = null

    fun api(): GebiApi {
        val base = ServerUrls.api(serverUrlProvider())
        cached?.let { if (it.first == base) return it.second }
        synchronized(this) {
            cached?.let { if (it.first == base) return it.second }
            val api = Retrofit.Builder()
                .baseUrl(base)
                .client(okHttp)
                .addConverterFactory(KotlinxConverterFactory(json))
                .build()
                .create(GebiApi::class.java)
            cached = base to api
            return api
        }
    }

    private fun clientHeaders() = Interceptor { chain ->
        chain.proceed(
            chain.request().newBuilder()
                .header("X-Client", "android/${BuildConfig.VERSION_NAME} (versionCode ${BuildConfig.VERSION_CODE})")
                .header("X-Installation-Id", installationIdProvider())
                .header("Accept", "application/json")
                .build()
        )
    }

    private fun bearer() = Interceptor { chain ->
        val req = chain.request()
        val path = req.url.encodedPath
        val token = secureStore.accessToken
        if (token == null || path.endsWith("/auth/login") || path.endsWith("/auth/register") || path.endsWith("/auth/refresh")) {
            chain.proceed(req)
        } else {
            chain.proceed(req.newBuilder().header("Authorization", "Bearer $token").build())
        }
    }

    private inner class TokenAuthenticator : Authenticator {
        override fun authenticate(route: Route?, response: Response): Request? {
            val sent = response.request.header("Authorization")?.removePrefix("Bearer ") ?: return null
            if (priorCount(response) >= 2) return null
            synchronized(refreshLock) {
                val current = secureStore.accessToken
                if (current != null && current != sent) {
                    return response.request.newBuilder().header("Authorization", "Bearer $current").build()
                }
                val fresh = refreshBlocking() ?: return null
                return response.request.newBuilder().header("Authorization", "Bearer ${fresh.accessToken}").build()
            }
        }

        private fun priorCount(response: Response): Int {
            var r: Response? = response.priorResponse
            var n = 1
            while (r != null) { n++; r = r.priorResponse }
            return n
        }
    }

    /**
     * Rotates the refresh token. Returns new tokens, or null. A 400/401 from the server means the refresh
     * token is invalid or was reused (token-family revocation) → local session is cleared.
     */
    fun refreshBlocking(): Tokens? {
        val refresh = secureStore.refreshToken ?: return null
        val body = json.encodeToString(RefreshRequest.serializer(), RefreshRequest(refresh))
            .toRequestBody("application/json; charset=utf-8".toMediaType())
        val req = Request.Builder().url(ServerUrls.api(serverUrlProvider()) + "auth/refresh").post(body).build()
        return try {
            baseClient.newCall(req).execute().use { resp ->
                when {
                    resp.isSuccessful -> {
                        val tokens = json.decodeFromString(TokensResponse.serializer(), resp.body!!.string()).tokens
                        secureStore.saveTokens(tokens.accessToken, tokens.refreshToken)
                        tokens
                    }
                    resp.code == 400 || resp.code == 401 || resp.code == 403 -> {
                        secureStore.clearTokens()
                        _sessionExpired.tryEmit(Unit)
                        null
                    }
                    else -> null
                }
            }
        } catch (e: IOException) {
            null
        }
    }

    /** Maps any throwable from a Retrofit call to an [ApiException] with the server's error message. */
    fun toApiException(t: Throwable): ApiException = when (t) {
        is ApiException -> t
        is HttpException -> {
            val raw = runCatching { t.response()?.errorBody()?.string() }.getOrNull()
            val parsed = raw?.let { runCatching { json.decodeFromString(ApiErrorBody.serializer(), it) }.getOrNull() }
            ApiException(
                code = parsed?.error?.code ?: "HTTP_${t.code()}",
                message = parsed?.error?.message?.takeIf { it.isNotBlank() } ?: "Server error (${t.code()})",
                httpStatus = t.code(),
                cause = t
            )
        }
        is IOException -> ApiException(ApiException.NETWORK, "Cannot reach the server. Check your connection.", null, t)
        is kotlinx.serialization.SerializationException -> ApiException("BAD_RESPONSE", "Unexpected server response", null, t)
        else -> ApiException("INTERNAL", t.message ?: t.javaClass.simpleName, null, t)
    }

    /** Runs an API call and returns a [Result] whose failure is always an [ApiException]. */
    suspend fun <T> call(block: suspend GebiApi.() -> T): Result<T> = try {
        Result.success(api().block())
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (t: Throwable) {
        Result.failure(toApiException(t))
    }

    /** For `Response<Unit>` endpoints: success on 2xx, otherwise an [ApiException]. */
    suspend fun callUnit(block: suspend GebiApi.() -> retrofit2.Response<Unit>): Result<Unit> = call {
        val r = block()
        if (!r.isSuccessful) throw HttpException(r)
    }
}
