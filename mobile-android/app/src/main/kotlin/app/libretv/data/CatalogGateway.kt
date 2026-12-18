package app.libretv.data

import app.libretv.source.DetailLoad
import app.libretv.source.SourceOutcome

/** The catalog boundary used by the UI. Implementations can be real or deterministic test data. */
interface CatalogGateway {
    suspend fun search(source: StoredSource, query: String): SourceOutcome

    suspend fun detail(source: StoredSource, vodId: String): DetailLoad
}
