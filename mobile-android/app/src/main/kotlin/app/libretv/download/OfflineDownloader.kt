package app.libretv.download

import android.content.Context
import android.os.StatFs
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.RandomAccessFile
import java.net.URI

/** Resumable file downloader used for direct MP4/TS media URLs. HLS remains stream-only. */
class OfflineDownloader(
    context: Context,
    private val client: OkHttpClient = OkHttpClient.Builder().build(),
) {
    private val root = File(context.applicationContext.filesDir, "offline-media").apply { mkdirs() }

    suspend fun download(
        task: DownloadTask,
        onProgress: suspend (bytes: Long, expected: Long?) -> Unit,
    ): File = withContext(Dispatchers.IO) {
        val url = task.mediaUrl?.takeIf { it.startsWith("http://") || it.startsWith("https://") }
            ?: error("下载地址无效")
        if (url.substringBefore('?').lowercase().endsWith(".m3u8")) return@withContext downloadHls(url, task, onProgress)
        val target = File(root, "${task.id.hashCode().toUInt().toString(16)}.media")
        val partial = File(target.path + ".part")
        val existing = partial.length()
        val builder = Request.Builder().url(url)
        if (existing > 0) builder.header("Range", "bytes=$existing-")
        var lastError: Throwable? = null
        for (attempt in 0 until 3) {
            try {
                return@withContext downloadOnce(builder.build(), partial, target, existing, onProgress)
            } catch (error: java.io.IOException) {
                lastError = error
                if (attempt == 2) throw error
                kotlinx.coroutines.delay((attempt + 1) * 1_000L)
            }
        }
        throw lastError ?: IllegalStateException("下载失败")
    }

    /** Downloads a simple unencrypted HLS media playlist into a local MPEG-TS file. */
    private suspend fun downloadHls(
        url: String,
        task: DownloadTask,
        onProgress: suspend (bytes: Long, expected: Long?) -> Unit,
    ): File {
        val playlist = fetchText(url)
        val entries = playlist.lineSequence().map { it.trim() }
            .filter { it.isNotEmpty() && !it.startsWith("#") }.toList()
        if (entries.isEmpty()) error("HLS 播放列表为空")
        val first = entries.first()
        val isMaster = first.substringBefore('?').lowercase().endsWith(".m3u8")
        val mediaPlaylist = if (isMaster) fetchText(resolve(url, first)) else playlist
        val base = if (!isMaster) url else resolve(url, first)
        val segments = mediaPlaylist.lineSequence().map { it.trim() }
            .filter { it.isNotEmpty() && !it.startsWith("#") }.map { resolve(base, it) }.toList()
        if (segments.isEmpty()) error("HLS 没有可下载分片")
        if (mediaPlaylist.contains("#EXT-X-KEY")) error("加密 HLS 暂不支持离线封装")
        val target = File(root, "${task.id.hashCode().toUInt().toString(16)}.media")
        val partial = File(target.path + ".hls.part")
        if (partial.exists()) partial.delete()
        var done = 0L
        RandomAccessFile(partial, "rw").use { output ->
            segments.forEach { segment ->
                val bytes = fetchBytes(segment)
                val free = StatFs(root.absolutePath).availableBytes
                if (bytes.size.toLong() > free) error("存储空间不足，无法保存 HLS 分片")
                output.write(bytes)
                done += bytes.size
                onProgress(done, null)
            }
        }
        if (target.exists()) target.delete()
        check(partial.renameTo(target)) { "无法保存 HLS 离线文件" }
        return target
    }

    private fun fetchText(url: String): String = client.newCall(Request.Builder().url(url).build()).execute().use { response ->
        if (!response.isSuccessful) error("HLS 请求失败：HTTP ${response.code}")
        response.body?.string() ?: error("HLS 响应为空")
    }

    private fun fetchBytes(url: String): ByteArray = client.newCall(Request.Builder().url(url).build()).execute().use { response ->
        if (!response.isSuccessful) error("HLS 分片请求失败：HTTP ${response.code}")
        response.body?.bytes() ?: error("HLS 分片为空")
    }

    private fun resolve(base: String, child: String): String = URI(base).resolve(child).toString()

    private suspend fun downloadOnce(
        request: Request,
        partial: File,
        target: File,
        existing: Long,
        onProgress: suspend (bytes: Long, expected: Long?) -> Unit,
    ): File {
        return client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) error("下载请求失败：HTTP ${response.code}")
            val body = response.body ?: error("下载响应为空")
            val append = existing > 0 && response.code == 206
            val start = if (append) existing else 0L
            if (!append && partial.exists()) partial.delete()
            val expected = body.contentLength().takeIf { it >= 0 }?.let { it + start }
            val freeBytes = StatFs(root.absolutePath).availableBytes
            val required = (expected ?: 50L * 1024 * 1024) - (if (append) existing else 0L)
            if (required > freeBytes) error("存储空间不足，需要约 ${required / 1024 / 1024} MB")
            RandomAccessFile(partial, "rw").use { file ->
                file.seek(start)
                body.byteStream().use { input ->
                    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                    var done = start
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        file.write(buffer, 0, count)
                        done += count
                        onProgress(done, expected)
                    }
                }
            }
            if (target.exists()) target.delete()
            check(partial.renameTo(target)) { "无法保存离线文件" }
            target
        }
    }
}
