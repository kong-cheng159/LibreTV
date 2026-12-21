package app.libretv.download

import java.util.Locale

enum class TaskStatus {
    QUEUED,
    DOWNLOADING,
    PAUSED,
    COMPLETED,
    WAITING_NETWORK,
    INSUFFICIENT_SPACE,
    PERMISSION_INVALID,
    SOURCE_INVALID,
    FAILED,
}

data class DownloadKey(
    val sourceId: String,
    val vodId: String,
    val lineKey: String,
    val episodeKey: String,
    val quality: String,
) {
    val id: String get() = listOf(sourceId, vodId, lineKey, episodeKey, quality).joinToString("|")
    val groupId: String get() = "$sourceId|$vodId"
}

data class ByteSample(val atMs: Long, val bytes: Long)

data class DownloadTask(
    val id: String,
    val key: DownloadKey,
    val seriesTitle: String,
    val episodeTitle: String,
    val status: TaskStatus,
    val pausedByUser: Boolean,
    val bytesDone: Long,
    val bytesExpected: Long?,
    val samples: List<ByteSample>,
    val speedBps: Long?,
    val integrityVerified: Boolean,
    val failureReason: String?,
    val mediaUrl: String? = null,
    val localPath: String? = null,
)

data class NewDownload(
    val key: DownloadKey,
    val seriesTitle: String,
    val episodeTitle: String,
    val bytesExpected: Long?,
    val mediaUrl: String? = null,
)

data class DownloadQueueState(
    val tasks: List<DownloadTask> = emptyList(),
    val globalPause: Boolean = false,
    val concurrency: Int = 2,
)

data class SubmitReport(
    val state: DownloadQueueState,
    val added: Int,
    val skipped: Int,
)

data class DownloadTotals(
    val bytesDone: Long,
    val knownExpected: Long,
    val undetermined: Boolean,
)

data class DeletionPlan(
    val removeAssetIds: List<String>,
    val sharedAssetIds: List<String>,
)

data class OfflineAsset(val assetId: String, val taskIds: Set<String>)

private const val SPEED_WINDOW_MS = 3_000L

fun submitAll(state: DownloadQueueState, items: List<NewDownload>, waitingForNetwork: Boolean): SubmitReport {
    val existing = state.tasks.map { it.id }.toMutableSet()
    val created = mutableListOf<DownloadTask>()
    var skipped = 0
    for (item in items) {
        if (!existing.add(item.key.id)) {
            skipped++
            continue
        }
        created += DownloadTask(
            id = item.key.id,
            key = item.key,
            seriesTitle = item.seriesTitle,
            episodeTitle = item.episodeTitle,
            status = if (waitingForNetwork) TaskStatus.WAITING_NETWORK else TaskStatus.QUEUED,
            pausedByUser = false,
            bytesDone = 0,
            bytesExpected = item.bytesExpected,
            samples = emptyList(),
            speedBps = null,
            integrityVerified = false,
            failureReason = null,
            mediaUrl = item.mediaUrl,
        )
    }
    return SubmitReport(schedule(state.copy(tasks = state.tasks + created)), created.size, skipped)
}

fun pauseAll(state: DownloadQueueState): DownloadQueueState {
    val tasks = state.tasks.map { task ->
        if (task.status == TaskStatus.DOWNLOADING) {
            task.copy(status = TaskStatus.PAUSED, speedBps = null, samples = emptyList())
        } else {
            task
        }
    }
    return state.copy(globalPause = true, tasks = tasks)
}

fun resumeAll(state: DownloadQueueState): DownloadQueueState {
    val tasks = state.tasks.map { task ->
        if (task.status == TaskStatus.PAUSED && !task.pausedByUser) task.copy(status = TaskStatus.QUEUED) else task
    }
    return schedule(state.copy(globalPause = false, tasks = tasks))
}

