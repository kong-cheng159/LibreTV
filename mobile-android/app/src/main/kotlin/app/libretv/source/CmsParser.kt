package app.libretv.source

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

class CmsFormatException(message: String) : Exception(message)

enum class MediaKind { HLS, MP4, OTHER }

data class CatalogCategory(val id: String, val name: String, val filters: List<CatalogFilter> = emptyList())
data class CatalogFilter(val key: String, val name: String, val options: List<CatalogFilterOption>)
data class CatalogFilterOption(val name: String, val value: String)

data class RawHit(
    val vodId: String,
    val title: String,
    val cover: String?,
    val year: String?,
    val typeName: String?,
    val remarks: String?,
    val area: String? = null,
    val language: String? = null,
)

data class ParsedEpisode(
    val key: String,
    val title: String,
    val rawUrl: String,
    val mediaUrl: String,
    val kind: MediaKind,
    val occurrence: Int,
)

data class ParsedLine(
    val key: String,
    val name: String,
    val episodes: List<ParsedEpisode>,
)

data class ParsedDetail(
    val vodId: String,
    val title: String,
    val cover: String?,
    val description: String?,
    val year: String?,
    val typeName: String?,
    val lines: List<ParsedLine>,
    val warnings: List<String>,
)

private val json = Json { ignoreUnknownKeys = true }
private val m3u8InText = Regex("""\$(https?://[^\s"']+?\.m3u8)""", RegexOption.IGNORE_CASE)
private val datedM3u8 = Regex(
    """\$(https?://[^\s"']+?/\d{8}/\d+_[a-f0-9]+/index\.m3u8)""",
    RegexOption.IGNORE_CASE,
)

object CmsParser {
    fun parseCategories(body: String): List<CatalogCategory> {
        val root = parseObject(body) ?: return emptyList()
        val rows = root["class"] as? JsonArray ?: root["list"] as? JsonArray ?: return emptyList()
        return rows.mapNotNull { row ->
            val item = row as? JsonObject ?: return@mapNotNull null
            // Some list responses return film rows rather than categories.
            if ("vod_id" in item) return@mapNotNull null
            val id = (item.primitive("type_id") ?: item.primitive("typeId"))?.trim().orEmpty()
            val name = (item.primitive("type_name") ?: item.primitive("typeName"))?.trim().orEmpty()
            if (id.isBlank() || name.isBlank()) null else CatalogCategory(id, name, readFilters(root, id))
        }.distinctBy { it.id }
    }

    fun parsePageCount(body: String): Int? = parseObject(body)?.primitive("pagecount")?.toIntOrNull()?.coerceAtLeast(1)

    fun parseCatalogFilters(body: String, categoryId: String): List<CatalogFilter> =
        parseObject(body)?.let { readFilters(it, categoryId) }.orEmpty()

    private fun readFilters(root: JsonObject, categoryId: String): List<CatalogFilter> {
        val raw = root["filters"]
        val groups = when (raw) {
            is JsonObject -> raw[categoryId] as? JsonArray
            is JsonArray -> raw
            else -> null
        } ?: return emptyList()
        return groups.mapNotNull { group ->
            val item = group as? JsonObject ?: return@mapNotNull null
            val key = item.primitive("key")?.takeIf {
                it.matches(Regex("[a-zA-Z][a-zA-Z0-9_]{0,31}")) && it !in setOf("ac", "t", "pg", "wd", "ids", "at")
            } ?: return@mapNotNull null
            val options = (item["value"] as? JsonArray).orEmpty().mapNotNull option@{ row ->
                val value = row as? JsonObject ?: return@option null
                val id = value.primitive("v") ?: return@option null
                val name = value.primitive("n") ?: return@option null
                if (name.isBlank() || id.isBlank()) null else CatalogFilterOption(name, id)
            }.distinctBy { it.value }
            if (options.isEmpty()) null else CatalogFilter(key, item.primitive("name").orEmpty().ifBlank { key }, options)
        }.distinctBy { it.key }
    }

