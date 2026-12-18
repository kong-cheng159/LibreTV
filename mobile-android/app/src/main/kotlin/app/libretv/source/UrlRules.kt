package app.libretv.source

import java.net.URI
import java.net.URLEncoder

data class NormalizedUrl(
    val url: String,
    val strippedUserInfo: Boolean,
    val cleartext: Boolean,
)

private val SECRET_QUERY = setOf(
    "token", "key", "sign", "auth", "password", "passwd", "signature", "apikey", "access_token",
)
private val ALWAYS_HEADERS = setOf("user-agent", "accept")

fun hostOf(url: String): String? = try {
    URI(url).host?.takeIf { it.isNotBlank() }?.lowercase()
} catch (_: Exception) {
    null
}

/**
 * 点播 API 地址：只接受 http(s)，去掉结尾空的 ?/# 和斜杠，保留路径与业务查询参数。
 * 用户信息会被去掉，调用方需要告诉用户。
 */
fun normalizeApiUrl(raw: String): NormalizedUrl? {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return null
    val withoutEmptyTail = trimmed.replace(Regex("[?#]+$"), "")
    val uri = try {
        URI(withoutEmptyTail)
    } catch (_: Exception) {
        return null
    }
    val rebuilt = rebuild(uri, uri.rawQuery) ?: return null
    return NormalizedUrl(
        url = rebuilt,
        strippedUserInfo = !uri.userInfo.isNullOrEmpty(),
        cleartext = rebuilt.startsWith("http://"),
    )
}

fun resolveMediaUrl(base: String, raw: String): String? {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return null
    val absolute = when {
        trimmed.startsWith("https://", ignoreCase = true) ||
            trimmed.startsWith("http://", ignoreCase = true) -> trimmed
        trimmed.startsWith("//") -> {
            val scheme = try {
                URI(base).scheme
            } catch (_: Exception) {
                null
            } ?: return null
            "$scheme:$trimmed"
        }
        else -> {
            val resolved = try {
                URI(base).resolve(trimmed)
            } catch (_: Exception) {
                return null
            }
            resolved.toString()
        }
    }
    val uri = try {
        URI(absolute)
    } catch (_: Exception) {
        return null
    }
    val scheme = uri.scheme?.lowercase() ?: return null
    if (scheme != "http" && scheme != "https") return null
    if (uri.host.isNullOrBlank()) return null
    return absolute
}

fun selectHeaders(
    targetUrl: String,
    allowedHosts: Set<String>,
    headers: Map<String, String>,
): Map<String, String> {
    val host = hostOf(targetUrl)
    val allowed = host != null && allowedHosts.any { it.equals(host, ignoreCase = true) }
    if (allowed) return headers
    return headers.filterKeys { it.lowercase() in ALWAYS_HEADERS }
}

fun redactUrl(url: String): String {
    val uri = try {
        URI(url)
    } catch (_: Exception) {
        return ""
    }
    val query = uri.rawQuery?.split("&")?.joinToString("&") { part ->
        val name = part.substringBefore("=").lowercase()
        if (name in SECRET_QUERY) "${part.substringBefore("=")}=<redacted>" else part
    }
    return rebuild(uri, query).orEmpty()
}

fun cmsEndpoint(base: String, params: List<Pair<String, String>>): String {
    val joiner = if ('?' in base) '&' else '?'
    val query = params.joinToString("&") { (key, value) ->
        "$key=${URLEncoder.encode(value, Charsets.UTF_8)}"
    }
    return base + joiner + query
}

private fun rebuild(uri: URI, query: String?): String? {
    val scheme = uri.scheme?.lowercase() ?: return null
    if (scheme != "http" && scheme != "https") return null
    val host = uri.host?.lowercase()?.takeIf { it.isNotBlank() } ?: return null
    var path = uri.rawPath ?: ""
    if (path == "/") path = ""
    path = path.trimEnd('/')
    val port = if (uri.port == -1) "" else ":${uri.port}"
    return buildString {
        append(scheme).append("://").append(host).append(port).append(path)
        if (!query.isNullOrEmpty()) {
            append('?').append(query)
        }
    }
}