fun pauseOne(state: DownloadQueueState, id: String): DownloadQueueState {
    val tasks = state.tasks.map { task ->
        if (task.id == id && task.status != TaskStatus.COMPLETED) {
            task.copy(status = TaskStatus.PAUSED, pausedByUser = true, speedBps = null, samples = emptyList())
        } else {
            task
        }
    }
    return schedule(state.copy(tasks = tasks))
}

fun resumeOne(state: DownloadQueueState, id: String): DownloadQueueState {
    val tasks = state.tasks.map { task ->
        if (task.id == id && task.pausedByUser) task.copy(status = TaskStatus.QUEUED, pausedByUser = false) else task
    }
    return schedule(state.copy(tasks = tasks))
}

fun recordProgress(state: DownloadQueueState, id: String, bytesDone: Long, nowMs: Long): DownloadQueueState {
    val tasks = state.tasks.map { task ->
        if (task.id != id) {
            task
        } else {
            val samples = (task.samples + ByteSample(nowMs, bytesDone)).filter { nowMs - it.atMs <= SPEED_WINDOW_MS }
            val speed = if (task.status == TaskStatus.DOWNLOADING) speedBps(samples, nowMs) else null
            task.copy(
                status = if (task.status == TaskStatus.QUEUED) TaskStatus.DOWNLOADING else task.status,
                bytesDone = bytesDone.coerceAtLeast(0),
                samples = samples,
                speedBps = speed,
            )
        }
    }
    return state.copy(tasks = tasks)
}

fun markProblem(state: DownloadQueueState, id: String, status: TaskStatus, reason: String): DownloadQueueState {
    val tasks = state.tasks.map { task ->
        if (task.id == id) {
            task.copy(status = status, speedBps = null, samples = emptyList(), failureReason = reason, integrityVerified = false)
        } else {
            task
        }
    }
    return schedule(state.copy(tasks = tasks))
}

fun markComplete(state: DownloadQueueState, id: String, verified: Boolean, localPath: String? = null): DownloadQueueState {
    val tasks = state.tasks.map { task ->
        if (task.id != id) {
            task
        } else if (!verified) {
            task.copy(
                status = TaskStatus.FAILED,
                integrityVerified = false,
                speedBps = null,
                samples = emptyList(),
                failureReason = "文件未完整提交",
            )
        } else {
            task.copy(status = TaskStatus.COMPLETED, integrityVerified = true, speedBps = null, samples = emptyList(), failureReason = null, localPath = localPath ?: task.localPath)
        }
    }
    return schedule(state.copy(tasks = tasks))
}

fun deleteTask(state: DownloadQueueState, id: String): DownloadQueueState =
    schedule(state.copy(tasks = state.tasks.filterNot { it.id == id }))

fun applyWifiPolicy(state: DownloadQueueState, wifiOnly: Boolean): DownloadQueueState {
    val tasks = state.tasks.map { task ->
        when {
            wifiOnly && (task.status == TaskStatus.QUEUED || task.status == TaskStatus.DOWNLOADING) ->
                task.copy(status = TaskStatus.WAITING_NETWORK, speedBps = null, samples = emptyList())
            !wifiOnly && task.status == TaskStatus.WAITING_NETWORK && !task.pausedByUser ->
                task.copy(status = TaskStatus.QUEUED)
            else -> task
        }
    }
    return schedule(state.copy(tasks = tasks))
}

fun restoreAfterRestart(state: DownloadQueueState): DownloadQueueState {
    val tasks = state.tasks.map { task ->
        when {
            task.status == TaskStatus.COMPLETED && !task.integrityVerified ->
                task.copy(status = TaskStatus.FAILED, failureReason = "文件未完整提交", speedBps = null, samples = emptyList())
            task.status == TaskStatus.DOWNLOADING ->
                task.copy(
                    status = if (task.pausedByUser) TaskStatus.PAUSED else TaskStatus.QUEUED,
                    speedBps = null,
                    samples = emptyList(),
                )
            else -> task.copy(speedBps = null, samples = emptyList())
        }
    }
    return schedule(state.copy(tasks = tasks))
}

