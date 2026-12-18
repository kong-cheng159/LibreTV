@file:OptIn(androidx.media3.common.util.UnstableApi::class)

package app.libretv.playback

import android.content.Context
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory

/**
 * 只负责把已经筛过的地址和请求头交给 Media3。
 * 跨主机重定向时丢掉凭据的逻辑在 OkHttp 数据源请求里；ExoPlayer 自己的重定向还不做这一步。
 * 界面目前走状态机，不把这个引擎接到页面上，避免在没有设备时声称已经播出来。
 */
@UnstableApi
class Media3PlayerEngine(context: Context) : PlayerEngine {
    private val appContext = context.applicationContext
    private var player: ExoPlayer? = null

    override fun prepare(request: PlaybackRequest) {
        release()
        val http = DefaultHttpDataSource.Factory()
            .setDefaultRequestProperties(request.headers)
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(12_000)
            .setReadTimeoutMs(12_000)
        val sources = DefaultMediaSourceFactory(DefaultDataSource.Factory(appContext, http))
        val created = ExoPlayer.Builder(appContext)
            .setMediaSourceFactory(sources)
            .build()
        created.setMediaItem(MediaItem.fromUri(request.url))
        created.prepare()
        created.playWhenReady = false
        player = created
    }

    override fun play() {
        player?.play()
    }

    override fun pause() {
        player?.pause()
    }

    override fun seekTo(positionMs: Long) {
        player?.seekTo(positionMs.coerceAtLeast(0))
    }

    override fun release() {
        player?.release()
        player = null
    }
}