    fun parseSearch(body: String): List<RawHit> {
        val root = parseObject(body) ?: throw CmsFormatException("API返回的数据格式无效")
        val list = root["list"]
        if (list == null || list is JsonNull) return emptyList()
        if (list !is JsonArray) throw CmsFormatException("API返回的数据格式无效")
        return list.mapNotNull { it as? JsonObject }.map { item ->
            RawHit(
                vodId = item.primitive("vod_id").orEmpty(),
                title = item.primitive("vod_name").orEmpty(),
                cover = item.stringOrNull("vod_pic"),
                year = item.stringOrNull("vod_year"),
                typeName = item.stringOrNull("type_name"),
                remarks = item.stringOrNull("vod_remarks"),
                area = item.stringOrNull("vod_area"),
                language = item.stringOrNull("vod_lang"),
            )
        }
    }

    fun parseDetail(body: String, apiBase: String): ParsedDetail {
        val root = parseObject(body) ?: throw CmsFormatException("获取到的详情内容无效")
        val list = root["list"]
        if (list !is JsonArray || list.isEmpty()) throw CmsFormatException("获取到的详情内容无效")
        val vod = list.first() as? JsonObject ?: throw CmsFormatException("获取到的详情内容无效")
        val warnings = mutableListOf<String>()
        val fromGroups = splitGroups(vod.primitive("vod_play_from").orEmpty())
        val urlGroups = splitGroups(vod.primitive("vod_play_url").orEmpty())
        var lines = if (urlGroups.isEmpty() && fromGroups.isEmpty()) {
            emptyList()
        } else {
            if (fromGroups.isNotEmpty() && urlGroups.isNotEmpty() && fromGroups.size != urlGroups.size) {
                warnings += "线路数量和播放列表不一致"
            }
            val count = maxOf(fromGroups.size, urlGroups.size)
            (0 until count).map { index ->
                val name = fromGroups.getOrNull(index)?.trim().takeUnless { it.isNullOrEmpty() } ?: "线路${index + 1}"
                val episodes = parseEpisodes("L$index", urlGroups.getOrNull(index).orEmpty(), apiBase, warnings)
                ParsedLine(key = "L$index", name = name, episodes = episodes)
            }
        }
        if (lines.none { it.episodes.isNotEmpty() }) {
            val fallback = episodesFromText(vod.primitive("vod_content").orEmpty(), apiBase)
            if (fallback.isNotEmpty()) {
                lines = listOf(ParsedLine(key = "L0", name = "线路1", episodes = fallback))
                warnings += "播放列表为空，已从简介提取地址"
            }
        }
        return ParsedDetail(
            vodId = vod.primitive("vod_id").orEmpty(),
            title = vod.stringOrNull("vod_name").orEmpty(),
            cover = vod.stringOrNull("vod_pic"),
            description = vod.stringOrNull("vod_content"),
            year = vod.stringOrNull("vod_year"),
            typeName = vod.stringOrNull("type_name"),
            lines = lines,
            warnings = warnings,
        )
    }

    fun parseDetailPage(html: String, apiBase: String, vodId: String): ParsedDetail {
        var urls = m3u8InText.findAll(html).map { it.groupValues[1] }.distinct().toList()
        if (urls.isEmpty()) {
            urls = datedM3u8.findAll(html).map { it.groupValues[1] }.distinct().toList()
        }
        val episodes = urls.mapIndexed { index, url ->
            val title = "第${index + 1}集"
            ParsedEpisode(
                key = "L0:0:$title",
                title = title,
                rawUrl = url,
                mediaUrl = url,
                kind = mediaKind(url),
                occurrence = 0,
            )
        }
        val title = Regex("""<h1[^>]*>([^<]+)</h1>""", RegexOption.IGNORE_CASE)
            .find(html)?.groupValues?.getOrNull(1)?.trim()
        val desc = Regex("""<div[^>]*class=["']sketch["'][^>]*>([\s\S]*?)</div>""", RegexOption.IGNORE_CASE)
            .find(html)?.groupValues?.getOrNull(1)
            ?.replace(Regex("<[^>]+>"), " ")
            ?.replace(Regex("\\s+"), " ")
            ?.trim()
        return ParsedDetail(
            vodId = vodId,
            title = title.orEmpty(),
            cover = null,
            description = desc?.ifEmpty { null },
            year = null,
            typeName = null,
            lines = listOf(ParsedLine("L0", "线路1", episodes)),
            warnings = if (episodes.isEmpty()) listOf("没有可用的播放地址") else emptyList(),
        )
    }

