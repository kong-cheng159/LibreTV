package app.libretv.source

import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

class OkHttpTransport(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .callTimeout(SourcePolicy.SOURCE_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        .connectTimeout(SourcePolicy.SOURCE_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        .readTimeout(SourcePolicy.SOURCE_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        .build(),
) : TextTransport {
    override fun get(url: String, headers: Map<String, String>, allowedHosts: Set<String>): FetchResult {
        var current = url
        repeat(MAX_HOPS) {
            val builder = Request.Builder().url(current)
            selectHeaders(current, allowedHosts, headers).forEach { (key, value) ->
                builder.header(key, value)
            }
            val response = try {
                client.newCall(builder.build()).execute()
            } catch (error: Exception) {
                val timedOut = error.javaClass.simpleName.contains("Timeout") ||
                    (error.message ?: "").contains("timeout", ignoreCase = true)
                val kind = if (timedOut) FailureKind.TIMEOUT else FailureKind.UNREACHABLE
                return FetchResult(0, "", current, kind)
            }
            response.use { result ->
                if (result.code in REDIRECTS) {
                    val location = result.header("Location")
                        ?: return FetchResult(result.code, "", current, FailureKind.HTTP_REJECTED)
                    current = resolveMediaUrl(current, location)
                        ?: return FetchResult(result.code, "", current, FailureKind.HTTP_REJECTED)
                    return@use
                }
                val body = result.body?.string().orEmpty()
                val failure = if (result.code in 200..299) null else classifyHttp(result.code)
                return FetchResult(result.code, body, current, failure)
            }
        }
        return FetchResult(0, "", current, FailureKind.UNREACHABLE)
    }

    private companion object {
        const val MAX_HOPS = 5
        val REDIRECTS = setOf(301, 302, 303, 307, 308)
    }
}
