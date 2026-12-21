@file:OptIn(androidx.media3.common.util.UnstableApi::class)

package app.libretv.playback

import android.content.Context
import android.net.Uri
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.C
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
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
        val item = MediaItem.Builder().setUri(request.url)
            .apply { if (request.kind == app.libretv.source.MediaKind.HLS) setMimeType("application/x-mpegURL") }
            .apply {
                request.subtitleUri?.let { subtitle ->
                    val mime = if (subtitle.substringBefore('?').lowercase().endsWith(".vtt")) "text/vtt" else "application/x-subrip"
                    setSubtitleConfigurations(listOf(MediaItem.SubtitleConfiguration.Builder(Uri.parse(subtitle)).setMimeType(mime).setLanguage("und").setSelectionFlags(androidx.media3.common.C.SELECTION_FLAG_DEFAULT).build()))
                }
            }
            .build()
        created.setMediaItem(item)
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

    fun audioTrackLabels(): List<String> = player?.currentTracks?.groups.orEmpty()
        .filter { it.type == C.TRACK_TYPE_AUDIO }
        .flatMap { group -> (0 until group.length).map { index -> group.mediaTrackGroup.getFormat(index).label ?: "音轨 ${index + 1}" } }

    fun selectAudioTrack(index: Int) {
        val audioGroup = player?.currentTracks?.groups.orEmpty().firstOrNull { it.type == C.TRACK_TYPE_AUDIO } ?: return
        if (index !in 0 until audioGroup.length) return
        player?.trackSelectionParameters = player?.trackSelectionParameters?.buildUpon()
            ?.setOverrideForType(TrackSelectionOverride(audioGroup.mediaTrackGroup, index))
            ?.build() ?: return
    }

    private data class VideoTrack(val group: Tracks.Group, val index: Int, val height: Int, val bitrate: Int) {
        val qualityId: String get() = "${height}p"
    }

    private fun videoTracks(): List<VideoTrack> = player?.currentTracks?.groups.orEmpty()
        .filter { it.type == C.TRACK_TYPE_VIDEO }
        .flatMap { group ->
            (0 until group.length).mapNotNull { index ->
                val format = group.getTrackFormat(index)
                if (!group.isTrackSupported(index) || format.height <= 0) null
                else VideoTrack(group, index, format.height, format.bitrate)
            }
        }

    fun videoQualityOptions(): List<String> = videoTracks()
        .sortedByDescending { it.height }
        .map { it.qualityId }
        .distinct()

    fun selectVideoQuality(qualityId: String?) {
        val exo = player ?: return
        val selected = videoTracks().filter { it.qualityId == qualityId }.maxByOrNull { it.bitrate }
        val current = exo.trackSelectionParameters
        val builder = current.buildUpon().clearOverridesOfType(C.TRACK_TYPE_VIDEO)
        if (selected != null) {
            builder.setOverrideForType(TrackSelectionOverride(selected.group.mediaTrackGroup, selected.index))
        }
        val updated = builder.build()
        if (updated != current) exo.trackSelectionParameters = updated
    }

    override fun release() {
        player?.release()
        player = null
    }
}
