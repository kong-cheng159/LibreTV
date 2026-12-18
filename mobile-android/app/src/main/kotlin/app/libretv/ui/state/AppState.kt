package app.libretv.ui.state

import app.libretv.data.FavoriteRecord
import app.libretv.data.StoredSource
import app.libretv.data.UserPrefs
import app.libretv.data.WatchRecord
import app.libretv.download.DownloadQueueState
import app.libretv.download.TaskStatus
import app.libretv.playback.PlayPhase
import app.libretv.playback.PlaybackRequest
import app.libretv.source.ClassifiedFailure
import app.libretv.source.DuplicateChoice
import app.libretv.source.FailureKind
import app.libretv.source.ImportPreview
import app.libretv.source.ParsedDetail
import app.libretv.source.SearchBoard
import app.libretv.source.SourceOutcome
import app.libretv.ui.FormFactor

enum class PhoneTab { HOME, DOWNLOADS, SETTINGS }

enum class TvSection { HOME, SEARCH, SOURCES, DOWNLOADS, SETTINGS }

enum class Overlay { NONE, DETAIL, PLAYER }

data class SourceEditor(
    val editingId: String? = null,
    val name: String = "",
    val url: String = "",
    val detail: String = "",
    val allowCleartext: Boolean = false,
)

data class DeletePrompt(
    val sourceId: String,
    val sourceName: String,
    val favoriteCount: Int,
    val historyCount: Int,
)

data class SearchUi(
    val query: String = "",
    val sourceFilterId: String? = null,
    val board: SearchBoard = SearchBoard(0, "", emptySet(), emptyList(), false),
    val listIndex: Int = 0,
)

data class DetailUi(
    val requestId: Long,
    val sourceId: String,
    val vodId: String,
    val titleHint: String,
    val loading: Boolean,
    val detail: ParsedDetail?,
    val failure: ClassifiedFailure?,
    val selectedLineKey: String?,
    val focusedEpisodeKey: String?,
    val pendingLineKey: String?,
    val pendingEpisodeKey: String?,
)

data class PlayerUi(
    val generation: Long,
    val sourceId: String,
    val vodId: String,
    val title: String,
    val lineKey: String,
    val episodeKey: String,
    val episodeTitle: String,
    val phase: PlayPhase,
    val positionMs: Long,
    val durationMs: Long?,
    val failure: FailureKind?,
    val qualities: List<String>,
    val qualityId: String?,
    val request: PlaybackRequest?,
)

data class AppState(
    val formFactor: FormFactor,
    val phoneTab: PhoneTab = PhoneTab.HOME,
    val managingSources: Boolean = false,
    val tvSection: TvSection = TvSection.HOME,
    val overlay: Overlay = Overlay.NONE,
    val sources: List<StoredSource> = emptyList(),
    val editor: SourceEditor = SourceEditor(),
    val importText: String = "",
    val importPreview: ImportPreview? = null,
    val duplicateChoices: Map<String, DuplicateChoice> = emptyMap(),
    val cleartextAllowed: Set<String> = emptySet(),
    val deletePrompt: DeletePrompt? = null,
    val search: SearchUi = SearchUi(),
    val detail: DetailUi? = null,
    val player: PlayerUi? = null,
    val history: List<WatchRecord> = emptyList(),
    val favorites: List<FavoriteRecord> = emptyList(),
    val downloads: DownloadQueueState = DownloadQueueState(),
    val collapsedGroups: Set<String> = emptySet(),
    val prefs: UserPrefs = UserPrefs(),
    val message: String? = null,
    val exportText: String? = null,
    val returnEpisodeKey: String? = null,
)

fun initialState(formFactor: FormFactor) = AppState(formFactor = formFactor)

sealed interface AppEvent {
    data class SelectPhoneTab(val tab: PhoneTab) : AppEvent
    data class SelectTvSection(val section: TvSection) : AppEvent
    data object OpenSources : AppEvent
    data class EditorName(val value: String) : AppEvent
    data class EditorUrl(val value: String) : AppEvent
    data class EditorDetail(val value: String) : AppEvent
    data class EditorCleartext(val value: Boolean) : AppEvent
    data object SubmitEditor : AppEvent
    data class StartEdit(val sourceId: String) : AppEvent
    data object ResetEditor : AppEvent
    data class ImportTextChanged(val value: String) : AppEvent
    data object PreviewImport : AppEvent
    data class ChooseDuplicate(val url: String, val choice: DuplicateChoice) : AppEvent
    data class AllowCleartextUrl(val url: String, val allow: Boolean) : AppEvent
    data object ConfirmImport : AppEvent
    data object CancelImport : AppEvent
    data class SetSourceEnabled(val sourceId: String, val enabled: Boolean) : AppEvent
    data class AskDeleteSource(val sourceId: String) : AppEvent
    data object ConfirmDeleteSource : AppEvent
    data object CancelDeleteSource : AppEvent
    data class SearchQueryChanged(val value: String) : AppEvent
    data class SearchSourceFilter(val sourceId: String?) : AppEvent
    data object SubmitSearch : AppEvent
    data class SearchOutcomeArrived(val generation: Long, val outcome: SourceOutcome) : AppEvent
    data class FocusSearchRow(val index: Int) : AppEvent
    data class OpenHit(val sourceId: String, val vodId: String, val title: String) : AppEvent
    data class DetailArrived(val requestId: Long, val detail: ParsedDetail) : AppEvent
    data class DetailFailed(val requestId: Long, val failure: ClassifiedFailure) : AppEvent
    data class SelectLine(val lineKey: String) : AppEvent
    data class FocusEpisode(val episodeKey: String) : AppEvent
    data class PlayEpisode(val episodeKey: String) : AppEvent
    data object ToggleFavorite : AppEvent
    data class DownloadEpisodes(val episodeKeys: Set<String>) : AppEvent
    data class PlayerReady(val generation: Long, val durationMs: Long?) : AppEvent
    data object TogglePlay : AppEvent
    data class SeekTo(val positionMs: Long) : AppEvent
    data class Tick(val generation: Long, val positionMs: Long) : AppEvent
    data object NextEpisode : AppEvent
    data object RetryPlayback : AppEvent
    data class PlayerFailed(val generation: Long, val kind: FailureKind) : AppEvent
    data class TracksReported(val generation: Long, val qualities: List<String>) : AppEvent
    data class SelectQuality(val qualityId: String) : AppEvent
    data object PauseAllDownloads : AppEvent
    data object ResumeAllDownloads : AppEvent
    data class PauseDownload(val id: String) : AppEvent
    data class ResumeDownload(val id: String) : AppEvent
    data class DeleteDownload(val id: String) : AppEvent
    data class ToggleDownloadGroup(val groupId: String) : AppEvent
    data class DownloadProgress(val id: String, val bytes: Long, val nowMs: Long) : AppEvent
    data class DownloadProblem(val id: String, val status: TaskStatus, val reason: String) : AppEvent
    data class DownloadFinished(val id: String, val verified: Boolean) : AppEvent
    data object RestoreDownloads : AppEvent
    data class PlayOffline(val id: String) : AppEvent
    data class SetConcurrency(val value: Int) : AppEvent
    data class SetWifiOnly(val enabled: Boolean) : AppEvent
    data object ExportConfig : AppEvent
    data object DismissExport : AppEvent
    data object DismissMessage : AppEvent
    data object Back : AppEvent
    data class ContinueWatching(val sourceId: String, val vodId: String, val episodeKey: String) : AppEvent
}

data class ReduceResult(val state: AppState, val finish: Boolean = false)
