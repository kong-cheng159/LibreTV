package app.libretv

import app.libretv.source.FailureKind
import app.libretv.source.FetchResult
import app.libretv.source.MediaKind
import app.libretv.source.TextTransport
import app.libretv.source.TvBoxJsonResolver
import app.libretv.source.TvBoxJsonResolverConfig
import app.libretv.source.TvBoxResolveResult
import app.libretv.source.parseTvBoxJsonResolvers
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Test

class TvBoxJsonResolverTest {
    @Test
    fun typeOneImportAndResolveKeepMediaUrlAsSingleParameter() {
        val config = Json.parseToJsonElement(
            """{"parses":[{"name":"direct JSON","type":1,"url":"https://api.example.test/resolve?target={url}&mode=direct"},{"name":"other","type":2,"url":"https://api.example.test/other"}]}""",
        ).jsonObject
        val mediaUrl = "https://media.example.test/catalog?id=12&part=2"
        val resolver = TvBoxJsonResolver(TextTransport { url, _, hosts ->
            val request = url.toHttpUrl()
            assertEquals(setOf("api.example.test"), hosts)
            assertEquals(mediaUrl, request.queryParameter("target"))
            assertEquals(setOf("target", "mode"), request.queryParameterNames)
            FetchResult(
                200,
                """{"code":200,"data":{"url":"https://media.example.test/hls/playlist","format":"application/vnd.apple.mpegurl","headers":{"User-Agent":"MediaClient","Cookie":"not-forwarded"}}}""",
                url,
                null,
            )
        })

        val result = resolver.resolve(parseTvBoxJsonResolvers(config).single(), mediaUrl)

        assertEquals(
            TvBoxResolveResult.Ok("https://media.example.test/hls/playlist", MediaKind.HLS, mapOf("User-Agent" to "MediaClient")),
            result,
        )
    }

    @Test
    fun protectedAndNonMediaResponsesDoNotBecomePlaybackRequests() {
        val endpoint = TvBoxJsonResolverConfig("direct JSON", "https://api.example.test/resolve?url=")
        val cases = listOf(
            """{"jx":1,"url":"https://media.example.test/video.mp4"}""" to FailureKind.UNSUPPORTED_FORMAT,
            """{"url":"https://media.example.test/watch.html"}""" to FailureKind.UNSUPPORTED_FORMAT,
            """{"url":"http://media.example.test/video.mp4"}""" to FailureKind.HTTP_REJECTED,
        )
        cases.forEach { (body, expected) ->
            val resolver = TvBoxJsonResolver(TextTransport { url, _, _ -> FetchResult(200, body, url, null) })
            assertEquals(
                TvBoxResolveResult.Err(expected),
                resolver.resolve(endpoint, "https://media.example.test/item"),
            )
        }
    }
}
