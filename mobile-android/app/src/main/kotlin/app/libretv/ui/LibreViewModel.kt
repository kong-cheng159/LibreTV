package app.libretv.ui

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import app.libretv.data.CatalogGateway
import app.libretv.data.HttpCatalogGateway
import app.libretv.data.CompatibleCatalogGateway
import app.libretv.data.MobileRepository
import app.libretv.data.ExternalLibraryClient
import app.libretv.data.StoredSource
import app.libretv.download.OfflineDownloader
import app.libretv.download.TaskStatus
import app.libretv.playback.PlayPhase
import app.libretv.source.ClassifiedFailure
import app.libretv.source.DetailLoad
import app.libretv.source.FailureKind
import app.libretv.source.SourceOutcome
import app.libretv.source.SourcePolicy
import app.libretv.source.SubscriptionClient
import app.libretv.source.SubscriptionFetchException
import app.libretv.source.probeSource
import app.libretv.ui.state.AppEvent
import app.libretv.ui.state.AppState
import app.libretv.ui.state.HomeFeedUi
import app.libretv.ui.state.Overlay
import app.libretv.ui.state.initialState
import app.libretv.ui.state.reduce
import kotlinx.coroutines.Job
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

class LibreViewModel(
    formFactor: FormFactor,
    private val repository: MobileRepository,
    private val offlineDownloader: OfflineDownloader,
    private val externalLibraryClient: ExternalLibraryClient = ExternalLibraryClient(),
    private val gateway: CatalogGateway = HttpCatalogGateway(),
) : ViewModel() {
    private val _state = MutableStateFlow(initialState(formFactor).copy(sources = listOf(
        StoredSource("360zy", "360资源站", apiUrl = "https://360zy.com/api.php/provide/vod/"),
    )))
    val state: StateFlow<AppState> = _state.asStateFlow()
    private val _finish = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val finish: SharedFlow<Unit> = _finish.asSharedFlow()

    private var searchJob: Job? = null
    private var homeFeedJob: Job? = null
    private var homeCategoriesJob: Job? = null
    private var detailJob: Job? = null
    private var playbackResolveJob: Job? = null
    private var externalLibraryJob: Job? = null
    private var subscriptionJob: Job? = null
    private val subscriptionClient = SubscriptionClient()
    private val subscriptionWrites = Mutex()
    private val snapshotWrites = Mutex()
    private val downloadJobs = mutableMapOf<String, Job>()

    init {
        viewModelScope.launch(Dispatchers.IO) {
            val snapshot = repository.load()
            val restoredSources = if (snapshot.sources.isEmpty()) {
                listOf(StoredSource("360zy", "360资源站", apiUrl = "https://360zy.com/api.php/provide/vod/"))
            } else snapshot.sources
            _state.value = _state.value.copy(
                sources = restoredSources,
                favorites = snapshot.favorites,
                history = snapshot.history,
                downloads = snapshot.downloads,
                prefs = snapshot.prefs,
                subscription = _state.value.subscription.copy(urls = snapshot.subscriptionUrls),
            )
            snapshotWrites.withLock { repository.persist(_state.value) }
            withContext(Dispatchers.Main) { launchHomeFeed(restoredSources) }
        }
    }

    private fun launchHomeFeed(
        sources: List<StoredSource>,
        categoryId: String? = null,
        page: Int = 1,
        filters: Map<String, String> = emptyMap(),
    ) {
        homeFeedJob?.cancel()
        val source = sources.firstOrNull { it.enabled }
        val previous = _state.value.homeFeed
        if (source == null) {
            homeCategoriesJob?.cancel()
            _state.value = _state.value.copy(homeFeed = HomeFeedUi())
            return
        }
        val changed = previous.sourceId != source.sourceId
        val feed = if (changed) HomeFeedUi(sourceName = source.name, sourceId = source.sourceId) else previous
        val sameCategory = !changed && categoryId == previous.categoryId
        _state.value = _state.value.copy(homeFeed = feed.copy(
            items = emptyList(),
            loading = true,
            error = null,
            categoryId = categoryId,
            page = page,
            pageCount = if (sameCategory && filters == previous.filters) previous.pageCount else null,
            filterGroups = if (sameCategory) previous.filterGroups else feed.categories.firstOrNull { it.id == categoryId }?.filters.orEmpty(),
            filters = filters,
            yearOptions = if (sameCategory) previous.yearOptions else emptyList(),
            yearFilteredOnPage = false,
        ))
        if (changed) {
            homeCategoriesJob?.cancel()
            homeCategoriesJob = viewModelScope.launch {
                val categories = try {
                    withContext(Dispatchers.IO) { gateway.categories(source) }
                } catch (error: Exception) {
                    if (error is kotlinx.coroutines.CancellationException) throw error
                    emptyList()
                }
                val current = _state.value
                if (current.homeFeed.sourceId == source.sourceId) {
                    _state.value = current.copy(homeFeed = current.homeFeed.copy(categories = categories))
                }
            }
        }
        homeFeedJob = viewModelScope.launch {
            try {
                val outcome = withContext(Dispatchers.IO) {
                    gateway.browse(source, categoryId, page, filters)
                }
                onEvent(AppEvent.HomeFeedArrived(source.name, outcome.hits, outcome.failure?.detail, outcome.pageCount, outcome.catalogFilters))
            } catch (error: Exception) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                onEvent(AppEvent.HomeFeedArrived(source.name, emptyList(), error.message ?: "首页数据加载失败"))
            }
        }
    }

    fun onEvent(event: AppEvent) {
        val previous = _state.value
        val result = reduce(previous, event, System.currentTimeMillis())
        _state.value = result.state
        val player = result.state.player
        if (player == null || result.state.overlay != Overlay.PLAYER) playbackResolveJob?.cancel()
        else if (player.generation != previous.player?.generation && player.request == null && player.phase == PlayPhase.RESOLVING) {
            resolvePlayback(result.state)
        }
        if (previous.sources != result.state.sources || previous.history != result.state.history ||
            previous.favorites != result.state.favorites || previous.prefs != result.state.prefs ||
            previous.downloads != result.state.downloads
        ) {
            viewModelScope.launch(Dispatchers.IO) {
                snapshotWrites.withLock { repository.persist(_state.value) }
            }
        }
        val oldUrls = previous.subscription.urls
        val newUrls = result.state.subscription.urls
        if (oldUrls != newUrls) {
            val changed = (oldUrls - newUrls) + (newUrls - oldUrls)
            viewModelScope.launch(Dispatchers.IO) {
                subscriptionWrites.withLock {
                    changed.forEach { url ->
                        repository.setSubscriptionSaved(url, url in _state.value.subscription.urls)
                    }
                }
            }
        }
        if (result.finish) _finish.tryEmit(Unit)
        when (event) {
            is AppEvent.FetchSubscription -> {
                val request = result.state.subscription
                if (request.requestId != previous.subscription.requestId && request.pendingUrl != null) {
                    fetchSubscription(request.requestId, request.pendingUrl)
                }
            }
            AppEvent.SubmitSearch -> launchSearch()
            is AppEvent.OpenHit, is AppEvent.ContinueWatching -> launchDetail()
            is AppEvent.DownloadEpisodes -> startDownloads(result.state)
            is AppEvent.SearchSourceFilter -> {
                val source = result.state.sources.firstOrNull { it.enabled && (event.sourceId == null || it.sourceId == event.sourceId) }
                launchHomeFeed(listOfNotNull(source))
                if (source != null) {
                    val search = result.state.search
                    if (search.query.isNotBlank() && search.board.query == search.query.trim()) {
                        onEvent(AppEvent.SubmitSearch)
                    }
                }
            }
            is AppEvent.SelectHomeCategory -> {
                val feed = result.state.homeFeed
                val source = result.state.sources.firstOrNull { it.enabled && it.sourceId == feed.sourceId }
                if (source != null && (event.categoryId == null || feed.categories.any { it.id == event.categoryId })) {
                    launchHomeFeed(listOf(source), event.categoryId)
                }
            }
            is AppEvent.SelectHomePage -> {
                val feed = result.state.homeFeed
                val source = result.state.sources.firstOrNull { it.enabled && it.sourceId == feed.sourceId }
                if (source != null && !feed.loading && event.page in 1..(feed.pageCount ?: 1)) {
                    launchHomeFeed(listOf(source), feed.categoryId, event.page, feed.filters)
                }
            }
            is AppEvent.SelectHomeFilter -> {
                val feed = result.state.homeFeed
                val source = result.state.sources.firstOrNull { it.enabled && it.sourceId == feed.sourceId }
                val group = feed.filterGroups.firstOrNull { it.key == event.key }
                val allowed = when {
                    group != null -> event.value == null || group.options.any { it.value == event.value }
                    event.key == "year" -> event.value == null || event.value in feed.yearOptions
                    else -> false
                }
                if (source != null && allowed) {
                    val filters = if (event.value == null) feed.filters - event.key else feed.filters + (event.key to event.value)
                    launchHomeFeed(listOf(source), feed.categoryId, filters = filters)
                }
            }
            AppEvent.ProbeSources -> launchSourceHealth(result.state.sources)
            is AppEvent.ApproveSpider, is AppEvent.SetSourceEnabled, AppEvent.ConfirmImport -> {
                if (previous.sources != result.state.sources) {
                    val selectedId = result.state.search.sourceFilterId
                    val active = result.state.sources.filter { it.enabled && (selectedId == null || it.sourceId == selectedId) }
                    launchHomeFeed(active.ifEmpty { result.state.sources.filter { it.enabled } })
                }
            }
            is AppEvent.BrowseExternalLibrary -> loadExternalLibrary(event)
            else -> Unit
        }
    }

    private fun resolvePlayback(state: AppState) {
        val player = state.player ?: return
        playbackResolveJob?.cancel()
        playbackResolveJob = viewModelScope.launch {
            val source = state.sources.firstOrNull { it.sourceId == player.sourceId }
            val line = state.detail?.detail?.lines?.firstOrNull { it.key == player.lineKey }
            val episode = line?.episodes?.firstOrNull { it.key == player.episodeKey }
            val request = if (source != null && episode != null) try {
                withContext(Dispatchers.IO) { gateway.resolvePlayback(source, line.name, episode) }
            } catch (error: Exception) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                null
            } else null
            if (request != null) onEvent(AppEvent.PlaybackResolved(player.generation, request))
            else onEvent(AppEvent.PlayerFailed(player.generation, FailureKind.UNSUPPORTED_FORMAT))
        }
    }

    private fun fetchSubscription(requestId: Long, url: String) {
        subscriptionJob?.cancel()
        subscriptionJob = viewModelScope.launch {
            try {
                val fetched = withContext(Dispatchers.IO) { subscriptionClient.fetch(url) }
                onEvent(AppEvent.SubscriptionFetched(requestId, fetched.text, finalUrl = fetched.finalUrl))
            } catch (error: Exception) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                val message = (error as? SubscriptionFetchException)?.message
                onEvent(AppEvent.SubscriptionFetched(requestId, null, message ?: "无法获取订阅，请检查网络后重试"))
            }
        }
    }

    private fun launchSourceHealth(sources: List<StoredSource>) {
        viewModelScope.launch {
            sources.filter { it.enabled }.forEach { source ->
                launch { onEvent(AppEvent.SourceHealthArrived(probeSource(source))) }
            }
        }
    }

    private fun loadExternalLibrary(event: AppEvent.BrowseExternalLibrary) {
        val config = _state.value.externalLibraries.firstOrNull { it.id == event.id } ?: return
        externalLibraryJob?.cancel()
        externalLibraryJob = viewModelScope.launch {
            val loaded = try {
                withContext(Dispatchers.IO) { externalLibraryClient.browse(config, event.query) }
            } catch (error: Exception) {
                onEvent(AppEvent.ExternalLibraryLoaded(event.id, emptyList(), error.message ?: "媒体库请求失败"))
                return@launch
            }
            onEvent(AppEvent.ExternalLibraryLoaded(event.id, loaded))
        }
    }

    private fun startDownloads(snapshot: AppState) {
        snapshot.downloads.tasks
            .filter { it.status == TaskStatus.QUEUED && it.mediaUrl != null && it.id !in downloadJobs }
            .forEach { task ->
                downloadJobs[task.id] = viewModelScope.launch {
                    try {
                        val file = offlineDownloader.download(task) { bytes, expected ->
                            onEvent(AppEvent.DownloadProgress(task.id, bytes, System.currentTimeMillis()))
                        }
                        onEvent(AppEvent.DownloadFinished(task.id, verified = true, localPath = file.absolutePath))
                    } catch (error: Exception) {
                        onEvent(AppEvent.DownloadProblem(task.id, TaskStatus.FAILED, error.message ?: "下载失败"))
                    } finally {
                        downloadJobs.remove(task.id)
                    }
                }
            }
    }

    private fun launchSearch() {
        searchJob?.cancel()
        val snapshot = _state.value
        val board = snapshot.search.board
        if (board.expectedSourceIds.isEmpty()) return
        val targets = snapshot.sources.filter { it.sourceId in board.expectedSourceIds }
        searchJob = viewModelScope.launch {
            val gate = Semaphore(SourcePolicy.MAX_PARALLEL)
            targets.forEach { source ->
                launch {
                    gate.withPermit {
                        val outcome = try {
                            withContext(Dispatchers.IO) { gateway.search(source, board.query) }
                        } catch (error: Exception) {
                            SourceOutcome(
                                source.sourceId,
                                source.name,
                                emptyList(),
                                ClassifiedFailure(FailureKind.UNREACHABLE, "search", source.name, "请求失败"),
                            ).also { if (error is kotlinx.coroutines.CancellationException) throw error }
                        }
                        onEvent(AppEvent.SearchOutcomeArrived(board.generation, outcome))
                    }
                }
            }
        }
    }

    private fun launchDetail() {
        val detail = _state.value.detail ?: return
        if (!detail.loading) return
        val source = _state.value.sources.firstOrNull { it.sourceId == detail.sourceId } ?: return
        val requestId = detail.requestId
        detailJob?.cancel()
        detailJob = viewModelScope.launch {
            val load = try {
                withContext(Dispatchers.IO) { gateway.detail(source, detail.vodId) }
            } catch (error: Exception) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                DetailLoad.Err(ClassifiedFailure(FailureKind.UNREACHABLE, "detail", source.name, "请求失败"))
            }
            when (load) {
                is DetailLoad.Ok -> onEvent(AppEvent.DetailArrived(requestId, load.detail))
                is DetailLoad.Err -> onEvent(AppEvent.DetailFailed(requestId, load.failure))
            }
        }
    }

    companion object {
        fun factory(formFactor: FormFactor, context: Context): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T =
                    LibreViewModel(
                        formFactor,
                        MobileRepository(context.applicationContext),
                        OfflineDownloader(context.applicationContext),
                        gateway = CompatibleCatalogGateway(context.applicationContext),
                    ) as T
            }
    }
}
