package app.libretv.source

import app.libretv.data.CatalogGateway
import app.libretv.data.StoredSource
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.w3c.dom.Element
import org.xml.sax.InputSource
import java.io.StringReader
import javax.xml.parsers.DocumentBuilderFactory

/** Native adapter for Apple CMS XML / TVBox type 0. */
class AppleCmsXmlGateway(private val transport: TextTransport = OkHttpTransport()) : CatalogGateway {
    override suspend fun search(source: StoredSource, query: String): SourceOutcome =
        films(source, listOf("ac" to "videolist", "wd" to query, "pg" to "1"))

    override suspend fun categories(source: StoredSource): List<CatalogCategory> {
        val result = fetch(source, listOf("ac" to "list"))
        if (result.failure != null) return emptyList()
        return parseAppleXml(result.body)?.child("class")?.children("ty").orEmpty().mapNotNull { entry ->
            val id = entry.getAttribute("id").trim()
            val name = entry.textContent?.trim().orEmpty()
            if (id.isBlank() || name.isBlank()) null else CatalogCategory(id, name)
        }.distinctBy { it.id }
    }

    override suspend fun browse(
        source: StoredSource,
        categoryId: String?,
        page: Int,
        filters: Map<String, String>,
    ): SourceOutcome = films(source,
        listOf("ac" to "videolist", "pg" to page.coerceAtLeast(1).toString()) +
            listOfNotNull(categoryId?.let { "t" to it }) + filters.toList())

    override suspend fun detail(source: StoredSource, vodId: String): DetailLoad {
        if (vodId.isBlank()) return DetailLoad.Err(xmlFailure(source, "detail", FailureKind.MISSING_MEDIA))
        val response = fetch(source, listOf("ac" to "videolist", "ids" to vodId))
        response.failure?.let { return DetailLoad.Err(xmlFailure(source, "detail", it)) }
        val root = parseAppleXml(response.body)
            ?: return DetailLoad.Err(xmlFailure(source, "detail", FailureKind.UNSUPPORTED_FORMAT))
        val video = root.movieList()?.children("video")?.firstOrNull()
            ?: return DetailLoad.Err(xmlFailure(source, "detail", FailureKind.MISSING_MEDIA))
        val entries = video.children("dl").flatMap { it.children("dd") }
            .filter { !it.textContent.isNullOrBlank() }
        if (entries.isEmpty()) return DetailLoad.Err(xmlFailure(source, "detail", FailureKind.MISSING_MEDIA))
        val json = buildJsonObject {
            put("list", buildJsonArray {
                add(buildJsonObject {
                    put("vod_id", video.text("id") ?: vodId)
                    put("vod_name", video.text("name").orEmpty())
                    put("vod_pic", video.text("pic")?.let { resolveMediaUrl(response.finalUrl, it) }.orEmpty())
                    put("vod_content", video.text("des") ?: video.text("content").orEmpty())
                    put("vod_year", video.text("year").orEmpty())
                    put("type_name", video.text("type").orEmpty())
                    put("vod_play_from", entries.mapIndexed { index, entry ->
                        entry.getAttribute("flag").ifBlank { "线路${index + 1}" }
                    }.joinToString("$$$"))
                    put("vod_play_url", entries.joinToString("$$$") { it.textContent.trim() })
                })
            })
        }
        val detail = try {
            CmsParser.parseDetail(json.toString(), response.finalUrl)
        } catch (_: CmsFormatException) {
            return DetailLoad.Err(xmlFailure(source, "detail", FailureKind.UNSUPPORTED_FORMAT))
        }
        return if (detail.lines.any { it.episodes.isNotEmpty() }) DetailLoad.Ok(detail)
        else DetailLoad.Err(xmlFailure(source, "detail", FailureKind.MISSING_MEDIA))
    }

    private fun films(source: StoredSource, params: List<Pair<String, String>>): SourceOutcome {
        val response = fetch(source, params)
        response.failure?.let {
            return SourceOutcome(source.sourceId, source.name, emptyList(), xmlFailure(source, "catalog", it))
        }
        val list = parseAppleXml(response.body)?.movieList()
            ?: return SourceOutcome(source.sourceId, source.name, emptyList(), xmlFailure(source, "catalog", FailureKind.UNSUPPORTED_FORMAT))
        val hits = list.children("video").mapNotNull { video ->
            val id = video.text("id") ?: return@mapNotNull null
            SourceHit(
                source.sourceId, source.name, id, video.text("name").orEmpty(),
                video.text("pic")?.let { resolveMediaUrl(response.finalUrl, it) },
                video.text("year"), video.text("type"), video.text("note"),
                video.text("area"), video.text("lang"),
            )
        }
        return SourceOutcome(source.sourceId, source.name, hits, null,
            pageCount = list.getAttribute("pagecount").toIntOrNull()?.coerceAtLeast(1))
    }

    private fun fetch(source: StoredSource, params: List<Pair<String, String>>): FetchResult {
        val base = normalizeApiUrl(source.apiUrl)?.url ?: return FetchResult(0, "", "", FailureKind.HTTP_REJECTED)
        if (base.startsWith("http://") && !source.allowCleartext) return FetchResult(0, "", base, FailureKind.HTTP_REJECTED)
        return transport.get(cmsEndpoint(base, params), SourcePolicy.cmsRequestHeaders(), setOfNotNull(hostOf(base)))
    }
}

private fun xmlFailure(source: StoredSource, stage: String, kind: FailureKind) =
    ClassifiedFailure(kind, stage, source.name, failureText(kind))

private val unsupportedXmlDeclarations = Regex("<!\\s*(?:DOCTYPE|ENTITY)\\b", RegexOption.IGNORE_CASE)

private fun parseAppleXml(body: String): Element? {
    if (body.isBlank() || body.length > SourcePolicy.MAX_IMPORT_BYTES || unsupportedXmlDeclarations.containsMatchIn(body)) {
        return null
    }
    return try {
        val factory = DocumentBuilderFactory.newInstance()
        factory.isNamespaceAware = true
        factory.isExpandEntityReferences = false
        val builder = factory.newDocumentBuilder()
        builder.setEntityResolver { _, _ -> InputSource(StringReader("")) }
        builder.parse(InputSource(StringReader(body.trimStart('\uFEFF')))).documentElement
    } catch (_: Exception) {
        null
    }
}

private fun Element.movieList() = if ((localName ?: tagName) == "list") this else child("list")
private fun Element.text(tag: String) = child(tag)?.textContent?.trim()?.takeIf(String::isNotEmpty)
private fun Element.child(tag: String) = children(tag).firstOrNull()
private fun Element.children(tag: String): List<Element> = buildList {
    for (index in 0 until childNodes.length) {
        val entry = childNodes.item(index) as? Element ?: continue
        if ((entry.localName ?: entry.tagName) == tag) add(entry)
    }
}