fun schedule(state: DownloadQueueState): DownloadQueueState {
    if (state.globalPause) {
        val tasks = state.tasks.map { task ->
            if (task.status == TaskStatus.DOWNLOADING) {
                task.copy(status = TaskStatus.PAUSED, speedBps = null, samples = emptyList())
            } else {
                task
            }
        }
        return state.copy(tasks = tasks)
    }
    var slots = state.concurrency.coerceAtLeast(1) - state.tasks.count { it.status == TaskStatus.DOWNLOADING }
    if (slots < 0) slots = 0
    val tasks = state.tasks.map { task ->
        if (slots > 0 && task.status == TaskStatus.QUEUED && !task.pausedByUser) {
            slots--
            task.copy(status = TaskStatus.DOWNLOADING)
        } else {
            task
        }
    }
    return state.copy(tasks = tasks)
}

fun speedBps(samples: List<ByteSample>, nowMs: Long, windowMs: Long = SPEED_WINDOW_MS): Long? {
    val window = samples.filter { nowMs - it.atMs <= windowMs }.sortedBy { it.atMs }
    if (window.size < 2) return null
    val delta = window.last().bytes - window.first().bytes
    val elapsed = window.last().atMs - window.first().atMs
    if (delta <= 0 || elapsed <= 0) return null
    return delta * 1000 / elapsed
}

fun etaMillis(task: DownloadTask): Long? {
    val speed = task.speedBps ?: return null
    val expected = task.bytesExpected ?: return null
    val remain = expected - task.bytesDone
    if (speed <= 0 || remain <= 0) return null
    return remain * 1000 / speed
}

fun totals(tasks: List<DownloadTask>): DownloadTotals = DownloadTotals(
    bytesDone = tasks.sumOf { it.bytesDone },
    knownExpected = tasks.sumOf { it.bytesExpected ?: 0L },
    undetermined = tasks.any { it.bytesExpected == null },
)

fun spaceMessage(expectedBytes: Long?, availableBytes: Long?): String? {
    if (expectedBytes == null) return "大小未确定"
    if (availableBytes == null) return null
    if (availableBytes < expectedBytes) return "可用空间不足"
    return null
}

fun deletionPlan(taskId: String, assets: List<OfflineAsset>): DeletionPlan {
    val owned = assets.filter { taskId in it.taskIds }
    return DeletionPlan(
        removeAssetIds = owned.filter { it.taskIds.size == 1 }.map { it.assetId },
        sharedAssetIds = owned.filter { it.taskIds.size > 1 }.map { it.assetId },
    )
}

fun canPlayOffline(task: DownloadTask): Boolean =
    task.status == TaskStatus.COMPLETED && task.integrityVerified

fun formatBytes(bytes: Long): String {
    if (bytes < 1024) return "$bytes B"
    val kb = bytes / 1024.0
    if (kb < 1024) return String.format(Locale.US, "%.1f KB", kb)
    val mb = kb / 1024.0
    if (mb < 1024) return String.format(Locale.US, "%.1f MB", mb)
    return String.format(Locale.US, "%.1f GB", mb / 1024.0)
}

fun formatEta(millis: Long?): String? {
    if (millis == null) return null
    val seconds = millis / 1000
    return "%d:%02d".format(Locale.US, seconds / 60, seconds % 60)
}

fun statusText(status: TaskStatus): String = when (status) {
    TaskStatus.QUEUED -> "排队"
    TaskStatus.DOWNLOADING -> "下载中"
    TaskStatus.PAUSED -> "已暂停"
    TaskStatus.COMPLETED -> "已完成"
    TaskStatus.WAITING_NETWORK -> "等待网络"
    TaskStatus.INSUFFICIENT_SPACE -> "空间不足"
    TaskStatus.PERMISSION_INVALID -> "没有存储权限"
    TaskStatus.SOURCE_INVALID -> "源地址失效"
    TaskStatus.FAILED -> "失败"
}
