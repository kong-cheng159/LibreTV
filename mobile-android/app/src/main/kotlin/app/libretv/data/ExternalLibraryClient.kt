package app.libretv.data

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import okhttp3.Credentials
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.URLEncoder

data class ExternalMediaItem(
    val id: String,
    val title: String,
    val playbackUrl: String,
    val coverUrl: String? = null,
)

class ExternalLibraryClient(private val http: OkHttpClient = OkHttpClient()) {
    private val json = Json { ignoreUnknownKeys = true }

    suspend fun browse(config: ExternalLibraryConfig, query: String? = null): List<ExternalMediaItem> {
        val clean = config.baseUrl.trimEnd('/')
        return when (config.kind) {
            ExternalLibraryKind.WEBDAV -> browseWebDav(config, clean)
            ExternalLibraryKind.JELLYFIN, ExternalLibraryKind.EMBY -> browseMediaServer(config, clean, query)
        }
    }

    private fun browseWebDav(config: ExternalLibraryConfig, url: String): List<ExternalMediaItem> {
        val request = Request.Builder().url(url).method("PROPFIND", "<d:propfind xmlns:d=\"DAV:\"><d:allprop/></d:propfind>".toRequestBody())
            .header("Depth", "1").applyAuth(config).build()
        http.newCall(request).execute().use { response ->
            if (!response.isSuccessful) error("WebDAV 请求失败：HTTP ${response.code}")
            val body = response.body?.string().orEmpty()
            val hrefs = Regex("<[^>]*href[^>]*>(.*?)</[^>]*href>", RegexOption.IGNORE_CASE).findAll(body)
                .map { it.groupValues[1].replace("&amp;", "&") }
                .filter { it.isNotBlank() && !it.endsWith("/") }.toList()
            return hrefs.map { href ->
                val itemUrl = if (href.startsWith("http")) href else url.substringBefore("//").plus("//").plus(url.substringAfter("//").substringBefore('/')).plus(href)
                ExternalMediaItem(itemUrl, itemUrl.substringAfterLast('/').ifBlank { "媒体文件" }, itemUrl)
            }
        }
    }

    private fun browseMediaServer(config: ExternalLibraryConfig, url: String, query: String?): List<ExternalMediaItem> {
        val endpoint = "$url/Items?Recursive=true&IncludeItemTypes=Movie,Series&Fields=PrimaryImageAspectRatio,Path,MediaSources" +
            (query?.takeIf { it.isNotBlank() }?.let { "&SearchTerm=${URLEncoder.encode(it, "UTF-8")}" } ?: "")
        val request = Request.Builder().url(endpoint).applyAuth(config).build()
        http.newCall(request).execute().use { response ->
            if (!response.isSuccessful) error("媒体库请求失败：HTTP ${response.code}")
            val root = json.parseToJsonElement(response.body?.string().orEmpty()).jsonObject
            return root["Items"]?.jsonArray.orEmpty().mapNotNull { element ->
                val item = element.jsonObject
                val id = item["Id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
                val title = item["Name"]?.jsonPrimitive?.contentOrNull ?: id
                val stream = "$url/Videos/$id/stream?Static=true" + if (config.token.isNotBlank()) "&api_key=${URLEncoder.encode(config.token, "UTF-8")}" else ""
                val cover = "$url/Items/$id/Images/Primary" + if (config.token.isNotBlank()) "?api_key=${URLEncoder.encode(config.token, "UTF-8")}" else ""
                ExternalMediaItem(id, title, stream, cover)
            }
        }
    }

    private fun Request.Builder.applyAuth(config: ExternalLibraryConfig): Request.Builder = when {
        config.kind == ExternalLibraryKind.WEBDAV && config.username.isNotBlank() -> header("Authorization", Credentials.basic(config.username, config.token))
        config.token.isNotBlank() -> header("X-Emby-Token", config.token)
        else -> this
    }
}
