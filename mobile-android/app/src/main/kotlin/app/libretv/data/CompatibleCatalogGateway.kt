package app.libretv.data

import android.content.Context
import app.libretv.playback.PlaybackRequest
import app.libretv.source.APPLE_CMS_XML
import app.libretv.source.AppleCmsXmlGateway
import app.libretv.source.CATVOD_SPIDER
import app.libretv.source.CatalogCategory
import app.libretv.source.ClassifiedFailure
import app.libretv.source.CmsParser
import app.libretv.source.DetailLoad
import app.libretv.source.FailureKind
import app.libretv.source.ParsedEpisode
import app.libretv.source.SourceHit
import app.libretv.source.SourceOutcome
import app.libretv.source.SourcePolicy
import app.libretv.source.TVBOX_REMOTE
import app.libretv.source.TvBoxJsonResolver
import app.libretv.source.TvBoxRemoteGateway
import app.libretv.source.TvBoxRemotePlayback
import app.libretv.source.TvBoxResolveResult
import app.libretv.source.mediaKind
import app.libretv.source.parseTvBoxDetail
import app.libretv.source.parseTvBoxPlayback
import app.libretv.source.spider.CatVodAction
import app.libretv.source.spider.CatVodConfig
import app.libretv.source.spider.CatVodRuntime
import kotlinx.coroutines.CancellationException
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** Adapts TVBox protocols to the existing Android catalog and Media3 entry points. */
class CompatibleCatalogGateway(context: Context) : CatalogGateway {
    private val json = HttpCatalogGateway()
    private val xml = AppleCmsXmlGateway()
    private val remote = TvBoxRemoteGateway(extension = { it.tvBox?.extension })
    private val runtime = CatVodRuntime(context)
    private val resolver = TvBoxJsonResolver()

    private fun direct(source: StoredSource): CatalogGateway = when (source.protocol) {
        APPLE_CMS_XML -> xml
        TVBOX_REMOTE -> remote
        else -> json
    }

    override suspend fun search(source: StoredSource, query: String): SourceOutcome =
        if (source.protocol == CATVOD_SPIDER) spiderFilms(source, CatVodAction.Search(query))
        else direct(source).search(source, query)

    override suspend fun categories(source: StoredSource): List<CatalogCategory> =
        if (source.protocol == CATVOD_SPIDER) spiderCall(source, CatVodAction.Home)
            ?.let(CmsParser::parseCategories).orEmpty()
        else direct(source).categories(source)

    override suspend fun browse(
        source: StoredSource,
        categoryId: String?,
        page: Int,
        filters: Map<String, String>,
    ): SourceOutcome {
        if (source.protocol != CATVOD_SPIDER) return direct(source).browse(source, categoryId, page, filters)
        if (categoryId == null) {
            val featured = spiderFilms(source, CatVodAction.Featured)
            return if (featured.hits.isNotEmpty()) featured else spiderFilms(source, CatVodAction.Home)
        }
        return spiderFilms(source, CatVodAction.Category(categoryId, page, filters), categoryId)
    }

    override suspend fun detail(source: StoredSource, vodId: String): DetailLoad {
        if (source.protocol != CATVOD_SPIDER) return direct(source).detail(source, vodId)
        val raw = spiderCall(source, CatVodAction.Detail(vodId))
        val detail = raw?.let { runCatching { parseTvBoxDetail(it, source.apiUrl) }.getOrNull() }
        return if (detail != null && detail.lines.isNotEmpty()) DetailLoad.Ok(detail)
        else DetailLoad.Err(spiderFailure(source, "detail"))
    }

    override suspend fun resolvePlayback(source: StoredSource, flag: String, episode: ParsedEpisode): PlaybackRequest? {
        val result = when (source.protocol) {
            CATVOD_SPIDER -> spiderCall(source, CatVodAction.Play(flag, episode.rawUrl))
                ?.let { parseTvBoxPlayback(it, source.apiUrl) }
            TVBOX_REMOTE -> remote.resolvePlayback(source, flag, episode.rawUrl)
            else -> TvBoxRemotePlayback(episode.mediaUrl, emptyMap(), true, null)
        } ?: return null
        if (result.requiresParser) {
            val selected = source.tvBox?.resolvers?.firstOrNull { it.endpoint == source.tvBox.selectedResolver } ?: return null
            return when (val resolved = resolver.resolve(selected, result.url, source.allowCleartext)) {
                is TvBoxResolveResult.Ok -> PlaybackRequest(episode.key, resolved.url, resolved.kind,
                    SourcePolicy.cmsRequestHeaders() + resolved.headers)
                is TvBoxResolveResult.Err -> null
            }
        }
        val media = result.url.toHttpUrlOrNull()?.takeIf {
            it.username.isEmpty() && it.password.isEmpty() && (source.allowCleartext || it.isHttps)
        } ?: return null
        return PlaybackRequest(episode.key, media.toString(), mediaKind(media.toString()),
            SourcePolicy.cmsRequestHeaders() + result.headers)
    }

    private suspend fun spiderFilms(source: StoredSource, action: CatVodAction, categoryId: String? = null): SourceOutcome {
        val raw = spiderCall(source, action)
        if (raw != null) {
            try {
                val hits = CmsParser.parseSearch(raw).filter { it.vodId.isNotBlank() }.map {
                    SourceHit(source.sourceId, source.name, it.vodId, it.title, it.cover, it.year, it.typeName, it.remarks, it.area, it.language)
                }
                return SourceOutcome(source.sourceId, source.name, hits, null, CmsParser.parsePageCount(raw),
                    categoryId?.let { CmsParser.parseCatalogFilters(raw, it) }.orEmpty())
            } catch (_: app.libretv.source.CmsFormatException) {
                // Use the shared failed-source UI.
            }
        }
        return SourceOutcome(source.sourceId, source.name, emptyList(), spiderFailure(source, "catalog"))
    }

    private suspend fun spiderCall(source: StoredSource, action: CatVodAction): String? {
        val config = source.tvBox ?: return null
        val digest = config.approvedSha256 ?: return null
        val className = config.spiderClass ?: return null
        return try {
            runtime.call(CatVodConfig(className, source.apiUrl, digest, config.extension, config.siteKey), action)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        }
    }

    private fun spiderFailure(source: StoredSource, stage: String): ClassifiedFailure {
        val reason = if (source.tvBox?.approvedSha256 == null) "请在数据源中授权可信的 Spider JAR"
            else "Spider 加载或调用失败，可能需要此客户端尚未支持的宿主功能"
        return ClassifiedFailure(FailureKind.UNSUPPORTED_FORMAT, stage, source.name, reason)
    }
}
