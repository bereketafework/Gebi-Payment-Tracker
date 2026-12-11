package et.gebi.app.update

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import et.gebi.app.BuildConfig
import et.gebi.app.data.remote.ApiClient
import et.gebi.app.data.remote.AppRelease
import et.gebi.app.data.remote.ServerUrls
import et.gebi.app.di.ServerConfig
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.io.File
import java.security.MessageDigest
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.coroutines.coroutineContext

/**
 * Self-hosted in-app updates: `GET /app/android/latest` → download the APK from the Gebi server →
 * verify SHA-256 → hand it to the system package installer (REQUEST_INSTALL_PACKAGES).
 */
@Singleton
class UpdateRepository @Inject constructor(
    @ApplicationContext private val context: Context,
    private val api: ApiClient,
    private val serverConfig: ServerConfig
) {
    suspend fun latest(): Result<AppRelease?> = api.call {
        val r = latestAndroid()
        if (r.code() == 404 || r.code() == 204) null else r.body()
    }

    fun isNewer(release: AppRelease): Boolean = release.versionCode > BuildConfig.VERSION_CODE

    fun isMandatory(release: AppRelease): Boolean = (release.minSupportedVersionCode ?: 0) > BuildConfig.VERSION_CODE

    /** Downloads and verifies the APK, reporting progress 0..1. Returns the verified file. */
    suspend fun download(release: AppRelease, onProgress: (Float) -> Unit): Result<File> = withContext(Dispatchers.IO) {
        runCatching {
            val dir = File(context.cacheDir, "updates").apply { mkdirs() }
            dir.listFiles()?.forEach { it.delete() }
            val target = File(dir, "gebi-${release.versionCode}.apk")
            val url = ServerUrls.resolve(serverConfig.serverUrl, release.url)
            val digest = MessageDigest.getInstance("SHA-256")
            api.okHttp.newCall(Request.Builder().url(url).build()).execute().use { resp ->
                check(resp.isSuccessful) { "Download failed (${resp.code})" }
                val body = resp.body ?: error("Empty download")
                val total = body.contentLength().takeIf { it > 0 } ?: release.sizeBytes ?: -1L
                body.byteStream().use { input ->
                    target.outputStream().use { out ->
                        val buf = ByteArray(64 * 1024)
                        var read: Int
                        var done = 0L
                        while (input.read(buf).also { read = it } >= 0) {
                            coroutineContext.ensureActive()
                            out.write(buf, 0, read)
                            digest.update(buf, 0, read)
                            done += read
                            if (total > 0) onProgress((done.toFloat() / total).coerceIn(0f, 1f))
                        }
                    }
                }
            }
            val actual = digest.digest().joinToString("") { "%02x".format(it) }
            if (!actual.equals(release.sha256.trim(), ignoreCase = true)) {
                target.delete()
                error("Checksum mismatch – download rejected")
            }
            target
        }
    }

    fun installIntent(apk: File): Intent {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", apk)
        return Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
