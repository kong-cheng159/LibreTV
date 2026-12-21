package app.libretv.data

import app.libretv.source.AppleCmsClient
import app.libretv.source.DetailLoad
import app.libretv.source.OkHttpTransport
import app.libretv.source.SourceOutcome

/** Production gateway for sources that use the Apple CMS JSON protocol. */
class HttpCatalogGateway : CatalogGateway {
    private val client = AppleCmsClient(OkHttpTransport())

    override suspend fun search(source: StoredSource, query: String): SourceOutcome =
        client.search(source.name, source.sourceId, source.apiUrl, source.allowCleartext, query)

    override suspend fun categories(source: StoredSource) =
        client.categories(source.name, source.apiUrl, source.allowCleartext)

    override suspend fun browse(source: StoredSource, categoryId: String?, page: Int, filters: Map<String, String>) =
        client.browse(source.name, source.sourceId, source.apiUrl, source.allowCleartext, categoryId, page, filters)

    override suspend fun detail(source: StoredSource, vodId: String): DetailLoad =
        client.detail(source.name, source.apiUrl, source.detailUrl, source.allowCleartext, vodId)
}
