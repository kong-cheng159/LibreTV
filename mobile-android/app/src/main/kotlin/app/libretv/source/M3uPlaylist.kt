package app.libretv.source

/** A single IPTV channel parsed from an M3U/M3U8 playlist. */
data class LiveChannel(
    val id: String,
    val name: String,
    val url: String,
    val group: String? = null,
    val logo: String? = null,
    val tvgId: String? = null,
)

data class LivePlaylist(
    val title: String? = null,
    val channels: List<LiveChannel> = emptyList(),
) {
    val groups: List<String> get() = channels.mapNotNull { it.group?.takeIf(String::isNotBlank) }.distinct()
}

/**
 * Parses the common EXTINF dialect used by IPTV providers. Invalid rows are ignored so one
 * malformed channel cannot prevent the rest of a playlist from loading.
 */
fun parseM3uPlaylist(raw: String, title: String? = null): LivePlaylist {
    val lines = raw.removePrefix("\uFEFF").lineSequence().map(String::trim).toList()
    val channels = mutableListOf<LiveChannel>()
    var pending: PendingChannel? = null
    lines.forEach { line ->
        when {
            line.startsWith("#EXTINF", ignoreCase = true) -> pending = parseExtInf(line)
            line.isNotBlank() && !line.startsWith("#") && pending != null -> {
                val url = line.trim()
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    val channel = pending!!
                    channels += LiveChannel(
                        id = channel.tvgId ?: "${channel.name}|$url",
                        name = channel.name.ifBlank { url },
                        url = url,
                        group = channel.group,
                        logo = channel.logo,
                        tvgId = channel.tvgId,
                    )
                }
                pending = null
            }
        }
    }
    return LivePlaylist(title, channels)
}

private data class PendingChannel(
    val name: String,
    val group: String?,
    val logo: String?,
    val tvgId: String?,
)

private fun parseExtInf(line: String): PendingChannel {
    val comma = line.indexOf(',')
    val name = if (comma >= 0) line.substring(comma + 1).trim() else ""
    val attributes = line.substringBefore(',').let(::parseAttributes)
    return PendingChannel(
        name = name,
        group = attributes["group-title"] ?: attributes["group"],
        logo = attributes["tvg-logo"],
        tvgId = attributes["tvg-id"],
    )
}

private fun parseAttributes(text: String): Map<String, String> {
    val result = mutableMapOf<String, String>()
    val regex = Regex("([A-Za-z0-9_-]+)\\s*=\\s*\\\"([^\\\"]*)\\\"")
    regex.findAll(text).forEach { result[it.groupValues[1].lowercase()] = it.groupValues[2].trim() }
    return result
}
