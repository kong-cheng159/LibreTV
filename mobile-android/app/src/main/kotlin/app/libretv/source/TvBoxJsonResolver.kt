package app.libretv.source

import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.Serializable
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okio.Buffer

@Serializable
data class TvBoxJsonResolverConfig(val name: String, val endpoint: String)

sealed interface TvBoxResolveResult {
    data class Ok(val url: String, val kind: MediaKind, val headers: Map<String, String>) : TvBoxResolveResult
    data class Err(val kind: FailureKind) : TvBoxResolveResult
}

fun parseTvBoxJsonResolvers(root: JsonObject): List<TvBoxJsonResolverConfig> {
    val entries = root["parses"] as? JsonArray ?: return emptyList()
    return entries.mapNotNull { element ->
        val entry = element as? JsonObject ?: return@mapNotNull null
        if (entry.text("type") != "1") return@mapNotNull null
        val endpoint = entry.text("url")?.trim().orEmpty()
        val name = entry.text("name")?.trim().orEmpty()
        if (name.isEmpty() || resolverEndpoint(endpoint, "https://example.invalid/video.mp4") == null) {
            return@mapNotNull null
        }
        TvBoxJsonResolverConfig(name.take(100), endpoint)
    }.distinctBy { it.endpoint }.take(32)
}

/** Calls a configured JSON endpoint for ordinary media delivery. No webpage or script execution. */
class TvBoxJsonResolver(private val transport: TextTransport = ResolverTransport()) {
    fun resolve(
        config: TvBoxJsonResolverConfig,
        mediaUrl: String,
        allowCleartext: Boolean = false,
    ): TvBoxResolveResult {
        val input = safeHttpUrl(mediaUrl) ?: return TvBoxResolveResult.Err(FailureKind.MISSING_MEDIA)
        val endpoint = resolverEndpoint(config.endpoint, input.toString())
            ?: return TvBoxResolveResult.Err(FailureKind.UNSUPPORTED_FORMAT)
        if (!allowCleartext && (!endpoint.isHttps || !input.isHttps)) {
            return TvBoxResolveResult.Err(FailureKind.HTTP_REJECTED)
        }
        val result = transport.get(
            endpoint.toString(),
            SourcePolicy.cmsRequestHeaders(),
            setOf(endpoint.host),
        )
        result.failure?.let { return TvBoxResolveResult.Err(it) }
        if (result.code !in 200..299) return TvBoxResolveResult.Err(FailureKind.HTTP_REJECTED)
        return parseTvBoxResolverResponse(result.body, allowCleartext)
    }
}

internal fun parseTvBoxResolverResponse(body: String, allowCleartext: Boolean = false): TvBoxResolveResult {
    if (body.length > MAX_BODY_BYTES) return TvBoxResolveResult.Err(FailureKind.UNSUPPORTED_FORMAT)
    val root = parseJsonObject(body) ?: return TvBoxResolveResult.Err(FailureKind.UNSUPPORTED_FORMAT)
    val payload = root["data"] as? JsonObject ?: root
    // Only direct media responses are supported. Require callers to select an authorized endpoint.
    if (listOf(root, payload).any { item ->
            (item.text("code")?.toIntOrNull() ?: 0) >= 400 ||
                (item.text("parse")?.lowercase() ?: "0") !in setOf("0", "false", "") ||
                (item.text("jx")?.lowercase() ?: "0") !in setOf("0", "false", "") ||
                item["drm"].let { it != null && it != JsonNull }
        }
    ) return TvBoxResolveResult.Err(FailureKind.UNSUPPORTED_FORMAT)

    val media = safeHttpUrl(payload.text("url") ?: root.text("url").orEmpty())
        ?: return TvBoxResolveResult.Err(FailureKind.MISSING_MEDIA)
    if (!allowCleartext && !media.isHttps) return TvBoxResolveResult.Err(FailureKind.HTTP_REJECTED)
    val hint = (payload.text("format") ?: payload.text("mimeType") ?: root.text("format"))
        .orEmpty().substringBefore(';').trim().lowercase()
    val extension = media.pathSegments.lastOrNull().orEmpty().substringAfterLast('.', "").lowercase()
    val kind = when {
        extension in setOf("html", "htm") -> return TvBoxResolveResult.Err(FailureKind.UNSUPPORTED_FORMAT)
        extension == "m3u8" || hint in HLS_FORMATS -> MediaKind.HLS
        extension == "mp4" || hint == "video/mp4" -> MediaKind.MP4
        extension in MEDIA_EXTENSIONS || hint in MEDIA_MIME_TYPES -> MediaKind.OTHER
        else -> return TvBoxResolveResult.Err(FailureKind.UNSUPPORTED_FORMAT)
    }
    val headers = sequenceOf(payload["header"], payload["headers"], root["header"], root["headers"])
        .mapNotNull { value ->
            value as? JsonObject ?: (value as? JsonPrimitive)?.contentOrNull?.let(::parseJsonObject)
        }.firstOrNull()?.entries.orEmpty().mapNotNull { (key, value) ->
            // These request hints are safe to forward when the media host redirects.
            val name = when (key.lowercase()) {
                "user-agent" -> "User-Agent"
                "accept" -> "Accept"
                else -> return@mapNotNull null
            }
            val text = value.text()?.takeIf { it.length <= 1024 && it.all { c -> c in ' '..'~' } }
                ?: return@mapNotNull null
            name to text
        }.toMap()
    return TvBoxResolveResult.Ok(media.toString(), kind, headers)
}

