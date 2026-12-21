package app.libretv

import app.libretv.source.parseM3uPlaylist
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class M3uPlaylistTest {
    @Test
    fun parsesAttributesAndGroups() {
        val playlist = parseM3uPlaylist(
            """#EXTM3U
                #EXTINF:-1 tvg-id="cctv1" tvg-logo="https://img/logo.png" group-title="央视频道",CCTV 1
                https://example.test/live/cctv1.m3u8
            """.trimIndent(),
            "测试直播",
        )
        assertEquals("测试直播", playlist.title)
        assertEquals(listOf("央视频道"), playlist.groups)
        assertEquals("cctv1", playlist.channels.single().id)
        assertTrue(playlist.channels.single().url.endsWith("cctv1.m3u8"))
    }

    @Test
    fun ignoresInvalidRowsAndKeepsFollowingChannels() {
        val playlist = parseM3uPlaylist(
            """#EXTM3U
                #EXTINF:-1,No URL
                not-a-url
                #EXTINF:-1,Valid
                http://example.test/live.ts
            """.trimIndent(),
        )
        assertEquals(1, playlist.channels.size)
        assertEquals("Valid", playlist.channels.single().name)
    }
}
