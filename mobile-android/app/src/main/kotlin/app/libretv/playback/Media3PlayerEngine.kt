@file:OptIn(androidx.media3.common.util.UnstableApi::class)

package app.libretv.playback

import android.content.Context
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory

@UnstableApi
class Media3PlayerEngine(context: Context) : PlayerEngine {
    private val appContext = context.applicationContext
    var player: ExoPlayer? = null
        private set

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
        created.setMediaItem(MediaItem.Builder().setUri(request.url)
            .apply { if (request.kind == app.libretv.source.MediaKind.HLS) setMimeType("application/x-mpegURL") }
            .build())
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
