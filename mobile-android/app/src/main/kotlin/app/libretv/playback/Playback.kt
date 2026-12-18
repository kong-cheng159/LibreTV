package app.libretv.playback

import app.libretv.source.MediaKind

enum class PlayPhase {
    RESOLVING,
    BUFFERING,
    PLAYING,
    PAUSED,
    COMPLETED,
    ERROR,
}

data class PlaybackRequest(
    val episodeKey: String,
    val url: String,
    val kind: MediaKind,
    val headers: Map<String, String>,
)

fun clampPosition(positionMs: Long, durationMs: Long?): Long {
    val nonNegative = positionMs.coerceAtLeast(0)
    if (durationMs == null || durationMs <= 0) return nonNegative
    return nonNegative.coerceAtMost(durationMs)
}

fun resumePosition(savedMs: Long, durationMs: Long?, completed: Boolean): Long {
    if (completed) return 0
    return clampPosition(savedMs, durationMs)
}

interface PlayerEngine {
    fun prepare(request: PlaybackRequest)
    fun play()
    fun pause()
    fun seekTo(positionMs: Long)
    fun release()
}
