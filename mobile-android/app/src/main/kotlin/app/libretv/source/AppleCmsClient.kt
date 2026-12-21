package app.libretv.source

import java.net.URLEncoder

fun interface TextTransport {
    fun get(url: String, headers: Map<String, String>, allowedHosts: Set<String>): FetchResult
}

sealed interface DetailLoad {
    data class Ok(val detail: ParsedDetail) : DetailLoad
    data class Err(val failure: ClassifiedFailure) : DetailLoad
}

class AppleCmsClient(private val transport: TextTransport) {
    fun search(sourceName: String, sourceId: String, apiUrl: String, allowCleartext: Boolean, query: String): SourceOutcome {
        return loadFilms(sourceName, sourceId, apiUrl, allowCleartext, listOf("wd" to query))
    }

    fun browse(
        sourceName: String,
        sourceId: String,
        apiUrl: String,
        allowCleartext: Boolean,
        categoryId: String?,
        page: Int,
        filters: Map<String, String>,
    ): SourceOutcome {
        val params = listOfNotNull(categoryId?.let { "t" to it }) +
            filters.toList()
        return loadFilms(sourceName, sourceId, apiUrl, allowCleartext, params, page, categoryId)
    }

    fun categories(sourceName: String, apiUrl: String, allowCleartext: Boolean): List<CatalogCategory> {
        if (cleartextBlock(sourceName, "categories", apiUrl, allowCleartext) != null) return emptyList()
        val url = cmsEndpoint(apiUrl, listOf("ac" to "list"))
        val fetched = transport.get(url, SourcePolicy.cmsRequestHeaders(), allowedHosts(apiUrl))
        return if (fetched.failure == null) CmsParser.parseCategories(fetched.body) else emptyList()
    }

    private fun loadFilms(
        sourceName: String,
        sourceId: String,
        apiUrl: String,
        allowCleartext: Boolean,
        filters: List<Pair<String, String>>,
        page: Int = 1,
        categoryId: String? = null,
    ): SourceOutcome {
        val blocked = cleartextBlock(sourceName, "search", apiUrl, allowCleartext)
        if (blocked != null) return SourceOutcome(sourceId, sourceName, emptyList(), blocked)
        val url = cmsEndpoint(apiUrl, listOf("ac" to "videolist", "pg" to page.coerceAtLeast(1).toString()) + filters)
        val fetched = transport.get(url, SourcePolicy.cmsRequestHeaders(), allowedHosts(apiUrl))
        val failure = fetched.failure
        if (failure != null) {
            return SourceOutcome(sourceId, sourceName, emptyList(), classified(sourceName, "search", failure))
        }
        return try {
            val hits = CmsParser.parseSearch(fetched.body).map { hit ->
                SourceHit(sourceId, sourceName, hit.vodId, hit.title, hit.cover, hit.year, hit.typeName, hit.remarks, hit.area, hit.language)
            }
            SourceOutcome(
                sourceId, sourceName, hits, null,
                pageCount = CmsParser.parsePageCount(fetched.body),
                catalogFilters = categoryId?.let { CmsParser.parseCatalogFilters(fetched.body, it) }.orEmpty(),
            )
        } catch (_: CmsFormatException) {
            SourceOutcome(
                sourceId,
                sourceName,
                emptyList(),
                classified(sourceName, "search", FailureKind.UNSUPPORTED_FORMAT),
            )
        }
    }

    fun detail(
        sourceName: String,
        apiUrl: String,
        detailUrl: String?,
        allowCleartext: Boolean,
        vodId: String,
    ): DetailLoad {
        if (!vodId.matches(Regex("^[\\w-]+$"))) {
            return DetailLoad.Err(classified(sourceName, "detail", FailureKind.MISSING_MEDIA, "影片编号无效"))
        }
        val blocked = cleartextBlock(sourceName, "detail", apiUrl, allowCleartext)
        if (blocked != null) return DetailLoad.Err(blocked)
        val url = cmsEndpoint(apiUrl, listOf("ac" to "videolist", "ids" to vodId))
        val fetched = transport.get(url, SourcePolicy.cmsRequestHeaders(), allowedHosts(apiUrl))
        if (fetched.failure == null) {
            try {
                val parsed = CmsParser.parseDetail(fetched.body, apiUrl)
                if (parsed.lines.any { it.episodes.isNotEmpty() }) return DetailLoad.Ok(parsed)
            } catch (_: CmsFormatException) {
                // 列表没有可播放内容时再试详情页。
            }
        }
        val root = detailUrl?.takeIf { it.isNotBlank() }
        if (root == null) {
            val kind = fetched.failure ?: FailureKind.MISSING_MEDIA
            return DetailLoad.Err(classified(sourceName, "detail", kind))
        }
        val page = root.trimEnd('/') + "/index.php/vod/detail/id/" +
            URLEncoder.encode(vodId, Charsets.UTF_8) + ".html"
        val pageBlocked = cleartextBlock(sourceName, "detail", page, allowCleartext)
        if (pageBlocked != null) return DetailLoad.Err(pageBlocked)
        val html = transport.get(page, mapOf("User-Agent" to SourcePolicy.USER_AGENT), allowedHosts(root))
        if (html.failure != null) return DetailLoad.Err(classified(sourceName, "detail", html.failure))
        val parsed = CmsParser.parseDetailPage(html.body, root, vodId)
        if (parsed.lines.all { it.episodes.isEmpty() }) {
            return DetailLoad.Err(classified(sourceName, "detail", FailureKind.MISSING_MEDIA))
        }
        return DetailLoad.Ok(parsed)
    }
}

private fun allowedHosts(url: String): Set<String> = setOfNotNull(hostOf(url))

private fun cleartextBlock(
    sourceName: String,
    stage: String,
    url: String,
    allowCleartext: Boolean,
): ClassifiedFailure? {
    if (url.startsWith("http://") && !allowCleartext) {
        return classified(sourceName, stage, FailureKind.HTTP_REJECTED, "该源未允许 HTTP")
    }
    return null
}

private fun classified(
    sourceName: String,
    stage: String,
    kind: FailureKind,
    detail: String = failureText(kind),
) = ClassifiedFailure(kind, stage, sourceName, detail)
