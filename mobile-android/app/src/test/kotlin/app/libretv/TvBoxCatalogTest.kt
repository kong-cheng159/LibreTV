package app.libretv

import app.libretv.data.StoredSource
import app.libretv.data.commitSources
import app.libretv.source.APPLE_CMS_XML
import app.libretv.source.AppleCmsXmlGateway
import app.libretv.source.CATVOD_SPIDER
import app.libretv.source.DetailLoad
import app.libretv.source.DuplicateChoice
import app.libretv.source.FetchResult
import app.libretv.source.TVBOX_REMOTE
import app.libretv.source.TvBoxRemoteGateway
import app.libretv.source.previewImport
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TvBoxCatalogTest {
    @Test
    fun importsMultipleSitesSharingJarWithoutTrustingSubscriptionAndRevokesOnChanges() {
        fun config(extension: String) = """{
          "spider":"./plugins/sample.jar",
          "sites":[
            {"key":"one","name":"One","type":3,"api":"csp_Sample","ext":"$extension"},
            {"key":"two","name":"Two","type":3,"api":"csp_Sample","ext":"second"},
            {"key":"xml","name":"XML","type":0,"api":"./xml"},
            {"key":"remote","name":"Remote","type":4,"api":"./remote"}
          ]
        }"""
        val base = "https://example.com/tv/config.json"
        val preview = previewImport(config("original"), emptySet(), base)
        val sources = commitSources(emptyList(), preview, emptyMap(), emptySet()).sources
        assertEquals(listOf(CATVOD_SPIDER, CATVOD_SPIDER, APPLE_CMS_XML, TVBOX_REMOTE), sources.map { it.protocol })
        val first = sources.first()
        assertEquals("https://example.com/tv/plugins/sample.jar", first.apiUrl)
        assertFalse(first.enabled)
        assertNull(first.tvBox?.approvedSha256)
        val trusted = sources.map { if (it == first) it.copy(enabled = true, tvBox = it.tvBox?.copy(approvedSha256 = "a".repeat(64))) else it }
        val refreshed = previewImport(config("changed"), trusted.map { it.catalogIdentity }.toSet(), base)
        val saved = commitSources(trusted, refreshed, mapOf(first.catalogIdentity to DuplicateChoice.UPDATE), emptySet()).sources
        assertEquals(first.sourceId, saved.first().sourceId)
        assertFalse(saved.first().enabled)
        assertNull(saved.first().tvBox?.approvedSha256)
    }

    @Test
    fun xmlGatewayRunsCatalogSearchAndEpisodeMapping() = runBlocking {
        val source = StoredSource("xml", "XML", APPLE_CMS_XML, "https://example.com/api")
        val calls = mutableListOf<String>()
        val gateway = AppleCmsXmlGateway { url, _, _ ->
            calls += url
            val xml = """<rss><class><ty id="8">电影</ty></class><list pagecount="3">
                <video><id>42</id><name>样片</name><type>电影</type><dl>
                <dd flag="Demo">第一集${'$'}https://example.com/fixture.mp4</dd>
                </dl></video></list></rss>"""
            FetchResult(200, xml, url, null)
        }
        assertEquals("电影", gateway.categories(source).single().name)
        assertEquals("样片", gateway.search(source, "sample").hits.single().title)
        assertEquals(3, gateway.browse(source, "8", 2, emptyMap()).pageCount)
        assertEquals("https://example.com/fixture.mp4",
            (gateway.detail(source, "42") as DetailLoad.Ok).detail.lines.single().episodes.single().mediaUrl)
        assertTrue(calls.any { "t=8" in it && "pg=2" in it })
    }

    @Test
    fun remoteGatewayKeepsOpaqueEpisodeIdUntilPlayback() = runBlocking {
        val source = StoredSource("remote", "Remote", TVBOX_REMOTE, "https://example.com/remote")
        val gateway = TvBoxRemoteGateway(transport = { url, _, _ ->
            val body = if ("play=opaque-episode" in url && "flag=Demo" in url) {
                """{"url":"https://example.com/sample.mp4","parse":0}"""
            } else """{"class":[{"type_id":"8","type_name":"电影"}],"list":[{"vod_id":"42","vod_name":"样片","vod_play_from":"Demo","vod_play_url":"第一集${'$'}opaque-episode"}]}"""
            FetchResult(200, body, url, null)
        })
        assertEquals("8", gateway.categories(source).single().id)
        assertEquals("42", gateway.search(source, "sample").hits.single().vodId)
        val line = (gateway.detail(source, "42") as DetailLoad.Ok).detail.lines.single()
        assertEquals("opaque-episode", line.episodes.single().rawUrl)
        assertEquals("https://example.com/sample.mp4",
            gateway.resolvePlayback(source, line.name, line.episodes.single().rawUrl)?.url)
    }
}