private fun resolverEndpoint(raw: String, mediaUrl: String): HttpUrl? {
    if (raw.length > 4096) return null
    val template = raw.replace("{url}", SLOT).replace("%s", SLOT)
    val endpoint = safeHttpUrl(template) ?: return null
    // Accept placeholders only as an entire URL query value, never in the host or path.
    if (SLOT in endpoint.host || SLOT in endpoint.encodedPath) return null
    val pairs = (0 until endpoint.querySize).map {
        endpoint.queryParameterName(it) to endpoint.queryParameterValue(it)
    }
    val placeholders = pairs.filter { it.second == SLOT }
    if (placeholders.size > 1 || (SLOT in template && placeholders.size != 1)) return null
    val key = placeholders.firstOrNull()?.first ?: "url"
    if (pairs.count { it.first == key } > 1) return null
    return endpoint.newBuilder().setQueryParameter(key, mediaUrl).build()
}

private fun safeHttpUrl(raw: String): HttpUrl? = raw.trim().takeIf { it.length <= 8192 }
    ?.toHttpUrlOrNull()
    ?.takeIf { it.username.isEmpty() && it.password.isEmpty() }
    ?.newBuilder()?.fragment(null)?.build()

private fun parseJsonObject(value: String): JsonObject? =
    runCatching { Json.parseToJsonElement(value) as? JsonObject }.getOrNull()

private fun JsonElement?.text(): String? = (this as? JsonPrimitive)?.contentOrNull
private fun JsonObject.text(key: String): String? = this[key].text()

private const val SLOT = "libretv_resolver_media_url"
private const val MAX_BODY_BYTES = 256L * 1024
private val HLS_FORMATS = setOf("m3u8", "application/x-mpegurl", "application/vnd.apple.mpegurl", "audio/mpegurl")
private val MEDIA_EXTENSIONS = setOf("mkv", "webm", "ts", "m4v", "mov", "mp3", "m4a", "ogg", "aac", "flac", "wav")
private val MEDIA_MIME_TYPES = setOf(
    "video/webm", "video/x-matroska", "video/mp2t", "video/quicktime",
    "audio/mpeg", "audio/mp4", "audio/ogg", "audio/aac", "audio/flac", "audio/wav",
)

private class ResolverTransport : TextTransport {
    private val client = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .callTimeout(SourcePolicy.SOURCE_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        .build()

    override fun get(url: String, headers: Map<String, String>, allowedHosts: Set<String>): FetchResult {
        return try {
            val request = Request.Builder().url(url).apply {
                selectHeaders(url, allowedHosts, headers).forEach { (name, value) -> header(name, value) }
            }.build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) return FetchResult(response.code, "", url, FailureKind.HTTP_REJECTED)
                val body = response.body
                if (body == null || body.contentLength() > MAX_BODY_BYTES) {
                    return FetchResult(response.code, "", url, FailureKind.UNSUPPORTED_FORMAT)
                }
                val bytes = Buffer()
                val stream = body.source()
                while (bytes.size <= MAX_BODY_BYTES) {
                    val read = stream.read(bytes, minOf(8192L, MAX_BODY_BYTES + 1 - bytes.size))
                    if (read < 0L) return FetchResult(response.code, bytes.readUtf8(), url, null)
                }
                FetchResult(response.code, "", url, FailureKind.UNSUPPORTED_FORMAT)
            }
        } catch (_: InterruptedIOException) {
            FetchResult(0, "", url, FailureKind.TIMEOUT)
        } catch (_: java.io.IOException) {
            FetchResult(0, "", url, FailureKind.UNREACHABLE)
        }
    }
}
