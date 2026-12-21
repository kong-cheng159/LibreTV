package app.libretv.data

import android.content.Context
import app.libretv.download.DownloadKey
import app.libretv.download.DownloadQueueState
import app.libretv.download.DownloadTask
import app.libretv.download.TaskStatus
import androidx.room.withTransaction
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import app.libretv.source.TvBoxSource

data class MobileSnapshot(
    val sources: List<StoredSource>,
    val favorites: List<FavoriteRecord>,
    val history: List<WatchRecord>,
    val downloads: DownloadQueueState,
    val prefs: UserPrefs,
    val subscriptionUrls: Set<String> = emptySet(),
)

class MobileRepository(context: Context) {
    private val appContext = context.applicationContext
    private val db = openDatabase(context)
    private val settings = SettingsStore(context)

    suspend fun load(): MobileSnapshot {
        val stored = db.sources().all().map { it.toStoredSource() }
        val bundled = bundledSources()
        val sources = (stored + bundled).distinctBy { it.catalogIdentity }
        return MobileSnapshot(
            sources = sources,
            favorites = db.favorites().all().map { it.toFavorite() },
            history = db.history().all().map { it.toWatchRecord() },
            downloads = DownloadQueueState(db.downloads().all().map { it.toDownloadTask() }),
            prefs = settings.prefs.first(),
            subscriptionUrls = settings.subscriptionUrls.first(),
        )
    }

    /** PC export is bundled as a safe, direct-source seed and merged by URL on startup. */
    private fun bundledSources(): List<StoredSource> = runCatching {
        val root = Json.parseToJsonElement(appContext.assets.open("pc-sources.json").bufferedReader().use { it.readText() })
        (root as? kotlinx.serialization.json.JsonArray).orEmpty().mapNotNull { element ->
            val obj = element as? JsonObject ?: return@mapNotNull null
            val url = (obj["url"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val name = (obj["name"] as? JsonPrimitive)?.contentOrNull?.ifBlank { null } ?: url
            val detail = (obj["detail"] as? JsonPrimitive)?.contentOrNull
            val cleartext = (obj["allowCleartext"] as? JsonPrimitive)?.booleanOrNull ?: url.startsWith("http://")
            StoredSource(
                sourceId = "pc_${url.hashCode().toUInt().toString(16)}",
                name = name,
                apiUrl = url,
                detailUrl = detail,
                allowCleartext = cleartext,
            )
        }
    }.getOrDefault(emptyList())

    suspend fun persist(state: app.libretv.ui.state.AppState) {
        db.withTransaction {
            db.sources().deleteAll()
            state.sources.forEach { db.sources().insert(it.toEntity()) }
            db.favorites().deleteAll()
            state.favorites.forEach { db.favorites().upsert(it.toEntity()) }
            db.history().deleteAll()
            state.history.forEach { db.history().upsert(it.toEntity()) }
            db.downloads().deleteAll()
            state.downloads.tasks.forEach { db.downloads().upsert(it.toEntity()) }
        }
        settings.setConcurrency(state.prefs.downloadConcurrency)
        settings.setWifiOnly(state.prefs.wifiOnly)
    }

    suspend fun updateDownload(task: DownloadTask) {
        db.downloads().upsert(task.toEntity())
    }

    suspend fun setSubscriptionSaved(url: String, saved: Boolean) = settings.setSubscriptionSaved(url, saved)

    private fun StoredSource.toEntity() = SourceEntity(
        sourceId, name, protocol, apiUrl, enabled, detailUrl, allowCleartext, isAdult,
        tvBox?.let { Json.encodeToString(TvBoxSource.serializer(), it) },
    )

    private fun SourceEntity.toStoredSource() = StoredSource(
        sourceId, name, protocol, apiUrl, enabled, detailUrl, allowCleartext, isAdult,
        tvBoxJson?.let { runCatching { Json.decodeFromString(TvBoxSource.serializer(), it) }.getOrNull() },
    )
    private fun FavoriteRecord.toEntity() = FavoriteEntity("$sourceId|$vodId", sourceId, sourceName, vodId, title, cover)
    private fun FavoriteEntity.toFavorite() = FavoriteRecord(sourceId, sourceName, vodId, title, cover)
    private fun WatchRecord.toEntity() = HistoryEntity("$sourceId|$vodId|$episodeKey", sourceId, sourceName, vodId, title, cover, lineKey, episodeKey, episodeTitle, positionMs, durationMs, completed, updatedAtMs)
    private fun HistoryEntity.toWatchRecord() = WatchRecord(sourceId, sourceName, vodId, title, cover, lineKey, episodeKey, episodeTitle, positionMs, durationMs, completed, updatedAtMs)
    private fun DownloadTask.toEntity() = DownloadEntity(id, key.sourceId, key.vodId, key.lineKey, key.episodeKey, key.quality, seriesTitle, episodeTitle, status.name, pausedByUser, bytesDone, bytesExpected, integrityVerified, failureReason, mediaUrl, localPath)
    private fun DownloadEntity.toDownloadTask(): DownloadTask {
        val key = DownloadKey(sourceId, vodId, lineKey, episodeKey, quality)
        return DownloadTask(id, key, seriesTitle, episodeTitle, runCatching { TaskStatus.valueOf(status) }.getOrDefault(TaskStatus.FAILED), pausedByUser, bytesDone, bytesExpected, emptyList(), null, integrityVerified, failureReason, mediaUrl, localPath)
    }
}
