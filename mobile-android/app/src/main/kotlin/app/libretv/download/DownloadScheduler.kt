package app.libretv.download

import android.content.Context
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager

object DownloadScheduler {
    fun enqueue(context: Context, task: DownloadTask, wifiOnly: Boolean = false) {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
            .build()
        val request = OneTimeWorkRequestBuilder<DownloadWorker>()
            .setInputData(Data.Builder().putString(DownloadWorker.KEY_TASK_ID, task.id).build())
            .setConstraints(constraints)
            .addTag("libretv-download")
            .addTag(task.id)
            .build()
        WorkManager.getInstance(context.applicationContext).enqueue(request)
    }
}
