package app.libretv.download

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import app.libretv.data.MobileRepository
import kotlin.math.absoluteValue

class DownloadWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val id = inputData.getString(KEY_TASK_ID) ?: return Result.failure()
        val repository = MobileRepository(applicationContext)
        val task = repository.load().downloads.tasks.firstOrNull { it.id == id } ?: return Result.failure()
        if (task.mediaUrl.isNullOrBlank()) return Result.failure()
        setForeground(createForegroundInfo(task, 0L, task.bytesExpected))
        return try {
            val downloading = task.copy(status = TaskStatus.DOWNLOADING)
            repository.updateDownload(downloading)
            val file = OfflineDownloader(applicationContext).download(downloading) { bytes, expected ->
                repository.updateDownload(downloading.copy(bytesDone = bytes, bytesExpected = expected))
                setProgress(androidx.work.workDataOf("bytes" to bytes, "expected" to (expected ?: -1L)))
                setForeground(createForegroundInfo(downloading, bytes, expected))
            }
            repository.updateDownload(downloading.copy(status = TaskStatus.COMPLETED, bytesDone = file.length(), integrityVerified = true, localPath = file.absolutePath))
            Result.success()
        } catch (error: Exception) {
            repository.updateDownload(task.copy(status = TaskStatus.FAILED, failureReason = error.message ?: "下载失败"))
            if (runAttemptCount < 3) Result.retry() else Result.failure()
        }
    }

    private fun createForegroundInfo(task: DownloadTask, bytes: Long, expected: Long?): ForegroundInfo {
        val manager = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "LibreTV 下载", NotificationManager.IMPORTANCE_LOW))
        }
        val progress = expected?.takeIf { it > 0 }?.let { ((bytes * 100) / it).toInt().coerceIn(0, 100) } ?: 0
        val notification = NotificationCompat.Builder(applicationContext, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("正在下载 ${task.seriesTitle}")
            .setContentText(task.episodeTitle)
            .setProgress(100, progress, expected == null)
            .setOngoing(true)
            .build()
        return ForegroundInfo(NOTIFICATION_ID + task.id.hashCode().absoluteValue, notification)
    }

    companion object {
        const val KEY_TASK_ID = "task_id"
        private const val CHANNEL = "libretv-downloads"
        private const val NOTIFICATION_ID = 4700
    }
}
