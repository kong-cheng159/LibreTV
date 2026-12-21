package app.libretv.source

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

enum class SkipReason {
    INVALID_PROTOCOL,
    MISSING_URL,
    BAD_FIELD_TYPE,
    DUPLICATE_IN_FILE,
    OVER_LIMIT,
}

enum class DuplicateChoice { SKIP, UPDATE }

data class VodDraft(
    val name: String,
    val apiUrl: String,
    val detailUrl: String?,
    val isAdult: Boolean,
    val cleartext: Boolean,
    val protocol: String = APPLE_CMS_JSON,
    val tvBox: TvBoxSource? = null,
) {
    val catalogIdentity: String get() = catalogSourceIdentity(protocol, apiUrl, tvBox)
}

data class SkippedItem(val label: String?, val reason: SkipReason)

data class ImportPreview(
    val listName: String?,
    val accepted: List<VodDraft>,
    val duplicates: List<VodDraft>,
    val cleartextPending: List<VodDraft>,
    val skipped: List<SkippedItem>,
    val warnings: List<String>,
    val liveSkipped: Int,
    val emptyConfig: Boolean,
    val fatal: String?,
)

private val json = Json { ignoreUnknownKeys = true }

fun previewImport(raw: String, existingUrls: Set<String>, baseUrl: String? = null): ImportPreview {
    val text = raw.removePrefix("\uFEFF")
    if (text.toByteArray(Charsets.UTF_8).size > SourcePolicy.MAX_IMPORT_BYTES) {
        return fatalPreview("文件超过 2MB")
    }
    if (text.isBlank()) return fatalPreview("文件是空的")
    val root = try {
        json.parseToJsonElement(text)
    } catch (_: Exception) {
        return fatalPreview("不是有效的 JSON")
    }
    return when (root) {
        is JsonArray -> parseVodItems(null, root, liveSkipped = 0, existingUrls)
        is JsonObject -> parseObject(root, existingUrls, baseUrl)
        else -> fatalPreview("不是有效的 JSON")
    }
}

fun previewManual(
    name: String,
    url: String,
    detail: String,
    allowCleartext: Boolean,
    existingUrls: Set<String>,
): ImportPreview {
    if (name.isBlank()) return fatalPreview("请填写名称")
    val normalized = normalizeApiUrl(url) ?: return fatalPreview("地址需要是 http 或 https")
    val detailUrl = if (detail.isBlank()) {
        null
    } else {
        normalizeApiUrl(detail)?.url ?: return fatalPreview("详情地址无效")
    }
    val warnings = if (normalized.strippedUserInfo) listOf("已移除地址中的账号信息") else emptyList()
    val draft = VodDraft(name.trim(), normalized.url, detailUrl, isAdult = false, cleartext = normalized.cleartext)
    return when {
        normalized.cleartext && !allowCleartext -> preview(
            cleartextPending = listOf(draft),
            warnings = warnings,
        )
        normalized.url in existingUrls -> preview(duplicates = listOf(draft), warnings = warnings)
        else -> preview(accepted = listOf(draft), warnings = warnings)
    }
}

private fun parseObject(root: JsonObject, existingUrls: Set<String>, baseUrl: String?): ImportPreview {
    if (root.containsKey("sources") && root["sources"] !is JsonArray && root["sources"] !is JsonNull) {
        return fatalPreview("sources 不是数组")
    }
    if (root.containsKey("liveSources") && root["liveSources"] !is JsonArray && root["liveSources"] !is JsonNull) {
        return fatalPreview("liveSources 不是数组")
    }
    val hasSources = root.containsKey("sources")
    val hasTvBoxSites = root["sites"] is JsonArray
    val hasLive = root.containsKey("liveSources")
    if (!hasSources && !hasLive && !hasTvBoxSites) return fatalPreview("缺少 sources 数组或 TVBox sites 数组")
    val listName = optionalListName(root["name"])
    val libreSources = root["sources"] as? JsonArray
    val tvBoxSites = root["sites"] as? JsonArray
    val supportedTvBoxSites = if (libreSources == null) tvBoxVodSites(root, tvBoxSites, baseUrl) else null
    val items = libreSources
        ?: supportedTvBoxSites
        ?: JsonArray(emptyList())
    val liveSkipped = ((root["liveSources"] as? JsonArray)?.size ?: 0) +
        ((root["lives"] as? JsonArray)?.size ?: 0)
    val parsed = parseVodItems(listName, items, liveSkipped, existingUrls)
    val unsupported = if (supportedTvBoxSites == null) 0 else tvBoxSites.orEmpty().size - supportedTvBoxSites.size
    return if (unsupported > 0) parsed.copy(
        warnings = parsed.warnings + "跳过 $unsupported 个协议或地址不受支持的 TVBox 站点",
    ) else parsed
}

