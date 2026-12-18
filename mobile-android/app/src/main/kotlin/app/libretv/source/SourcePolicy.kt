package app.libretv.source

object SourcePolicy {
    const val MAX_PARALLEL = 4
    const val SOURCE_TIMEOUT_MS = 12_000L
    const val MAX_VOD_SOURCES = 100
    const val MAX_IMPORT_BYTES = 2 * 1024 * 1024
    const val USER_AGENT =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"

    fun cmsRequestHeaders(): Map<String, String> = mapOf(
        "User-Agent" to USER_AGENT,
        "Accept" to "application/json",
    )
}
