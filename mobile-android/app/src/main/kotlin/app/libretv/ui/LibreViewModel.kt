package app.libretv.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import app.libretv.data.FakeCatalogGateway
import app.libretv.playback.PlayPhase
import app.libretv.source.ClassifiedFailure
import app.libretv.source.DetailLoad
import app.libretv.source.FailureKind
import app.libretv.source.SourceOutcome
import app.libretv.source.SourcePolicy
import app.libretv.ui.state.AppEvent
import app.libretv.ui.state.AppState
import app.libretv.ui.state.initialState
import app.libretv.ui.state.reduce
import kotlinx.coroutines.Job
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
import kotlinx.coroutines.sync.withPermit

class LibreViewModel(
    formFactor: FormFactor,
    private val gateway: FakeCatalogGateway = FakeCatalogGateway(),
) : ViewModel() {
    private val _state = MutableStateFlow(initialState(formFactor))
    val state: StateFlow<AppState> = _state.asStateFlow()
    private val _finish = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val finish: SharedFlow<Unit> = _finish.asSharedFlow()

    private var searchJob: Job? = null
    private var detailJob: Job? = null
    private var readyJob: Job? = null
    private var tickerJob: Job? = null
    private var armedGeneration: Long? = null

    fun onEvent(event: AppEvent) {
        val result = reduce(_state.value, event, System.currentTimeMillis())
        _state.value = result.state
        if (result.finish) _finish.tryEmit(Unit)
        when (event) {
            AppEvent.SubmitSearch -> launchSearch()
            is AppEvent.OpenHit, is AppEvent.ContinueWatching -> launchDetail()
            else -> Unit
        }
        syncPlayer()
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
                            gateway.search(source, board.query)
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
                gateway.detail(source, detail.vodId)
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

    private fun syncPlayer() {
        val player = _state.value.player
        if (player == null) {
            readyJob?.cancel()
            armedGeneration = null
        } else if (player.phase == PlayPhase.RESOLVING && armedGeneration != player.generation) {
            readyJob?.cancel()
            armedGeneration = player.generation
            val generation = player.generation
            readyJob = viewModelScope.launch {
                delay(150)
                onEvent(AppEvent.PlayerReady(generation, 600_000))
            }
        }
        val playing = _state.value.player
        if (playing?.phase == PlayPhase.PLAYING) {
            if (tickerJob?.isActive != true) {
                tickerJob = viewModelScope.launch {
                    while (isActive) {
                        delay(500)
                        val current = _state.value.player ?: break
                        if (current.phase != PlayPhase.PLAYING) break
                        onEvent(AppEvent.Tick(current.generation, current.positionMs + 500))
                    }
                }
            }
        } else {
            tickerJob?.cancel()
        }
    }

    companion object {
        fun factory(formFactor: FormFactor): ViewModelProvider.Factory =
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>): T =
                    LibreViewModel(formFactor) as T
            }
    }
}
