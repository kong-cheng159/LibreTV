package app.libretv

import app.libretv.data.StoredSource
import app.libretv.data.commitSources
import app.libretv.data.exportSourceList
import app.libretv.download.DownloadKey
import app.libretv.download.DownloadQueueState
import app.libretv.download.NewDownload
import app.libretv.download.OfflineAsset
import app.libretv.download.TaskStatus
import app.libretv.download.deletionPlan
import app.libretv.download.etaMillis
import app.libretv.download.markComplete
import app.libretv.download.pauseAll
import app.libretv.download.pauseOne
import app.libretv.download.recordProgress
import app.libretv.download.restoreAfterRestart
import app.libretv.download.resumeAll
import app.libretv.download.resumeOne
import app.libretv.download.spaceMessage
import app.libretv.download.speedBps
import app.libretv.download.submitAll
import app.libretv.download.totals
import app.libretv.playback.clampPosition
import app.libretv.playback.resumePosition
import app.libretv.source.AppleCmsClient
import app.libretv.source.CmsFormatException
import app.libretv.source.CmsParser
import app.libretv.source.DetailLoad
import app.libretv.source.DuplicateChoice
import app.libretv.source.FailureKind
import app.libretv.source.FetchResult
import app.libretv.source.MediaKind
import app.libretv.source.SamplePayloads
import app.libretv.source.SourceOutcome
import app.libretv.source.arrive
import app.libretv.source.beginSearch
import app.libretv.source.normalizeApiUrl
import app.libretv.source.previewImport
import app.libretv.source.previewManual
import app.libretv.source.redactUrl
import app.libretv.source.searchPhase
import app.libretv.source.SearchPhase
import app.libretv.source.selectHeaders
import app.libretv.ui.FormFactor
import app.libretv.ui.LaunchEntry
import app.libretv.ui.chooseFormFactor
import app.libretv.ui.state.AppEvent
import app.libretv.ui.state.Overlay
import app.libretv.ui.state.PhoneTab
import app.libretv.ui.state.initialState
import app.libretv.ui.state.reduce
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LogicTest {
    private val base = "https://api.example.com/api.php/provide/vod"

    @Test
    fun normalizesApiUrlAndKeepsQuery() {
        assertEquals(
            "https://a.example.com/api.php/provide/vod",
            normalizeApiUrl("https://a.example.com/api.php/provide/vod?")?.url,
        )
        assertEquals(
            "https://a.example.com/api.php/provide/vod",
            normalizeApiUrl("https://a.example.com/api.php/provide/vod/?")?.url,
        )
        assertEquals(
            "https://a.example.com/vod?ac=list",
            normalizeApiUrl("https://a.example.com/vod?ac=list")?.url,
        )
        assertNull(normalizeApiUrl("ftp://a.example.com/vod"))
        assertNull(normalizeApiUrl("   "))
        assertTrue(normalizeApiUrl("https://user:pass@a.example.com/vod")!!.strippedUserInfo)
        assertFalse(normalizeApiUrl("https://user:pass@a.example.com/vod")!!.url.contains("pass"))
    }

    @Test
    fun headersStayOnAllowedHostAndExportRedactsTokens() {
        val headers = mapOf("User-Agent" to "ua", "Cookie" to "secret", "Accept" to "application/json")
        assertEquals(headers, selectHeaders("https://cdn.example.com/a.m3u8", setOf("cdn.example.com"), headers))
        assertFalse(selectHeaders("https://other.example.com/a.m3u8", setOf("cdn.example.com"), headers).containsKey("Cookie"))
        assertTrue(redactUrl("https://cdn.example.com/a.m3u8?token=abc&q=1").contains("token=<redacted>"))
        assertTrue(redactUrl("https://cdn.example.com/a.m3u8?token=abc&q=1").contains("q=1"))
    }

    @Test
    fun importPreviewCountsValidDuplicateAndLive() {
        val raw = """
            {"name":"示例","sources":[
              {"name":"点播示例","url":"https://vod.example.com/api.php/provide/vod/","isAdult":false},
              {"name":"同名另一台","url":"https://other.example.com/api.php/provide/vod"},
              {"name":"点播示例","url":"https://vod.example.com/api.php/provide/vod"},
              {"url":"ftp://bad.example.com/vod"},
              {"name":"明文","url":"http://plain.example.com/vod"}
            ],"liveSources":[{"name":"直播","url":"https://live.example.com/a.m3u"}]}
        """.trimIndent()
        val preview = previewImport(raw, setOf("https://other.example.com/api.php/provide/vod"))
        assertNull(preview.fatal)
        assertEquals(1, preview.accepted.size)
        assertEquals("https://vod.example.com/api.php/provide/vod", preview.accepted[0].apiUrl)
        assertEquals(1, preview.duplicates.size)
        assertEquals(1, preview.cleartextPending.size)
        assertEquals(1, preview.liveSkipped)
        assertTrue(preview.skipped.any { it.label?.contains("ftp") == true })
        assertEquals("同名另一台", preview.duplicates[0].name)
    }

    @Test
    fun invalidImportDoesNotCommitAndEmptyConfigIsExplicit() {
        val existing = listOf(source("src-1", "https://keep.example.com/vod"))
        val fatal = previewImport("{", emptySet())
        val committed = commitSources(existing, fatal, emptyMap(), emptySet())
        assertFalse(committed.wrote)
        assertEquals(existing, committed.sources)
        val empty = previewImport("""{"sources":[]}""", emptySet())
        assertTrue(empty.emptyConfig)
        assertFalse(commitSources(existing, empty, emptyMap(), emptySet()).wrote)
    }

    @Test
    fun duplicateCanUpdateWithoutChangingIdOrEnabled() {
        val existing = listOf(source("src-1", "https://vod.example.com/vod").copy(enabled = false, name = "旧名称"))
        val preview = previewManual("新名称", "https://vod.example.com/vod/", "", false, existing.map { it.apiUrl }.toSet())
        assertEquals(1, preview.duplicates.size)
        val committed = commitSources(
            existing,
            preview,
            mapOf(preview.duplicates[0].apiUrl to DuplicateChoice.UPDATE),
            emptySet(),
        )
        assertTrue(committed.wrote)
        assertEquals(1, committed.sources.size)
        assertEquals("src-1", committed.sources[0].sourceId)
        assertFalse(committed.sources[0].enabled)
        assertEquals("新名称", committed.sources[0].name)
    }

    @Test
    fun cleartextIsHeldUntilAllowed() {
        val preview = previewManual("明文", "http://plain.example.com/vod", "", false, emptySet())
        assertEquals(1, preview.cleartextPending.size)
        assertFalse(commitSources(emptyList(), preview, emptyMap(), emptySet()).wrote)
        val allowed = commitSources(emptyList(), preview, emptyMap(), setOf(preview.cleartextPending[0].apiUrl))
        assertTrue(allowed.wrote)
        assertTrue(allowed.sources.single().allowCleartext)
    }

    @Test
    fun cmsParsesLinesEdgesAndRelativeUrls() {
        val dollar = "${'$'}"
        val breakLine = dollar + dollar + dollar
        val from = "主线${breakLine}备用${breakLine}空线"
        val play = "第1集" + dollar + "https://cdn.example.com/a.m3u8#第1集" + dollar +
            "https://cdn.example.com/a2.m3u8#特别" + dollar + "篇" + dollar +
            "https://cdn.example.com/title.m3u8##第2集" + dollar + "/media/b.mp4#坏集" + dollar +
            "ftp://cdn.example.com/x.mp4" + breakLine + "第1集" + dollar + "https://cdn.example.com/c.mp4"
        val body = """{"list":[{"vod_id":7,"vod_name":"边界","vod_play_from":"$from","vod_play_url":"$play"}]}"""
        val detail = CmsParser.parseDetail(body, base)
        assertEquals(3, detail.lines.size)
        assertTrue(detail.warnings.any { it.contains("不一致") || it.contains("无效") })
        val first = detail.lines[0].episodes
        assertEquals(4, first.size)
        assertEquals(1, first[1].occurrence)
        assertEquals("特别\$篇", first[2].title)
        assertEquals("https://api.example.com/media/b.mp4", first[3].mediaUrl)
        assertEquals(MediaKind.MP4, first[3].kind)
        assertEquals(MediaKind.HLS, first[0].kind)
        assertTrue(detail.lines[2].episodes.isEmpty())
        assertEquals(3, CmsParser.matchEpisode("第2集", 0, first))
    }

    @Test
    fun searchTreatsNullListAsEmptyAndRejectsBadList() {
        assertTrue(CmsParser.parseSearch("""{"list":null}""").isEmpty())
        assertTrue(CmsParser.parseSearch("{}").isEmpty())
        try {
            CmsParser.parseSearch("""{"list":"nope"}""")
            throw AssertionError("应该拒绝")
        } catch (_: CmsFormatException) {
        }
        val detail = CmsParser.parseDetail(SamplePayloads.DETAIL, base)
        assertEquals(2, detail.lines.size)
        assertEquals(MediaKind.HLS, detail.lines[0].episodes[0].kind)
        assertEquals(MediaKind.MP4, detail.lines[1].episodes[0].kind)
    }

    @Test
    fun contentFallbackAndHtmlExtraction() {
        val detail = CmsParser.parseDetail(
            """{"list":[{"vod_name":"简介","vod_content":"正片${'$'}https://cdn.example.com/fall.m3u8"}]}""",
            base,
        )
        assertEquals("https://cdn.example.com/fall.m3u8", detail.lines.single().episodes.single().mediaUrl)
        val html = CmsParser.parseDetailPage(
            """<h1>庆余年</h1><div class="sketch">简介<b>内容</b></div>${'$'}https://cdn.example.com/ep1.m3u8${'$'}https://cdn.example.com/ep1.m3u8""",
            base,
            "1",
        )
        assertEquals(1, html.lines.single().episodes.size)
        assertEquals("庆余年", html.title)
        assertEquals("简介 内容", html.description)
    }

    @Test
    fun clientUsesFetcherAndDoesNotCallCleartextSource() {
        val calls = mutableListOf<String>()
        val client = AppleCmsClient { url, headers, _ ->
            calls += url
            assertFalse(headers.containsKey("Cookie"))
            FetchResult(200, SamplePayloads.SEARCH, url, null)
        }
        val ok = client.search("示例", "src-1", base, false, "示例")
        assertEquals(1, ok.hits.size)
        assertTrue(calls.single().contains("ac=videolist"))
        val blocked = client.search("明文", "src-2", "http://plain.example.com/vod", false, "示例")
        assertEquals(FailureKind.HTTP_REJECTED, blocked.failure?.kind)
        assertEquals(1, calls.size)
    }

    @Test
    fun staleSearchIsIgnoredAndPartialFailureStaysVisible() {
        val first = beginSearch(1, "旧", setOf("a"))
        val second = beginSearch(2, "新", setOf("a", "b"))
        val slow = SourceOutcome("a", "慢", listOf(hit("a", "示例剧")), null)
        val failed = SourceOutcome("b", "失败", emptyList(), app.libretv.source.ClassifiedFailure(FailureKind.TIMEOUT, "search", "失败", "源站超时"))
        val ignored = arrive(second, 1, slow)
        assertTrue(ignored.hits.isEmpty())
        val partial = arrive(arrive(second, 2, slow), 2, failed)
        assertEquals(1, partial.hits.size)
        assertEquals(SearchPhase.PARTIAL, searchPhase(partial))
        assertEquals("示例剧", partial.hits.single().title)
    }

    @Test
    fun queueDedupesLimitsConcurrencyAndKeepsUserPause() {
        val items = listOf(task("a"), task("b"), task("a"))
        val submitted = submitAll(DownloadQueueState(concurrency = 1), items, waitingForNetwork = false)
        assertEquals(2, submitted.added)
        assertEquals(1, submitted.skipped)
        assertEquals(1, submitted.state.tasks.count { it.status == TaskStatus.DOWNLOADING })
        val paused = pauseAll(submitted.state)
        assertTrue(paused.globalPause)
        assertTrue(paused.tasks.none { it.status == TaskStatus.DOWNLOADING })
        val one = pauseOne(paused, items[0].key.id)
        val resumed = resumeAll(one)
        assertEquals(TaskStatus.PAUSED, resumed.tasks.first { it.id == items[0].key.id }.status)
        assertTrue(resumed.tasks.any { it.status == TaskStatus.DOWNLOADING })
        val duringGlobal = resumeOne(one, items[0].key.id)
        assertTrue(duringGlobal.globalPause)
        assertTrue(duringGlobal.tasks.none { it.status == TaskStatus.DOWNLOADING })
    }

    @Test
    fun speedEtaAndIncompleteFile() {
        val submitted = submitAll(DownloadQueueState(concurrency = 1), listOf(task("a", expected = 1_000)), false)
        val id = submitted.state.tasks.single().id
        val withSpeed = recordProgress(recordProgress(submitted.state, id, 100, 0), id, 400, 1_000)
        val task = withSpeed.tasks.single()
        assertEquals(300L, task.speedBps)
        assertNotNull(etaMillis(task))
        val unknown = submitAll(DownloadQueueState(), listOf(task("b", expected = null)), false)
        assertTrue(totals(unknown.state.tasks).undetermined)
        assertEquals("大小未确定", spaceMessage(null, 10))
        assertEquals("可用空间不足", spaceMessage(20, 10))
        val failed = markComplete(submitted.state, id, verified = false)
        assertEquals(TaskStatus.FAILED, failed.tasks.single().status)
        val restarted = restoreAfterRestart(
            failed.copy(tasks = failed.tasks.map { it.copy(status = TaskStatus.COMPLETED, integrityVerified = false) }),
        )
        assertEquals(TaskStatus.FAILED, restarted.tasks.single().status)
        val plan = deletionPlan("a", listOf(OfflineAsset("shared", setOf("a", "b")), OfflineAsset("only", setOf("a"))))
        assertEquals(listOf("only"), plan.removeAssetIds)
        assertEquals(listOf("shared"), plan.sharedAssetIds)
    }

    @Test
    fun restartDoesNotResumeManualPause() {
        val submitted = submitAll(DownloadQueueState(concurrency = 1), listOf(task("a"), task("b")), false)
        val userPaused = pauseOne(submitted.state, submitted.state.tasks.first { it.status == TaskStatus.DOWNLOADING }.id)
        val restored = restoreAfterRestart(userPaused)
        val paused = restored.tasks.first { it.pausedByUser }
        assertEquals(TaskStatus.PAUSED, paused.status)
    }

    @Test
    fun playbackClampsAndCompletedRestarts() {
        assertEquals(5L, clampPosition(5, null))
        assertEquals(10L, clampPosition(50, 10))
        assertEquals(0L, resumePosition(40, 100, completed = true))
        assertEquals(40L, resumePosition(40, null, completed = false))
    }

    @Test
    fun uiContractCoversEmptyHomeImportAndReturnFocus() {
        val phone = chooseFormFactor(LaunchEntry.PHONE, leanback = false, touch = true)
        val tv = chooseFormFactor(LaunchEntry.TV, leanback = true, touch = true)
        assertEquals(FormFactor.PHONE, phone)
        assertEquals(FormFactor.TV, tv)
        val start = initialState(FormFactor.PHONE)
        val home = reduce(start, AppEvent.OpenSources).state
        assertTrue(home.managingSources)
        val added = reduce(home, AppEvent.EditorName("示例")).state
            .let { reduce(it, AppEvent.EditorUrl("https://vod.example.com/api.php/provide/vod")).state }
            .let { reduce(it, AppEvent.SubmitEditor).state }
        assertEquals(1, added.sources.size)
        val searching = reduce(reduce(added, AppEvent.SearchQueryChanged("示例剧")).state, AppEvent.SubmitSearch).state
        assertEquals(PhoneTab.HOME, searching.phoneTab)
        assertEquals(1, searching.search.board.expectedSourceIds.size)
        val stale = reduce(
            searching,
            AppEvent.SearchOutcomeArrived(0, SourceOutcome("missing", "无", emptyList(), null)),
        ).state
        assertTrue(stale.search.board.hits.isEmpty())
        val opened = reduce(searching, AppEvent.OpenHit("src-1", "100", "示例剧")).state
        assertEquals(Overlay.DETAIL, opened.overlay)
        val detail = CmsParser.parseDetail(SamplePayloads.DETAIL, added.sources.single().apiUrl)
        val arrived = reduce(opened, AppEvent.DetailArrived(opened.detail!!.requestId, detail), nowMs = 10).state
        val episode = arrived.detail!!.detail!!.lines[0].episodes[0]
        val playing = reduce(arrived, AppEvent.PlayEpisode(episode.key), nowMs = 20).state
        assertEquals(Overlay.PLAYER, playing.overlay)
        val paused = reduce(playing, AppEvent.PlayerReady(playing.player!!.generation, 1_000), nowMs = 30).state
            .let { reduce(it, AppEvent.Tick(it.player!!.generation, 400), nowMs = 40).state }
            .let { reduce(it, AppEvent.Back, nowMs = 50).state }
        assertEquals(Overlay.DETAIL, paused.overlay)
        assertEquals(episode.key, paused.returnEpisodeKey)
        assertEquals(400L, paused.history.single().positionMs)
        val collapsed = reduce(paused, AppEvent.ToggleDownloadGroup("src-1|100")).state
        val still = reduce(collapsed, AppEvent.DownloadProgress("missing", 1, 1)).state
        assertTrue("src-1|100" in still.collapsedGroups)
        val removed = reduce(reduce(still, AppEvent.ToggleFavorite).state, AppEvent.AskDeleteSource("src-1")).state
        val deleted = reduce(removed, AppEvent.ConfirmDeleteSource).state
        assertTrue(deleted.sources.isEmpty())
        assertEquals(1, deleted.favorites.size)
        assertEquals(1, deleted.history.size)
        val blocked = reduce(deleted, AppEvent.ContinueWatching("src-1", "100", episode.key)).state
        assertTrue(blocked.message!!.contains("已经移除"))
    }

    @Test
    fun playerLineSwitchKeepsEpisodeProgressAndPreferredQuality() {
        val source = StoredSource("fixture", "示例源", apiUrl = base)
        val start = initialState(FormFactor.PHONE).copy(sources = listOf(source))
        val separator = "$" + "$" + "$"
        val detail = CmsParser.parseDetail(
            """{"list":[{"vod_id":"100","vod_name":"示例剧","vod_play_from":"线路甲${separator}线路乙","vod_play_url":"第1集${'$'}https://api.example.com/a1.mp4#第2集${'$'}https://api.example.com/a2.mp4${separator}第2集${'$'}https://api.example.com/b2.mp4#第1集${'$'}https://api.example.com/b1.mp4"}]}""",
            base,
        )
        val opened = reduce(start, AppEvent.OpenHit(source.sourceId, "100", "示例剧")).state
        val arrived = reduce(opened, AppEvent.DetailArrived(opened.detail!!.requestId, detail)).state
        val playing = reduce(arrived, AppEvent.PlayEpisode(detail.lines.first().episodes[1].key)).state
        val generation = playing.player!!.generation
        val paused = reduce(playing, AppEvent.PlayerReady(generation, 120_000L)).state
            .let { reduce(it, AppEvent.TracksReported(generation, listOf("720p"))).state }
            .let { reduce(it, AppEvent.SelectQuality("720p")).state }
            .let { reduce(it, AppEvent.TogglePlay).state }

        val switched = reduce(paused, AppEvent.SwitchPlayerLine(detail.lines[1].key, 36_500L)).state
        val player = switched.player!!
        assertEquals("https://api.example.com/b2.mp4", player.request?.url)
        assertEquals(36_500L, player.positionMs)
        assertEquals("720p", player.qualityId)
        assertTrue(player.generation > generation)
        assertEquals(app.libretv.playback.PlayPhase.PAUSED,
            reduce(switched, AppEvent.PlayerReady(player.generation, 90_000L)).state.player?.phase)
    }

    @Test
    fun exportOmitsSecrets() {
        val text = exportSourceList(listOf(source("src-1", "https://vod.example.com/vod?token=abc&q=1")))
        assertTrue(text.contains("token=<redacted>"))
        assertFalse(text.contains("abc"))
    }

    @Test
    fun importsDirectTvBoxSitesAndSkipsSpiderEntries() {
        val preview = previewImport(
            """
            {"sites":[
              {"key":"cms","name":"直连站","type":1,"api":"https://vod.example.com/api.php/provide/vod"},
              {"key":"spider","name":"Spider站","type":3,"api":"csp_demo"}
            ],"lives":[{"name":"直播","url":"https://live.example.com/tv.m3u"}]}
            """.trimIndent(),
            emptySet(),
        )
        assertEquals(1, preview.accepted.size)
        assertEquals("直连站", preview.accepted.single().name)
        assertEquals(1, preview.liveSkipped)
    }

    private fun source(id: String, url: String) = StoredSource(sourceId = id, name = id, apiUrl = normalizeApiUrl(url)!!.url)

    private fun hit(sourceId: String, title: String) = app.libretv.source.SourceHit(sourceId, sourceId, "1", title, null, null, null, null)

    private fun task(id: String, expected: Long? = 100) = NewDownload(
        DownloadKey(id, "vod", "L0", "ep", "auto"),
        "示例剧",
        "第1集",
        expected,
    )
}
