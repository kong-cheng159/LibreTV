package app.libretv.source

import kotlinx.serialization.Serializable

const val APPLE_CMS_JSON = "apple-cms"
const val APPLE_CMS_XML = "apple-cms-xml"
const val TVBOX_REMOTE = "tvbox-remote"
const val CATVOD_SPIDER = "catvod-spider"

@Serializable
data class TvBoxSource(
    val siteKey: String = "",
    val extension: String = "",
    val spiderClass: String? = null,
    val approvedSha256: String? = null,
    val resolvers: List<TvBoxJsonResolverConfig> = emptyList(),
    val selectedResolver: String? = null,
)

fun catalogSourceIdentity(protocol: String, apiUrl: String, metadata: TvBoxSource?): String =
    if (protocol == CATVOD_SPIDER) "$protocol|${metadata?.spiderClass}|${metadata?.siteKey}|$apiUrl"
    else apiUrl

fun needsCatalogPlayback(protocol: String, metadata: TvBoxSource?, episode: ParsedEpisode): Boolean =
    protocol == CATVOD_SPIDER || protocol == TVBOX_REMOTE ||
        (metadata?.selectedResolver != null && episode.kind == MediaKind.OTHER &&
            !episode.mediaUrl.substringBefore('?').lowercase().endsWith(".webm") &&
            !episode.mediaUrl.substringBefore('?').lowercase().endsWith(".mkv") &&
            !episode.mediaUrl.substringBefore('?').lowercase().endsWith(".mpd") &&
            !episode.mediaUrl.substringBefore('?').lowercase().endsWith(".ts"))
