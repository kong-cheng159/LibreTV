package app.libretv.source

import app.libretv.data.CatalogGateway
import app.libretv.data.StoredSource
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import java.util.Base64

data class TvBoxRemotePlayback(
    val url: String,
    val headers: Map<String, String>,
    val requiresParser: Boolean,
    val playUrl: String?,
)

/** Type 4 endpoint calls run directly on the Android client. */
class TvBoxRemoteGateway(
    private val transport: TextTransport = OkHttpTransport(),
    private val extension: (StoredSource) -> String? = { null },
) : CatalogGateway {
    override suspend fun search(source: StoredSource, query: String): SourceOutcome =
        loadFilms(source, listOf("ac" to "detail", "wd" to query, "quick" to "false") + extensionParams(source))

    override suspend fun categories(source: StoredSource): List<CatalogCategory> {
        val result = fetch(source, homeParams(source))
        return if (result.failure == null) CmsParser.parseCategories(result.body) else emptyList()
    }

    override suspend fun browse(
        source: StoredSource,
        categoryId: String?,
        page: Int,
        filters: Map<String, String>,
    ): SourceOutcome {
        if (categoryId == null) return loadFilms(source, homeParams(source))
        val encodedFilters = if (filters.isEmpty()) "" else {
            val json = buildJsonObject { filters.forEach { (key, value) -> put(key, value) } }
            Base64.getEncoder().encodeToString(json.toString().toByteArray(Charsets.UTF_8))
        }
        val params = listOf("ac" to "detail", "filter" to "true", "t" to categoryId,
            "pg" to page.coerceAtLeast(1).toString(), "ext" to encodedFilters)
        return loadFilms(source, params, categoryId)
    }

    override suspend fun detail(source: StoredSource, vodId: String): DetailLoad {
        if (vodId.isBlank()) return DetailLoad.Err(remoteFailure(source, "detail", FailureKind.MISSING_MEDIA))
        val result = fetch(source, listOf("ac" to "detail", "ids" to vodId) + extensionParams(source))
        result.failure?.let { return DetailLoad.Err(remoteFailure(source, "detail", it)) }
        val detail = try {
            parseTvBoxDetail(result.body, result.finalUrl)
        } catch (_: CmsFormatException) {
            return DetailLoad.Err(remoteFailure(source, "detail", FailureKind.UNSUPPORTED_FORMAT))
        }
        if (detail.lines.none { it.episodes.isNotEmpty() }) {
            return DetailLoad.Err(remoteFailure(source, "detail", FailureKind.MISSING_MEDIA))
        }
        return DetailLoad.Ok(detail)
    }

    suspend fun resolvePlayback(source: StoredSource, flag: String, mediaId: String): TvBoxRemotePlayback? {
        if (mediaId.isBlank()) return null
        val response = fetch(source, listOf("play" to mediaId, "flag" to flag) + extensionParams(source))
        return if (response.failure == null) parseTvBoxPlayback(response.body, response.finalUrl) else null
    }

    private fun loadFilms(
        source: StoredSource,
        params: List<Pair<String, String>>,
        categoryId: String? = null,
    ): SourceOutcome {
        val result = fetch(source, params)
        result.failure?.let { return SourceOutcome(source.sourceId, source.name, emptyList(), remoteFailure(source, "catalog", it)) }
        return try {
            val hits = CmsParser.parseSearch(result.body).filter { it.vodId.isNotBlank() }.map {
                SourceHit(source.sourceId, source.name, it.vodId, it.title, it.cover, it.year, it.typeName, it.remarks, it.area, it.language)
            }
            SourceOutcome(source.sourceId, source.name, hits, null,
                pageCount = CmsParser.parsePageCount(result.body),
                catalogFilters = categoryId?.let { CmsParser.parseCatalogFilters(result.body, it) }.orEmpty())
        } catch (_: CmsFormatException) {
            SourceOutcome(source.sourceId, source.name, emptyList(), remoteFailure(source, "catalog", FailureKind.UNSUPPORTED_FORMAT))
        }
    }

    private fun homeParams(source: StoredSource) = listOf("filter" to "true") + extensionParams(source)

    private fun extensionParams(source: StoredSource) =
        extension(source)?.takeIf { it.isNotBlank() }?.let { listOf("extend" to it) }.orEmpty()

    private fun fetch(source: StoredSource, params: List<Pair<String, String>>): FetchResult {
        val base = normalizeApiUrl(source.apiUrl)?.url ?: return FetchResult(0, "", "", FailureKind.HTTP_REJECTED)
        if (base.startsWith("http://") && !source.allowCleartext) return FetchResult(0, "", base, FailureKind.HTTP_REJECTED)
        return transport.get(cmsEndpoint(base, params), SourcePolicy.cmsRequestHeaders(), setOfNotNull(hostOf(base)))
    }
}

