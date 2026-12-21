package app.libretv.data

enum class ExternalLibraryKind { WEBDAV, JELLYFIN, EMBY }

data class ExternalLibraryConfig(
    val id: String,
    val name: String,
    val kind: ExternalLibraryKind,
    val baseUrl: String,
    val username: String = "",
    val token: String = "",
)
