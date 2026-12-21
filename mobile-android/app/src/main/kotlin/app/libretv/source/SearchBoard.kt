package app.libretv.source

data class SourceHit(
    val sourceId: String,
    val sourceName: String,
    val vodId: String,
    val title: String,
    val cover: String?,
    val year: String?,
    val typeName: String?,
    val remarks: String?,
    val area: String? = null,
    val language: String? = null,
)

data class SourceOutcome(
    val sourceId: String,
    val sourceName: String,
    val hits: List<SourceHit>,
    val failure: ClassifiedFailure?,
    val pageCount: Int? = null,
    val catalogFilters: List<CatalogFilter> = emptyList(),
)

enum class SearchPhase {
    IDLE,
    NO_SOURCE,
    LOADING,
    PARTIAL,
    RESULTS,
    EMPTY,
    ALL_FAILED,
}

data class SearchBoard(
    val generation: Long,
    val query: String,
    val expectedSourceIds: Set<String>,
    val arrived: List<SourceOutcome>,
    val finished: Boolean,
) {
    val hits: List<SourceHit> get() = arrived.flatMap { it.hits }
    val failures: List<ClassifiedFailure> get() = arrived.mapNotNull { it.failure }
}

fun beginSearch(generation: Long, query: String, sourceIds: Set<String>): SearchBoard =
    SearchBoard(generation, query, sourceIds, emptyList(), finished = sourceIds.isEmpty())

fun arrive(board: SearchBoard, generation: Long, outcome: SourceOutcome): SearchBoard {
    if (generation != board.generation) return board
    if (outcome.sourceId !in board.expectedSourceIds) return board
    if (board.arrived.any { it.sourceId == outcome.sourceId }) return board
    val arrived = board.arrived + outcome
    return board.copy(arrived = arrived, finished = arrived.size >= board.expectedSourceIds.size)
}

fun searchPhase(board: SearchBoard): SearchPhase {
    if (board.generation == 0L) return SearchPhase.IDLE
    if (board.expectedSourceIds.isEmpty()) return SearchPhase.NO_SOURCE
    val hasHits = board.hits.isNotEmpty()
    val hasFail = board.failures.isNotEmpty()
    return when {
        !board.finished && !hasHits && !hasFail -> SearchPhase.LOADING
        !board.finished -> SearchPhase.PARTIAL
        hasHits && hasFail -> SearchPhase.PARTIAL
        hasHits -> SearchPhase.RESULTS
        hasFail -> SearchPhase.ALL_FAILED
        else -> SearchPhase.EMPTY
    }
}

fun phaseText(phase: SearchPhase): String = when (phase) {
    SearchPhase.IDLE -> ""
    SearchPhase.NO_SOURCE -> "没有启用的数据源"
    SearchPhase.LOADING -> "正在搜索"
    SearchPhase.PARTIAL -> "部分源已返回，其余仍在请求或失败"
    SearchPhase.RESULTS -> ""
    SearchPhase.EMPTY -> "没有结果"
    SearchPhase.ALL_FAILED -> "启用的源都失败了"
}