    fun matchEpisode(currentTitle: String?, currentIndex: Int, episodes: List<ParsedEpisode>): Int {
        if (episodes.isEmpty()) return 0
        if (!currentTitle.isNullOrBlank()) {
            val want = normalizeEpisodeTitle(currentTitle)
            val exact = episodes.indexOfFirst { normalizeEpisodeTitle(it.title) == want }
            if (exact >= 0) return exact
            val numbers = Regex("\\d+").findAll(currentTitle).map { it.value }.toList()
            for (number in numbers) {
                val byNumber = episodes.indexOfFirst { episode ->
                    Regex("\\d+").findAll(episode.title).any { it.value == number }
                }
                if (byNumber >= 0) return byNumber
            }
        }
        return currentIndex.coerceIn(0, episodes.lastIndex)
    }
}

fun mediaKind(url: String): MediaKind {
    val path = try {
        java.net.URI(url).path
    } catch (_: Exception) {
        url
    }.orEmpty().lowercase()
    return when {
        ".m3u8" in path || path.endsWith(".m3u") -> MediaKind.HLS
        ".mp4" in path -> MediaKind.MP4
        else -> MediaKind.OTHER
    }
}

private fun parseEpisodes(
    lineKey: String,
    group: String,
    apiBase: String,
    warnings: MutableList<String>,
): List<ParsedEpisode> {
    if (group.isBlank()) return emptyList()
    val seen = mutableMapOf<String, Int>()
    val episodes = mutableListOf<ParsedEpisode>()
    for (token in group.split("#")) {
        if (token.isBlank()) continue
        val splitAt = token.lastIndexOf('$')
        val titleRaw: String
        val rawUrl: String
        if (splitAt >= 0) {
            titleRaw = token.substring(0, splitAt).trim()
            rawUrl = token.substring(splitAt + 1).trim()
        } else {
            titleRaw = ""
            rawUrl = token.trim()
        }
        if (rawUrl.isEmpty()) continue
        val media = resolveMediaUrl(apiBase, rawUrl)
        if (media == null) {
            warnings += "无效地址已跳过"
            continue
        }
        val title = titleRaw.ifEmpty { "第${episodes.size + 1}集" }
        val occurrence = seen[title] ?: 0
        seen[title] = occurrence + 1
        episodes += ParsedEpisode(
            key = "$lineKey:$occurrence:$title",
            title = title,
            rawUrl = rawUrl,
            mediaUrl = media,
            kind = mediaKind(media),
            occurrence = occurrence,
        )
    }
    return episodes
}

private fun episodesFromText(text: String, apiBase: String): List<ParsedEpisode> {
    return m3u8InText.findAll(text).map { it.groupValues[1] }.distinct().mapIndexed { index, url ->
        val resolved = resolveMediaUrl(apiBase, url) ?: url
        val title = "第${index + 1}集"
        ParsedEpisode("L0:0:$title", title, url, resolved, mediaKind(resolved), 0)
    }.toList()
}

private fun splitGroups(raw: String): List<String> {
    if (raw.isBlank()) return emptyList()
    return raw.split("$$$")
}

private fun normalizeEpisodeTitle(value: String): String =
    value.replace(Regex("\\s+"), "").lowercase()

private fun parseObject(body: String): JsonObject? = try {
    json.parseToJsonElement(body) as? JsonObject
} catch (_: Exception) {
    null
}

private fun JsonObject.primitive(key: String): String? {
    val element = this[key] ?: return null
    if (element is JsonNull || element !is JsonPrimitive) return null
    return element.contentOrNull
}

private fun JsonObject.stringOrNull(key: String): String? {
    val element = this[key] ?: return null
    if (element !is JsonPrimitive || !element.isString) return null
    return element.content.trim().ifEmpty { null }
}