private fun remoteFailure(source: StoredSource, stage: String, kind: FailureKind) =
    ClassifiedFailure(kind, stage, source.name, failureText(kind))

/** The catalog returns stable content IDs as well as URLs. Keep the raw token until play resolution. */
fun parseTvBoxDetail(body: String, apiBase: String): ParsedDetail {
    val root = parseRemoteJson(body) ?: throw CmsFormatException("扩展接口的详情格式无效")
    val film = (root["list"] as? JsonArray)?.firstOrNull() as? JsonObject
        ?: throw CmsFormatException("扩展接口未返回影片详情")
    val flags = film.text("vod_play_from").orEmpty().split("$$$")
    val groups = film.text("vod_play_url").orEmpty().split("$$$")
    val lines = groups.mapIndexed { lineIndex, group ->
        val key = "L$lineIndex"
        val occurrences = mutableMapOf<String, Int>()
        val episodes = group.split('#').mapIndexedNotNull { index, item ->
            if (item.isBlank()) return@mapIndexedNotNull null
            val split = item.indexOf('$')
            val title = (if (split >= 0) item.substring(0, split).trim() else "").ifEmpty { "第${index + 1}集" }
            val raw = (if (split >= 0) item.substring(split + 1) else item).trim()
            if (raw.isEmpty()) return@mapIndexedNotNull null
            val count = occurrences.getOrDefault(title, 0)
            occurrences[title] = count + 1
            val mediaUrl = if (raw.startsWith("http://", true) || raw.startsWith("https://", true) || raw.startsWith("//")) {
                resolveMediaUrl(apiBase, raw) ?: raw
            } else raw
            ParsedEpisode("$key:$count:$title", title, raw, mediaUrl, mediaKind(mediaUrl), count)
        }
        ParsedLine(key, flags.getOrNull(lineIndex)?.trim()?.ifBlank { null } ?: "线路${lineIndex + 1}", episodes)
    }.filter { it.episodes.isNotEmpty() }
    return ParsedDetail(film.text("vod_id").orEmpty(), film.text("vod_name").orEmpty(), film.text("vod_pic"),
        film.text("vod_content"), film.text("vod_year"), film.text("type_name"), lines, emptyList())
}

fun parseTvBoxPlayback(body: String, apiBase: String): TvBoxRemotePlayback? {
    val root = parseRemoteJson(body) ?: return null
    if (root.text("jx") in setOf("1", "true") || root.keys.any {
        it.lowercase() in setOf("drm", "license", "licenseurl", "licenseserver", "widevine", "playready", "fairplay")
    }) return null
    val raw = root.text("url") ?: (root["url"] as? JsonArray)?.mapNotNull {
        (it as? JsonPrimitive)?.contentOrNull
    }?.firstOrNull { it.startsWith("https://", true) || it.startsWith("http://", true) || it.startsWith("//") }
    val url = raw?.let { resolveMediaUrl(apiBase, it) } ?: return null
    val headerObject = root["header"] as? JsonObject ?: root.text("header")?.let(::parseRemoteJson)
    val headers = headerObject.orEmpty().mapNotNull { (key, element) ->
        val value = (element as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
        val permitted = key.lowercase() in setOf("user-agent", "referer", "origin", "accept", "accept-language")
        if (!permitted || value.any { it == '\r' || it == '\n' }) null else key to value
    }.toMap()
    val needsParser = root.text("parse") in setOf("1", "true") || root.text("jx") in setOf("1", "true")
    return TvBoxRemotePlayback(url, headers, needsParser, root.text("playUrl"))
}

private fun parseRemoteJson(body: String): JsonObject? = try {
    Json.parseToJsonElement(body.trimStart('\uFEFF')) as? JsonObject
} catch (_: IllegalArgumentException) {
    null
}

private fun JsonObject.text(key: String): String? =
    (this[key] as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf(String::isNotEmpty)
