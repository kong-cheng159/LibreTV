package app.libretv.data

import app.libretv.source.DetailLoad
import app.libretv.source.CatalogCategory
import app.libretv.source.SourceOutcome
import app.libretv.source.ParsedEpisode
import app.libretv.playback.PlaybackRequest

/** The catalog boundary used by the UI. Implementations can be real or deterministic test data. */
interface CatalogGateway {
    suspend fun search(source: StoredSource, query: String): SourceOutcome

    suspend fun categories(source: StoredSource): List<CatalogCategory> = emptyList()

    suspend fun browse(source: StoredSource, categoryId: String?, page: Int, filters: Map<String, String>): SourceOutcome =
        if (categoryId == null && page == 1 && filters.isEmpty()) search(source, "")
        else SourceOutcome(source.sourceId, source.name, emptyList(), null)

    suspend fun detail(source: StoredSource, vodId: String): DetailLoad

    suspend fun resolvePlayback(source: StoredSource, flag: String, episode: ParsedEpisode): PlaybackRequest? = null
}
