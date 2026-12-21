package app.libretv.playback

import app.libretv.source.MediaKind
import app.libretv.source.ParsedEpisode
import app.libretv.source.ParsedLine

const val AUTO_VIDEO_QUALITY = "auto"

private val episodeNumbers = Regex("\\d+")

fun matchingLineEpisode(currentLine: ParsedLine?, currentKey: String, targetLine: ParsedLine): ParsedEpisode? {
    val index = currentLine?.episodes?.indexOfFirst { it.key == currentKey } ?: return null
    if (index < 0) return null
    val currentTitle = currentLine.episodes[index].title.trim()
    targetLine.episodes.firstOrNull { it.title.trim().equals(currentTitle, ignoreCase = true) }?.let { return it }

    val numbers = episodeNumbers.findAll(currentTitle).mapNotNull { it.value.toLongOrNull() }.toList()
    if (numbers.isNotEmpty()) {
        val matches = targetLine.episodes.filter { episode ->
            episodeNumbers.findAll(episode.title).mapNotNull { it.value.toLongOrNull() }.toList() == numbers
        }
        matches.singleOrNull()?.let { return it }
    }
    if (currentLine.episodes.size == 1 && targetLine.episodes.size == 1) return targetLine.episodes.single()
    return null
}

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
    val subtitleUri: String? = null,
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