/** Converts the directly usable subset of a TVBox config into LibreTV source drafts. */
private fun tvBoxVodSites(root: JsonObject, sites: JsonArray?, baseUrl: String?): JsonArray? {
    if (sites == null) return null
    fun absolute(raw: String): String? {
        val url = raw.trim().toHttpUrlOrNull() ?: baseUrl?.toHttpUrlOrNull()?.resolve(raw.trim())
        return url?.takeIf { it.username.isEmpty() && it.password.isEmpty() }?.toString()
    }
    val resolvers = parseTvBoxJsonResolvers(root)
    val converted = sites.mapNotNull { element ->
        val site = element as? JsonObject ?: return@mapNotNull null
        val api = (site["api"] as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
        val type = (site["type"] as? JsonPrimitive)?.contentOrNull?.toIntOrNull()
        val spiderClass = api.takeIf { type == 3 && it.startsWith("csp_") }?.removePrefix("csp_")
        val protocol = when {
            spiderClass != null -> CATVOD_SPIDER
            type == 0 -> APPLE_CMS_XML
            type == 4 -> TVBOX_REMOTE
            type == 1 || (type == null && api.contains("/api.php/provide/vod", ignoreCase = true)) -> APPLE_CMS_JSON
            else -> return@mapNotNull null
        }
        val jar = ((site["jar"] ?: root["spider"]) as? JsonPrimitive)?.contentOrNull
        val address = if (spiderClass == null) absolute(api) else {
            val remoteJar = jar?.substringBefore(';')?.let(::absolute)?.takeIf { it.startsWith("https://") }
            if (spiderClass.isBlank() || remoteJar == null) return@mapNotNull null
            remoteJar
        } ?: return@mapNotNull null
        val ext = when (val value = site["ext"]) {
            null, JsonNull -> ""
            is JsonPrimitive -> value.contentOrNull.orEmpty().let {
                if (it.startsWith("./") || it.startsWith("../")) absolute(it) ?: it else it
            }
            else -> value.toString()
        }
        val namespacedKey = (site["key"] as? JsonPrimitive)?.contentOrNull.orEmpty()
        val metadata = TvBoxSource(
            siteKey = namespacedKey.ifBlank { api },
            extension = ext,
            spiderClass = spiderClass,
            resolvers = resolvers,
        )
        val name = (site["name"] as? JsonPrimitive)?.contentOrNull
        buildJsonObject {
            put("url", address)
            put("internalProtocol", protocol)
            put("internalTvBox", json.encodeToJsonElement(TvBoxSource.serializer(), metadata))
            if (!name.isNullOrBlank()) put("name", name)
        }
    }
    return JsonArray(converted)
}

private fun parseVodItems(
    listName: String?,
    items: JsonArray,
    liveSkipped: Int,
    existingUrls: Set<String>,
): ImportPreview {
    if (items.isEmpty() && liveSkipped == 0) {
        return preview(listName = listName, emptyConfig = true)
    }
    val accepted = mutableListOf<VodDraft>()
    val duplicates = mutableListOf<VodDraft>()
    val cleartextPending = mutableListOf<VodDraft>()
    val skipped = mutableListOf<SkippedItem>()
    val warnings = mutableListOf<String>()
    val seen = mutableSetOf<String>()
    for (element in items) {
        val kept = accepted.size + duplicates.size + cleartextPending.size
        if (kept >= SourcePolicy.MAX_VOD_SOURCES) {
            skipped += SkippedItem(labelOf(element), SkipReason.OVER_LIMIT)
            continue
        }
        val draft = readDraft(element, warnings, skipped) ?: continue
        if (!seen.add(draft.catalogIdentity)) {
            skipped += SkippedItem(draft.name, SkipReason.DUPLICATE_IN_FILE)
            continue
        }
        when {
            draft.catalogIdentity in existingUrls -> duplicates += draft
            draft.cleartext -> cleartextPending += draft
            else -> accepted += draft
        }
    }
    return preview(
        listName = listName,
        accepted = accepted,
        duplicates = duplicates,
        cleartextPending = cleartextPending,
        skipped = skipped,
        warnings = warnings,
        liveSkipped = liveSkipped,
    )
}

private fun readDraft(
    element: JsonElement,
    warnings: MutableList<String>,
    skipped: MutableList<SkippedItem>,
): VodDraft? {
    val obj = element as? JsonObject
    if (obj == null) {
        skipped += SkippedItem(null, SkipReason.BAD_FIELD_TYPE)
        return null
    }
    if (!adultFlagOk(obj)) {
        skipped += SkippedItem(labelOf(obj), SkipReason.BAD_FIELD_TYPE)
        return null
    }
    val urlRaw = obj["url"]
    if (urlRaw == null || urlRaw is JsonNull) {
        skipped += SkippedItem(labelOf(obj), SkipReason.MISSING_URL)
        return null
    }
    if (urlRaw !is JsonPrimitive || !urlRaw.isString) {
        skipped += SkippedItem(labelOf(obj), SkipReason.BAD_FIELD_TYPE)
        return null
    }
    val normalized = normalizeApiUrl(urlRaw.content)
    if (normalized == null) {
        skipped += SkippedItem(labelOf(obj), SkipReason.INVALID_PROTOCOL)
        return null
    }
    if (normalized.strippedUserInfo) warnings += "已移除地址中的账号信息"
    val detail = readDetail(obj, warnings, skipped)
    if (detail == INVALID_DETAIL) return null
    val name = readName(obj, normalized.url, skipped) ?: return null
    return VodDraft(
        name = name,
        apiUrl = normalized.url,
        detailUrl = detail,
        isAdult = obj["isAdult"]?.let { (it as? JsonPrimitive)?.booleanOrNull } ?: false,
        cleartext = normalized.cleartext,
        protocol = (obj["internalProtocol"] as? JsonPrimitive)?.contentOrNull
            ?.takeIf { it in setOf(APPLE_CMS_JSON, APPLE_CMS_XML, TVBOX_REMOTE, CATVOD_SPIDER) } ?: APPLE_CMS_JSON,
        tvBox = obj["internalTvBox"]?.let {
            runCatching { json.decodeFromJsonElement(TvBoxSource.serializer(), it) }.getOrNull()
                ?.copy(approvedSha256 = null, selectedResolver = null)
        },
    )
}

/** null 表示没有详情地址。INVALID_DETAIL 表示字段类型错误，整条跳过。 */
private fun readDetail(
    obj: JsonObject,
    warnings: MutableList<String>,
    skipped: MutableList<SkippedItem>,
): String? {
    if (!obj.containsKey("detail") || obj["detail"] is JsonNull) return null
    val detail = obj["detail"]
    if (detail !is JsonPrimitive || !detail.isString) {
        skipped += SkippedItem(labelOf(obj), SkipReason.BAD_FIELD_TYPE)
        return INVALID_DETAIL
    }
    if (detail.content.isBlank()) return null
    val normalized = normalizeApiUrl(detail.content)
    if (normalized == null) {
        warnings += "已忽略无效的详情地址"
        return null
    }
    return normalized.url
}

private const val INVALID_DETAIL = "\u0000invalid"

private fun readName(obj: JsonObject, url: String, skipped: MutableList<SkippedItem>): String? {
    val fallback = hostOf(url) ?: url
    if (!obj.containsKey("name") || obj["name"] is JsonNull) return fallback
    val name = obj["name"]
    if (name !is JsonPrimitive || !name.isString) {
        skipped += SkippedItem(url, SkipReason.BAD_FIELD_TYPE)
        return null
    }
    return name.content.trim().ifEmpty { fallback }
}

private fun adultFlagOk(obj: JsonObject): Boolean {
    if (!obj.containsKey("isAdult") || obj["isAdult"] is JsonNull) return true
    val flag = obj["isAdult"] as? JsonPrimitive ?: return false
    return flag.booleanOrNull != null
}

private fun optionalListName(element: JsonElement?): String? {
    val primitive = element as? JsonPrimitive ?: return null
    if (!primitive.isString) return null
    return primitive.content.trim().ifEmpty { null }
}

private fun labelOf(element: JsonElement): String? {
    val obj = element as? JsonObject ?: return null
    val name = obj["name"] as? JsonPrimitive
    if (name != null && name.isString && name.content.isNotBlank()) return name.content.trim()
    val url = obj["url"] as? JsonPrimitive
    if (url != null && url.isString) return url.content.trim().ifEmpty { null }
    return null
}

private fun fatalPreview(message: String) = preview(fatal = message)

private fun preview(
    listName: String? = null,
    accepted: List<VodDraft> = emptyList(),
    duplicates: List<VodDraft> = emptyList(),
    cleartextPending: List<VodDraft> = emptyList(),
    skipped: List<SkippedItem> = emptyList(),
    warnings: List<String> = emptyList(),
    liveSkipped: Int = 0,
    emptyConfig: Boolean = false,
    fatal: String? = null,
) = ImportPreview(
    listName = listName,
    accepted = accepted,
    duplicates = duplicates,
    cleartextPending = cleartextPending,
    skipped = skipped,
    warnings = warnings,
    liveSkipped = liveSkipped,
    emptyConfig = emptyConfig,
    fatal = fatal,
)

fun skipReasonText(reason: SkipReason): String = when (reason) {
    SkipReason.INVALID_PROTOCOL -> "协议或地址无效"
    SkipReason.MISSING_URL -> "缺少地址"
    SkipReason.BAD_FIELD_TYPE -> "字段类型不对"
    SkipReason.DUPLICATE_IN_FILE -> "文件内地址重复"
    SkipReason.OVER_LIMIT -> "超过 100 条上限"
}
