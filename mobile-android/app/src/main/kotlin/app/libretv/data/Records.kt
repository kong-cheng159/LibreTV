package app.libretv.data

import app.libretv.source.TvBoxSource
import app.libretv.source.catalogSourceIdentity

data class StoredSource(
    val sourceId: String,
    val name: String,
    val protocol: String = "apple-cms",
    val apiUrl: String,
    val enabled: Boolean = true,
    val detailUrl: String? = null,
    val allowCleartext: Boolean = false,
    val isAdult: Boolean = false,
    val tvBox: TvBoxSource? = null,
) {
    val catalogIdentity: String get() = catalogSourceIdentity(protocol, apiUrl, tvBox)
}

data class WatchRecord(
    val sourceId: String,
    val sourceName: String,
    val vodId: String,
    val title: String,
    val cover: String?,
    val lineKey: String,
    val episodeKey: String,
    val episodeTitle: String,
    val positionMs: Long,
    val durationMs: Long?,
    val completed: Boolean,
    val updatedAtMs: Long,
)

data class FavoriteRecord(
    val sourceId: String,
    val sourceName: String,
    val vodId: String,
    val title: String,
    val cover: String?,
)

data class UserPrefs(
    val downloadConcurrency: Int = 2,
    val wifiOnly: Boolean = true,
)

fun continueItems(history: List<WatchRecord>): List<WatchRecord> {
    val seen = mutableSetOf<Pair<String, String>>()
    return history.sortedByDescending { it.updatedAtMs }.filter { seen.add(it.sourceId to it.vodId) }
}
