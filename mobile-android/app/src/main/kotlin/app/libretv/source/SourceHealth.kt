package app.libretv.source

import app.libretv.data.StoredSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import kotlin.system.measureTimeMillis

data class SourceHealth(val sourceId: String, val ok: Boolean, val latencyMs: Long, val statusCode: Int? = null, val message: String? = null)

suspend fun probeSource(source: StoredSource, client: OkHttpClient = OkHttpClient()): SourceHealth = withContext(Dispatchers.IO) {
    var code: Int? = null
    var message: String? = null
    var elapsed = 0L
    val ok = try {
        elapsed = measureTimeMillis {
            client.newCall(Request.Builder().url(source.apiUrl).head().build()).execute().use { response ->
                code = response.code
                if (!response.isSuccessful) message = "HTTP ${response.code}"
            }
        }
        message == null
    } catch (error: Exception) {
        message = error.message ?: "连接失败"
        false
    }
    SourceHealth(source.sourceId, ok, elapsed, code, message)
}
