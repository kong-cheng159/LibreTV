package app.libretv.ui.state

import app.libretv.data.FavoriteRecord
import app.libretv.data.StoredSource
import app.libretv.data.WatchRecord
import app.libretv.data.ExternalMediaItem
import app.libretv.data.commitSources
import app.libretv.data.exportSourceList
import app.libretv.download.DownloadKey
import app.libretv.download.NewDownload
import app.libretv.download.applyWifiPolicy
import app.libretv.download.canPlayOffline
import app.libretv.download.deleteTask
import app.libretv.download.markComplete
import app.libretv.download.markProblem
import app.libretv.download.pauseAll
import app.libretv.download.pauseOne
import app.libretv.download.recordProgress
import app.libretv.download.restoreAfterRestart
import app.libretv.download.resumeAll
import app.libretv.download.resumeOne
import app.libretv.download.schedule
import app.libretv.download.submitAll
import app.libretv.playback.PlayPhase
import app.libretv.playback.AUTO_VIDEO_QUALITY
import app.libretv.playback.matchingLineEpisode
import app.libretv.playback.PlaybackRequest
import app.libretv.playback.clampPosition
import app.libretv.playback.resumePosition
import app.libretv.source.MediaKind
import app.libretv.source.parseM3uPlaylist
import app.libretv.source.CmsParser
import app.libretv.source.DuplicateChoice
import app.libretv.source.ParsedDetail
import app.libretv.source.ParsedEpisode
import app.libretv.source.ParsedLine
import app.libretv.source.SourcePolicy
import app.libretv.source.arrive
import app.libretv.source.beginSearch
import app.libretv.source.hostOf
import app.libretv.source.normalizeApiUrl
import app.libretv.source.previewImport
import app.libretv.source.previewManual
import app.libretv.source.selectHeaders
import app.libretv.source.subscriptionUrl
import app.libretv.source.CATVOD_SPIDER
import app.libretv.source.needsCatalogPlayback
import app.libretv.ui.FormFactor

fun reduce(state: AppState, event: AppEvent, nowMs: Long = 0L): ReduceResult = when (event) {
    is AppEvent.SelectPhoneTab -> ReduceResult(
        leaveOverlay(state, nowMs).copy(phoneTab = event.tab, managingSources = false),
    )
    is AppEvent.SelectTvSection -> ReduceResult(leaveOverlay(state, nowMs).copy(tvSection = event.section))
    AppEvent.OpenSources -> ReduceResult(
        if (state.formFactor == FormFactor.TV) {
            leaveOverlay(state, nowMs).copy(tvSection = TvSection.SOURCES)
        } else {
            leaveOverlay(state, nowMs).copy(managingSources = true, phoneTab = PhoneTab.HOME)
        },
    )
    AppEvent.ProbeSources -> ReduceResult(state.copy(message = "正在检测数据源"))
    is AppEvent.SourceHealthArrived -> ReduceResult(state.copy(sourceHealth = state.sourceHealth + (event.health.sourceId to event.health), message = null))
    AppEvent.OpenExternalLibraries -> ReduceResult(state.copy(managingLibraries = true, managingSources = false, overlay = Overlay.NONE))
    AppEvent.CloseExternalLibraries -> ReduceResult(state.copy(managingLibraries = false))
    is AppEvent.SaveExternalLibrary -> ReduceResult(
        state.copy(
            managingLibraries = true,
            externalLibraries = (state.externalLibraries.filterNot { it.id == event.config.id } + event.config),
            message = "已保存媒体库配置",
        ),
    )
    is AppEvent.RemoveExternalLibrary -> ReduceResult(state.copy(externalLibraries = state.externalLibraries.filterNot { it.id == event.id }, message = "已移除媒体库"))
    is AppEvent.BrowseExternalLibrary -> ReduceResult(state.copy(externalLibraryLoading = true, externalLibraryQuery = event.query, message = null))
    is AppEvent.ExternalLibraryLoaded -> ReduceResult(
        state.copy(externalLibraryLoading = false, externalLibraryItems = event.items, message = event.error),
    )
    is AppEvent.PlayExternalItem -> ReduceResult(
        state.copy(
            overlay = Overlay.PLAYER,
            player = PlayerUi(
                generation = (state.player?.generation ?: 0) + 1,
                sourceId = "external",
                vodId = event.item.id,
                title = event.item.title,
                lineKey = "external",
                episodeKey = event.item.id,
                episodeTitle = event.item.title,
                phase = PlayPhase.BUFFERING,
                positionMs = 0,
                durationMs = null,
                failure = null,
                qualities = emptyList(),
                qualityId = null,
                request = PlaybackRequest(event.item.id, event.item.playbackUrl, MediaKind.OTHER, emptyMap()),
            ),
        ),
    )
    is AppEvent.EditorName -> ReduceResult(state.copy(editor = state.editor.copy(name = event.value)))
    is AppEvent.EditorUrl -> ReduceResult(state.copy(editor = state.editor.copy(url = event.value)))
    is AppEvent.EditorDetail -> ReduceResult(state.copy(editor = state.editor.copy(detail = event.value)))
    is AppEvent.EditorCleartext -> ReduceResult(state.copy(editor = state.editor.copy(allowCleartext = event.value)))
    AppEvent.ResetEditor -> ReduceResult(state.copy(editor = SourceEditor()))
    is AppEvent.StartEdit -> ReduceResult(startEdit(state, event.sourceId))
    AppEvent.SubmitEditor -> ReduceResult(submitEditor(state.copy(
        subscription = state.subscription.clearPreview(),
        importPreview = if (state.subscription.pendingUrl == null) state.importPreview else null,
    )))
    is AppEvent.ImportTextChanged -> ReduceResult(state.copy(importText = event.value))
    AppEvent.PreviewImport -> ReduceResult(showPreview(state.copy(subscription = state.subscription.clearPreview())))
    is AppEvent.SubscriptionInputChanged -> ReduceResult(state.copy(subscription = state.subscription.copy(input = event.value)))
    is AppEvent.FetchSubscription -> ReduceResult(beginSubscription(state, event.savedUrl))
    is AppEvent.SubscriptionFetched -> ReduceResult(subscriptionFetched(state, event))
    is AppEvent.RemoveSubscription -> ReduceResult(state.copy(subscription = state.subscription.copy(
        urls = state.subscription.urls - event.url,
        status = "已移除订阅地址，已导入的源仍保留",
    )))
    is AppEvent.ChooseDuplicate -> ReduceResult(
        state.copy(duplicateChoices = state.duplicateChoices + (event.url to event.choice)),
    )
    is AppEvent.AllowCleartextUrl -> {
        val allowed = if (event.allow) state.cleartextAllowed + event.url else state.cleartextAllowed - event.url
        ReduceResult(state.copy(cleartextAllowed = allowed))
    }
    AppEvent.ConfirmImport -> ReduceResult(confirmImport(state))
    AppEvent.CancelImport -> ReduceResult(state.copy(importPreview = null, subscription = state.subscription.clearPreview()))
    is AppEvent.SetSourceEnabled -> ReduceResult(
        state.copy(sources = state.sources.map {
            if (it.sourceId != event.sourceId) it
            else it.copy(enabled = event.enabled && (it.protocol != CATVOD_SPIDER || it.tvBox?.approvedSha256 != null))
        }),
    )
    is AppEvent.ApproveSpider -> ReduceResult(approveSpider(state, event))
    is AppEvent.SelectSourceResolver -> ReduceResult(state.copy(sources = state.sources.map { source ->
        val config = source.tvBox
        if (source.sourceId == event.sourceId && config != null &&
            (event.endpoint == null || config.resolvers.any { it.endpoint == event.endpoint })
        ) source.copy(tvBox = config.copy(selectedResolver = event.endpoint)) else source
    }))
    is AppEvent.AskDeleteSource -> ReduceResult(askDelete(state, event.sourceId))
    AppEvent.CancelDeleteSource -> ReduceResult(state.copy(deletePrompt = null))
    AppEvent.ConfirmDeleteSource -> ReduceResult(confirmDelete(state))
    is AppEvent.SearchQueryChanged -> ReduceResult(state.copy(search = state.search.copy(query = event.value)))
    is AppEvent.UseSearchHistory -> ReduceResult(state.copy(search = state.search.copy(query = event.query)))
    AppEvent.ClearSearchHistory -> ReduceResult(state.copy(search = state.search.copy(history = emptyList())))
    is AppEvent.LiveTextChanged -> ReduceResult(state.copy(live = state.live.copy(input = event.value)))
    AppEvent.ImportLivePlaylist -> importLive(state)
    is AppEvent.SelectLiveGroup -> ReduceResult(state.copy(live = state.live.copy(selectedGroup = event.group)))
    is AppEvent.PlayLiveChannel -> playLive(state, event.channelId, nowMs)
    is AppEvent.SearchSourceFilter -> ReduceResult(state.copy(search = state.search.copy(sourceFilterId = event.sourceId)))
    is AppEvent.SetSearchSort -> ReduceResult(state.copy(search = state.search.copy(sort = event.sort, page = 0)))
    AppEvent.NextSearchPage -> ReduceResult(state.copy(search = state.search.copy(page = state.search.page + 1)))
    AppEvent.PreviousSearchPage -> ReduceResult(state.copy(search = state.search.copy(page = (state.search.page - 1).coerceAtLeast(0))))
    AppEvent.SubmitSearch -> ReduceResult(submitSearch(state))
    is AppEvent.SearchOutcomeArrived -> ReduceResult(
        state.copy(search = state.search.copy(board = arrive(state.search.board, event.generation, event.outcome))),
    )
    is AppEvent.HomeFeedArrived -> {
        val feed = state.homeFeed
        val year = feed.filters["year"]?.takeIf { it.matches(Regex("[0-9]{4}")) }
        val yearFilteredOnPage = year != null && event.items.any { it.year != null && it.year != year }
        ReduceResult(
        state.copy(homeFeed = state.homeFeed.copy(
            sourceName = event.sourceName,
            items = if (yearFilteredOnPage) event.items.filter { it.year == year } else event.items,
            loading = false,
            error = event.error,
            pageCount = if (event.error == null) event.pageCount else state.homeFeed.pageCount,
            filterGroups = (state.homeFeed.filterGroups + event.filters).associateBy { it.key }.values.toList(),
            yearOptions = (feed.yearOptions + event.items.mapNotNull { it.year?.takeIf { year -> year.matches(Regex("[0-9]{4}")) } })
                .distinct().sortedDescending(),
            yearFilteredOnPage = yearFilteredOnPage,
        )),
        )
    }
    is AppEvent.SelectHomeCategory, is AppEvent.SelectHomePage, is AppEvent.SelectHomeFilter -> ReduceResult(state)
    is AppEvent.FocusSearchRow -> ReduceResult(state.copy(search = state.search.copy(listIndex = event.index)))
    is AppEvent.OpenHit -> ReduceResult(openDetail(state, event.sourceId, event.vodId, event.title, null, null, event.playImmediately))
    is AppEvent.ContinueWatching -> ReduceResult(continueWatching(state, event))
    is AppEvent.DetailArrived -> ReduceResult(detailArrived(state, event, nowMs))
    is AppEvent.DetailFailed -> {
        if (state.overlay != Overlay.DETAIL || state.detail?.requestId != event.requestId) ReduceResult(state)
        else ReduceResult(state.copy(detail = state.detail.copy(loading = false, failure = event.failure)))
    }
    is AppEvent.SelectLine -> ReduceResult(selectLine(state, event.lineKey))
    is AppEvent.FocusEpisode -> ReduceResult(
        state.copy(detail = state.detail?.copy(focusedEpisodeKey = event.episodeKey), returnEpisodeKey = event.episodeKey),
    )
    is AppEvent.PlayEpisode -> ReduceResult(playSelected(state, event.episodeKey, nowMs))
    AppEvent.ToggleFavorite -> ReduceResult(toggleFavorite(state))
    is AppEvent.DownloadEpisodes -> ReduceResult(queueEpisodes(state, event.episodeKeys))
    is AppEvent.PlayerReady -> ReduceResult(playerReady(state, event))
    is AppEvent.PlaybackResolved -> ReduceResult(
        state.player?.takeIf {
            it.generation == event.generation && it.phase == PlayPhase.RESOLVING &&
                it.request == null && it.episodeKey == event.request.episodeKey
        }?.let { state.copy(player = it.copy(request = event.request)) } ?: state,
    )
    is AppEvent.PlayerEnded -> ReduceResult(playerEnded(state, event, nowMs))
    AppEvent.TogglePlay -> ReduceResult(togglePlay(state, nowMs))
    is AppEvent.SeekTo -> {
        val player = state.player ?: return ReduceResult(state)
        ReduceResult(state.copy(player = player.copy(positionMs = clampPosition(event.positionMs, player.durationMs))))
    }
    is AppEvent.Tick -> ReduceResult(tick(state, event, nowMs))
    AppEvent.NextEpisode -> ReduceResult(nextEpisode(state, nowMs))
    AppEvent.PreviousEpisode -> ReduceResult(previousEpisode(state, nowMs))
    AppEvent.RetryPlayback -> ReduceResult(retry(state))
    is AppEvent.SwitchPlayerLine -> ReduceResult(switchPlayerLine(state, event, nowMs))
    is AppEvent.PlayerFailed -> ReduceResult(playerFailed(state, event, nowMs))
    is AppEvent.TracksReported -> {
        val player = state.player
        if (player == null || player.generation != event.generation) ReduceResult(state)
        else ReduceResult(state.copy(player = player.copy(qualities = event.qualities)))
    }
    is AppEvent.SelectQuality -> {
        val player = state.player ?: return ReduceResult(state)
        if (event.qualityId != AUTO_VIDEO_QUALITY && event.qualityId !in player.qualities) ReduceResult(state)
        else ReduceResult(state.copy(player = player.copy(qualityId = event.qualityId)))
    }
    is AppEvent.AudioTracksReported -> ReduceResult(
        if (state.player?.generation != event.generation || state.player.audioTracks == event.tracks) state
        else state.copy(player = state.player.copy(audioTracks = event.tracks, selectedAudioTrack = 0)),
    )
    is AppEvent.SelectAudioTrack -> ReduceResult(
        state.copy(player = state.player?.copy(selectedAudioTrack = event.index.coerceAtLeast(0))),
    )
    AppEvent.PauseAllDownloads -> ReduceResult(state.copy(downloads = pauseAll(state.downloads)))
    AppEvent.ResumeAllDownloads -> ReduceResult(state.copy(downloads = resumeAll(state.downloads)))
    is AppEvent.PauseDownload -> ReduceResult(state.copy(downloads = pauseOne(state.downloads, event.id)))
    is AppEvent.ResumeDownload -> ReduceResult(state.copy(downloads = resumeOne(state.downloads, event.id)))
    is AppEvent.DeleteDownload -> ReduceResult(state.copy(downloads = deleteTask(state.downloads, event.id)))
    is AppEvent.ToggleDownloadGroup -> {
        val collapsed = if (event.groupId in state.collapsedGroups) state.collapsedGroups - event.groupId
        else state.collapsedGroups + event.groupId
        ReduceResult(state.copy(collapsedGroups = collapsed))
    }
    is AppEvent.DownloadProgress -> ReduceResult(
        state.copy(downloads = recordProgress(state.downloads, event.id, event.bytes, event.nowMs)),
    )
    is AppEvent.DownloadProblem -> ReduceResult(
        state.copy(downloads = markProblem(state.downloads, event.id, event.status, event.reason)),
    )
    is AppEvent.DownloadFinished -> ReduceResult(
        state.copy(downloads = markComplete(state.downloads, event.id, event.verified, event.localPath)),
    )
    AppEvent.RestoreDownloads -> ReduceResult(state.copy(downloads = restoreAfterRestart(state.downloads)))
    is AppEvent.PlayOffline -> ReduceResult(playOffline(state, event.id))
    is AppEvent.SetConcurrency -> {
        val value = event.value.coerceIn(1, 3)
        ReduceResult(
            state.copy(
                prefs = state.prefs.copy(downloadConcurrency = value),
                downloads = schedule(state.downloads.copy(concurrency = value)),
            ),
        )
    }
    is AppEvent.SetWifiOnly -> ReduceResult(
        state.copy(
            prefs = state.prefs.copy(wifiOnly = event.enabled),
            downloads = applyWifiPolicy(state.downloads, event.enabled),
        ),
    )
    AppEvent.ExportConfig -> ReduceResult(state.copy(exportText = exportSourceList(state.sources)))
    AppEvent.DismissExport -> ReduceResult(state.copy(exportText = null))
    AppEvent.DismissMessage -> ReduceResult(state.copy(message = null))
    AppEvent.Back -> back(state, nowMs)
}

private fun importLive(state: AppState): ReduceResult {
    val text = state.live.input.trim()
    if (text.isBlank()) return ReduceResult(state.copy(message = "请粘贴 M3U 播放列表内容"))
    val playlist = parseM3uPlaylist(text)
    return if (playlist.channels.isEmpty()) {
        ReduceResult(state.copy(message = "没有解析到有效直播频道"))
    } else {
        ReduceResult(state.copy(live = state.live.copy(playlist = playlist, selectedGroup = null), message = "已导入 ${playlist.channels.size} 个频道"))
    }
}

private fun playLive(state: AppState, channelId: String, nowMs: Long): ReduceResult {
    val channel = state.live.playlist.channels.firstOrNull { it.id == channelId } ?: return ReduceResult(state)
    return ReduceResult(state.copy(
        overlay = Overlay.PLAYER,
        player = PlayerUi(
            generation = (state.player?.generation ?: 0L) + 1,
            sourceId = "live",
            vodId = channel.id,
            title = channel.name,
            lineKey = "live",
            episodeKey = channel.id,
            episodeTitle = channel.group ?: "直播",
            phase = PlayPhase.BUFFERING,
            positionMs = 0,
            durationMs = null,
            failure = null,
            qualities = emptyList(),
            qualityId = null,
            request = PlaybackRequest(channel.id, channel.url, MediaKind.HLS, emptyMap()),
        ),
    ))
}

private fun back(state: AppState, nowMs: Long): ReduceResult = when {
    state.exportText != null -> ReduceResult(state.copy(exportText = null))
    state.deletePrompt != null -> ReduceResult(state.copy(deletePrompt = null))
    state.importPreview != null || state.subscription.loading ->
        ReduceResult(state.copy(importPreview = null, subscription = state.subscription.clearPreview()))
    state.overlay == Overlay.PLAYER -> ReduceResult(leavePlayer(state, nowMs))
    state.overlay == Overlay.DETAIL -> ReduceResult(state.copy(overlay = Overlay.NONE))
    state.managingSources -> ReduceResult(state.copy(managingSources = false))
    state.message != null -> ReduceResult(state.copy(message = null))
    else -> ReduceResult(state, finish = true)
}

private fun leaveOverlay(state: AppState, nowMs: Long): AppState = when (state.overlay) {
    Overlay.PLAYER -> leavePlayer(state, nowMs)
    Overlay.DETAIL -> state.copy(overlay = Overlay.NONE)
    Overlay.NONE -> state
}

private fun leavePlayer(state: AppState, nowMs: Long): AppState {
    val player = state.player ?: return state.copy(overlay = Overlay.NONE)
    val saved = remember(state, nowMs, player.phase == PlayPhase.COMPLETED)
    return saved.copy(
        overlay = if (saved.detail != null) Overlay.DETAIL else Overlay.NONE,
        detail = saved.detail?.copy(focusedEpisodeKey = player.episodeKey, selectedLineKey = player.lineKey),
        player = null,
        returnEpisodeKey = player.episodeKey,
    )
}

private fun startEdit(state: AppState, sourceId: String): AppState {
    val source = state.sources.firstOrNull { it.sourceId == sourceId } ?: return state
    return state.copy(
        editor = SourceEditor(source.sourceId, source.name, source.apiUrl, source.detailUrl.orEmpty(), source.allowCleartext),
        tvSection = if (state.formFactor == FormFactor.TV) TvSection.SOURCES else state.tvSection,
        phoneTab = state.phoneTab,
    )
}

private fun approveSpider(state: AppState, event: AppEvent.ApproveSpider): AppState {
    val digest = event.digest?.trim()?.lowercase()
    if (digest != null && !digest.matches(Regex("[0-9a-f]{64}"))) {
        return state.copy(message = "请输入可信发布者提供的 64 位 SHA-256")
    }
    return state.copy(sources = state.sources.map { source ->
        val config = source.tvBox
        if (source.sourceId == event.sourceId && source.protocol == CATVOD_SPIDER && config != null) {
            source.copy(tvBox = config.copy(approvedSha256 = digest), enabled = digest != null)
        } else source
    })
}

private fun submitEditor(state: AppState): AppState {
    val editor = state.editor
    val editing = editor.editingId?.let { id -> state.sources.firstOrNull { it.sourceId == id } }
    if (editing != null) return updateExisting(state, editing)
    val preview = previewManual(
        editor.name,
        editor.url,
        editor.detail,
        editor.allowCleartext,
        state.sources.map { it.catalogIdentity }.toSet(),
    )
    if (preview.fatal != null) return state.copy(message = preview.fatal)
    if (preview.duplicates.isEmpty() && preview.cleartextPending.isEmpty()) {
        val result = commitSources(state.sources, preview, emptyMap(), emptySet())
        return state.copy(sources = result.sources, message = result.message, editor = SourceEditor(), importPreview = null)
    }
    return state.copy(importPreview = preview, duplicateChoices = emptyMap(), cleartextAllowed = emptySet(), message = null)
}

private fun updateExisting(state: AppState, current: StoredSource): AppState {
    val editor = state.editor
    if (editor.name.isBlank()) return state.copy(message = "请填写名称")
    val normalized = normalizeApiUrl(editor.url) ?: return state.copy(message = "地址需要是 http 或 https")
    val detail = if (editor.detail.isBlank()) null else normalizeApiUrl(editor.detail)?.url
        ?: return state.copy(message = "详情地址无效")
    val identity = app.libretv.source.catalogSourceIdentity(current.protocol, normalized.url, current.tvBox)
    val clash = state.sources.any { it.sourceId != current.sourceId && it.catalogIdentity == identity }
    if (clash) return state.copy(message = "与已有源地址重复")
    if (normalized.cleartext && !editor.allowCleartext && !current.allowCleartext) {
        return state.copy(message = "该源未允许 HTTP")
    }
    val updated = current.copy(
        name = editor.name.trim(),
        apiUrl = normalized.url,
        detailUrl = detail,
        allowCleartext = normalized.cleartext && (editor.allowCleartext || current.allowCleartext),
        tvBox = if (current.protocol == CATVOD_SPIDER && current.apiUrl != normalized.url) {
            current.tvBox?.copy(approvedSha256 = null)
        } else current.tvBox,
        enabled = current.enabled && (current.protocol != CATVOD_SPIDER || current.apiUrl == normalized.url),
    )
    return state.copy(
        sources = state.sources.map { if (it.sourceId == current.sourceId) updated else it },
        editor = SourceEditor(),
        message = "已更新数据源",
    )
}

private fun showPreview(state: AppState): AppState {
    val preview = previewImport(state.importText, state.sources.map { it.catalogIdentity }.toSet())
    return state.copy(
        importPreview = preview,
        duplicateChoices = preview.duplicates.associate { it.catalogIdentity to DuplicateChoice.SKIP },
        cleartextAllowed = emptySet(),
        message = preview.fatal,
    )
}

private fun beginSubscription(state: AppState, savedUrl: String?): AppState {
    val subscription = state.subscription
    val url = subscriptionUrl(savedUrl ?: subscription.input)?.toString()
        ?: return state.copy(subscription = subscription.copy(status = "请输入有效的 HTTP 或 HTTPS 订阅地址"))
    return state.copy(
        subscription = subscription.copy(
            pendingUrl = url,
            requestId = subscription.requestId + 1,
            loading = true,
            status = null,
        ),
        importPreview = null,
    )
}

private fun subscriptionFetched(state: AppState, event: AppEvent.SubscriptionFetched): AppState {
    val subscription = state.subscription
    if (!subscription.loading || subscription.requestId != event.requestId) return state
    val text = event.text ?: return state.copy(
        subscription = subscription.clearPreview().copy(status = event.error ?: "获取订阅失败，请重试"),
    )
    val preview = previewImport(text, state.sources.map { it.catalogIdentity }.toSet(), event.finalUrl ?: subscription.pendingUrl)
    val compatible = preview.accepted.size + preview.duplicates.size + preview.cleartextPending.size
    return state.copy(
        subscription = subscription.copy(loading = false, status = if (compatible == 0) "未找到可导入的点播源" else null),
        importPreview = preview,
        duplicateChoices = preview.duplicates.associate { it.catalogIdentity to DuplicateChoice.SKIP },
        cleartextAllowed = emptySet(),
    )
}

private fun confirmImport(state: AppState): AppState {
    val preview = state.importPreview ?: return state
    val result = commitSources(state.sources, preview, state.duplicateChoices, state.cleartextAllowed)
    val subscription = state.subscription
    val url = subscription.pendingUrl
    val canSaveSubscription = url != null && preview.fatal == null &&
        (result.wrote || preview.duplicates.isNotEmpty())
    return state.copy(
        sources = result.sources,
        importPreview = if (result.wrote || canSaveSubscription) null else preview,
        editor = if (result.wrote) SourceEditor() else state.editor,
        subscription = when {
            canSaveSubscription && url != null -> subscription.clearPreview().copy(
                input = "",
                urls = subscription.urls + url,
                status = if (url in subscription.urls) "已刷新订阅，${result.message}" else "已保存订阅，${result.message}",
            )
            url != null -> subscription.copy(status = result.message)
            else -> subscription
        },
        message = if (url == null) result.message else null,
    )
}

private fun askDelete(state: AppState, sourceId: String): AppState {
    val source = state.sources.firstOrNull { it.sourceId == sourceId } ?: return state
    return state.copy(
        deletePrompt = DeletePrompt(
            sourceId = source.sourceId,
            sourceName = source.name,
            favoriteCount = state.favorites.count { it.sourceId == sourceId },
            historyCount = state.history.count { it.sourceId == sourceId },
        ),
    )
}

private fun confirmDelete(state: AppState): AppState {
    val prompt = state.deletePrompt ?: return state
    return state.copy(
        sources = state.sources.filterNot { it.sourceId == prompt.sourceId },
        deletePrompt = null,
        message = "已删除数据源。${prompt.favoriteCount} 条收藏和 ${prompt.historyCount} 条历史仍保留快照，离线文件留在下载中心",
    )
}

private fun submitSearch(state: AppState): AppState {
    val query = state.search.query.trim()
    if (query.isBlank()) return state.copy(message = "请输入关键词")
    val targets = state.sources.filter { source ->
        source.enabled && (state.search.sourceFilterId == null || source.sourceId == state.search.sourceFilterId)
    }
    val generation = state.search.board.generation + 1
    val board = beginSearch(generation, query, targets.map { it.sourceId }.toSet())
    val history = listOf(query) + state.search.history.filterNot { it.equals(query, ignoreCase = true) }
    return state.copy(
        search = state.search.copy(query = query, history = history.take(8), board = board, listIndex = 0, page = 0),
        overlay = Overlay.NONE,
        tvSection = if (state.formFactor == FormFactor.TV) TvSection.SEARCH else state.tvSection,
        phoneTab = if (state.formFactor == FormFactor.PHONE) PhoneTab.HOME else state.phoneTab,
        message = if (targets.isEmpty()) "没有启用的数据源" else null,
    )
}

private fun openDetail(
    state: AppState,
    sourceId: String,
    vodId: String,
    title: String,
    pendingLine: String?,
    pendingEpisode: String?,
    playImmediately: Boolean = false,
): AppState {
    val requestId = (state.detail?.requestId ?: 0) + 1
    return state.copy(
        overlay = Overlay.DETAIL,
        detail = DetailUi(
            requestId = requestId,
            sourceId = sourceId,
            vodId = vodId,
            titleHint = title,
            loading = true,
            detail = null,
            failure = null,
            selectedLineKey = pendingLine,
            focusedEpisodeKey = pendingEpisode,
            pendingLineKey = pendingLine,
            pendingEpisodeKey = pendingEpisode,
            playImmediately = playImmediately,
        ),
    )
}

private fun continueWatching(state: AppState, event: AppEvent.ContinueWatching): AppState {
    val record = state.history.firstOrNull {
        it.sourceId == event.sourceId && it.vodId == event.vodId && it.episodeKey == event.episodeKey
    } ?: return state
    if (state.sources.none { it.sourceId == record.sourceId }) {
        return state.copy(message = "这个记录所属的源已经移除，请选择可用源")
    }
    return openDetail(state, record.sourceId, record.vodId, record.title, record.lineKey, record.episodeKey)
}

private fun detailArrived(state: AppState, event: AppEvent.DetailArrived, nowMs: Long): AppState {
    val current = state.detail ?: return state
    if (state.overlay != Overlay.DETAIL || current.requestId != event.requestId) return state
    val resume = if (current.playImmediately) state.history.asSequence()
        .filter { it.sourceId == current.sourceId && it.vodId == current.vodId }
        .maxByOrNull { it.updatedAtMs } else null
    val line = pickLine(event.detail, current.pendingLineKey ?: resume?.lineKey)
    val updated = current.copy(
        loading = false,
        detail = event.detail,
        failure = null,
        selectedLineKey = line?.key,
        pendingLineKey = null,
        pendingEpisodeKey = null,
        playImmediately = false,
    )
    val pending = current.pendingEpisodeKey
    if (pending != null && line != null) {
        val episode = matchPending(line, pending, current.pendingLineKey, state.history, current)
        if (episode != null) {
            return openPlayer(state.copy(detail = updated), line, episode, nowMs)
        }
    }
    if (current.playImmediately && line != null) {
        val previous = resume?.let { record ->
            line.episodes.firstOrNull { it.key == record.episodeKey }
                ?: line.episodes.firstOrNull { it.title == record.episodeTitle }
        }
        val next = if (previous != null && resume?.completed == true) {
            line.episodes.getOrNull(line.episodes.indexOf(previous) + 1)
        } else null
        val episode = next ?: previous ?: line.episodes.firstOrNull()
        if (episode != null) return openPlayer(state.copy(detail = updated), line, episode, nowMs)
    }
    val focused = line?.episodes?.firstOrNull()?.key
    return state.copy(detail = updated.copy(focusedEpisodeKey = focused), overlay = Overlay.DETAIL)
}

private fun pickLine(detail: ParsedDetail, preferred: String?): ParsedLine? =
    detail.lines.firstOrNull { it.key == preferred && it.episodes.isNotEmpty() }
        ?: detail.lines.firstOrNull { it.episodes.isNotEmpty() }
        ?: detail.lines.firstOrNull()

private fun matchPending(
    line: ParsedLine,
    episodeKey: String,
    lineKey: String?,
    history: List<WatchRecord>,
    detail: DetailUi,
): ParsedEpisode? {
    line.episodes.firstOrNull { it.key == episodeKey }?.let { return it }
    val record = history.firstOrNull {
        it.sourceId == detail.sourceId && it.vodId == detail.vodId && it.episodeKey == episodeKey &&
            (lineKey == null || it.lineKey == lineKey)
    }
    val index = CmsParser.matchEpisode(record?.episodeTitle, 0, line.episodes)
    return line.episodes.getOrNull(index)
}

private fun selectLine(state: AppState, lineKey: String): AppState {
    val detail = state.detail ?: return state
    val parsed = detail.detail ?: return state
    val line = parsed.lines.firstOrNull { it.key == lineKey } ?: return state
    val currentLine = parsed.lines.firstOrNull { it.key == detail.selectedLineKey }
    val current = currentLine?.episodes?.firstOrNull { it.key == detail.focusedEpisodeKey }
    val currentIndex = currentLine?.episodes?.indexOfFirst { it.key == detail.focusedEpisodeKey } ?: 0
    val index = CmsParser.matchEpisode(current?.title, currentIndex.coerceAtLeast(0), line.episodes)
    val episode = line.episodes.getOrNull(index)
    val message = if (line.episodes.isEmpty()) "这条线路没有播放地址" else null
    return state.copy(
        detail = detail.copy(selectedLineKey = line.key, focusedEpisodeKey = episode?.key),
        message = message ?: state.message,
    )
}

private fun playSelected(state: AppState, episodeKey: String, nowMs: Long): AppState {
    val detail = state.detail ?: return state
    val parsed = detail.detail ?: return state.copy(message = "详情还没准备好")
    val line = parsed.lines.firstOrNull { it.key == detail.selectedLineKey } ?: parsed.lines.firstOrNull()
        ?: return state.copy(message = "没有可播放的线路")
    val episode = line.episodes.firstOrNull { it.key == episodeKey } ?: return state.copy(message = "没有这一集")
    val saved = remember(state, nowMs, state.player?.phase == PlayPhase.COMPLETED)
    return openPlayer(saved, line, episode, nowMs)
}

private fun switchPlayerLine(state: AppState, event: AppEvent.SwitchPlayerLine, nowMs: Long): AppState {
    val player = state.player ?: return state
    if (state.overlay != Overlay.PLAYER || event.lineKey == player.lineKey) return state
    val lines = state.detail?.takeIf { it.sourceId == player.sourceId && it.vodId == player.vodId }
        ?.detail?.lines ?: return state
    val target = lines.firstOrNull { it.key == event.lineKey } ?: return state
    val current = lines.firstOrNull { it.key == player.lineKey }
    val episode = matchingLineEpisode(current, player.episodeKey, target)
        ?: return state.copy(message = "这条线路没有当前剧集")
    val position = clampPosition(event.positionMs, player.durationMs)
    val snapshot = player.copy(positionMs = position)
    val saved = remember(state.copy(player = snapshot), nowMs, completed = player.phase == PlayPhase.COMPLETED)
    return openPlayer(saved, target, episode, nowMs, switchedFrom = snapshot)
}

private fun openPlayer(
    state: AppState,
    line: ParsedLine,
    episode: ParsedEpisode,
    nowMs: Long,
    switchedFrom: PlayerUi? = null,
): AppState {
    val detail = state.detail ?: return state
    val source = state.sources.firstOrNull { it.sourceId == detail.sourceId }
        ?: return state.copy(message = "数据源不存在")
    if (source.protocol == CATVOD_SPIDER && (!source.enabled || source.tvBox?.approvedSha256 == null)) {
        return state.copy(message = "请在数据源中授权并启用此 Spider")
    }
    val needsResolve = needsCatalogPlayback(source.protocol, source.tvBox, episode)
    if (!needsResolve && episode.mediaUrl.startsWith("http://") && !source.allowCleartext) {
        return state.copy(message = "该源未允许 HTTP")
    }
    val saved = state.history.firstOrNull {
        it.sourceId == source.sourceId && it.vodId == detail.vodId && it.episodeKey == episode.key
    }
    val position = switchedFrom?.positionMs
        ?: resumePosition(saved?.positionMs ?: 0, saved?.durationMs, saved?.completed == true)
    val generation = (state.player?.generation ?: 0) + 1
    val request = if (needsResolve) null else PlaybackRequest(
        episodeKey = episode.key,
        url = episode.mediaUrl,
        kind = episode.kind,
        headers = selectHeaders(
            episode.mediaUrl,
            setOfNotNull(hostOf(episode.mediaUrl)),
            SourcePolicy.cmsRequestHeaders(),
        ),
    )
    return state.copy(
        overlay = Overlay.PLAYER,
        returnEpisodeKey = episode.key,
        detail = detail.copy(selectedLineKey = line.key, focusedEpisodeKey = episode.key, loading = false),
        player = PlayerUi(
            generation = generation,
            sourceId = source.sourceId,
            vodId = detail.vodId,
            title = detail.detail?.title?.ifBlank { detail.titleHint } ?: detail.titleHint,
            lineKey = line.key,
            episodeKey = episode.key,
            episodeTitle = episode.title,
            phase = PlayPhase.RESOLVING,
            positionMs = position,
            durationMs = if (switchedFrom == null) saved?.durationMs else null,
            failure = null,
            qualities = emptyList(),
            qualityId = switchedFrom?.qualityId,
            request = request,
            startPaused = switchedFrom?.phase == PlayPhase.PAUSED || switchedFrom?.startPaused == true,
        ),
        message = null,
    ).let { remember(it, nowMs, completed = false) }
}

private fun playerReady(state: AppState, event: AppEvent.PlayerReady): AppState {
    val player = state.player ?: return state
    if (player.generation != event.generation || player.phase != PlayPhase.RESOLVING) return state
    return state.copy(
        player = player.copy(
            phase = if (player.startPaused) PlayPhase.PAUSED else PlayPhase.PLAYING,
            startPaused = false,
            durationMs = event.durationMs,
            positionMs = clampPosition(player.positionMs, event.durationMs),
            failure = null,
        ),
    )
}

private fun togglePlay(state: AppState, nowMs: Long): AppState {
    val player = state.player ?: return state
    val next = when (player.phase) {
        PlayPhase.PLAYING -> player.copy(phase = PlayPhase.PAUSED)
        PlayPhase.PAUSED, PlayPhase.BUFFERING -> player.copy(phase = PlayPhase.PLAYING)
        PlayPhase.COMPLETED -> player.copy(phase = PlayPhase.PLAYING, positionMs = 0)
        PlayPhase.ERROR, PlayPhase.RESOLVING -> player
    }
    val updated = state.copy(player = next)
    return if (next.phase == PlayPhase.PAUSED) remember(updated, nowMs, completed = false) else updated
}

private fun tick(state: AppState, event: AppEvent.Tick, nowMs: Long): AppState {
    val player = state.player ?: return state
    if (player.generation != event.generation || player.phase != PlayPhase.PLAYING) return state
    val position = clampPosition(event.positionMs, player.durationMs)
    val done = player.durationMs != null && player.durationMs > 0 && position >= player.durationMs
    val updated = state.copy(
        player = player.copy(positionMs = position, phase = if (done) PlayPhase.COMPLETED else PlayPhase.PLAYING),
    )
    return remember(updated, nowMs, done)
}

private fun playerEnded(state: AppState, event: AppEvent.PlayerEnded, nowMs: Long): AppState {
    val player = state.player ?: return state
    if (player.generation != event.generation) return state
    val ended = player.copy(phase = PlayPhase.COMPLETED, positionMs = player.durationMs ?: event.positionMs)
    return nextEpisode(remember(state.copy(player = ended), nowMs, completed = true), nowMs)
}

private fun nextEpisode(state: AppState, nowMs: Long): AppState {
    val player = state.player ?: return state
    val line = state.detail?.takeIf { it.sourceId == player.sourceId && it.vodId == player.vodId }
        ?.detail?.lines?.firstOrNull { it.key == player.lineKey } ?: return state
    val index = line.episodes.indexOfFirst { it.key == player.episodeKey }
    if (index < 0) return state
    val next = line.episodes.getOrNull(index + 1) ?: return state
    val saved = remember(state, nowMs, player.phase == PlayPhase.COMPLETED)
    return openPlayer(saved, line, next, nowMs)
}

private fun previousEpisode(state: AppState, nowMs: Long): AppState {
    val player = state.player ?: return state
    val line = state.detail?.detail?.lines?.firstOrNull { it.key == player.lineKey } ?: return state
    val index = line.episodes.indexOfFirst { it.key == player.episodeKey }
    val previous = line.episodes.getOrNull(index - 1) ?: return state.copy(message = "已经是第一集")
    val saved = remember(state, nowMs, player.phase == PlayPhase.COMPLETED)
    return openPlayer(saved, line, previous, nowMs)
}

private fun retry(state: AppState): AppState {
    val player = state.player ?: return state
    return state.copy(
        player = player.copy(
            generation = player.generation + 1,
            phase = PlayPhase.RESOLVING,
            failure = null,
        ),
    )
}

private fun playerFailed(state: AppState, event: AppEvent.PlayerFailed, nowMs: Long): AppState {
    val player = state.player ?: return state
    if (player.generation != event.generation) return state
    return remember(
        state.copy(player = player.copy(phase = PlayPhase.ERROR, failure = event.kind)),
        nowMs,
        completed = false,
    )
}

private fun queueEpisodes(state: AppState, episodeKeys: Set<String>): AppState {
    val detail = state.detail ?: return state
    val parsed = detail.detail ?: return state.copy(message = "详情还没准备好")
    val line = parsed.lines.firstOrNull { it.key == detail.selectedLineKey } ?: return state.copy(message = "请先选择线路")
    val items = episodeKeys.mapNotNull { key ->
        val episode = line.episodes.firstOrNull { it.key == key } ?: return@mapNotNull null
        NewDownload(
            key = DownloadKey(detail.sourceId, detail.vodId, line.key, episode.key, "auto"),
            seriesTitle = parsed.title.ifBlank { detail.titleHint },
            episodeTitle = episode.title,
            bytesExpected = null,
            mediaUrl = episode.mediaUrl,
        )
    }
    if (items.isEmpty()) return state.copy(message = "没有可下载的剧集")
    val report = submitAll(state.downloads, items, waitingForNetwork = state.prefs.wifiOnly)
    val wait = if (state.prefs.wifiOnly) "，仅 Wi-Fi 开启，任务等待网络" else ""
    return state.copy(
        downloads = report.state,
        message = "已加入 ${report.added} 项，跳过重复 ${report.skipped} 项，大小未确定$wait",
    )
}

private fun playOffline(state: AppState, id: String): AppState {
    val task = state.downloads.tasks.firstOrNull { it.id == id } ?: return state
    if (!canPlayOffline(task)) return state.copy(message = "只有完整下载的内容可以离线播放")
    val path = task.localPath ?: return state.copy(message = "离线文件路径丢失，请重新下载")
    return state.copy(
        overlay = Overlay.PLAYER,
        player = PlayerUi(
            generation = (state.player?.generation ?: 0L) + 1,
            sourceId = task.key.sourceId,
            vodId = task.key.vodId,
            title = task.seriesTitle,
            lineKey = task.key.lineKey,
            episodeKey = task.key.episodeKey,
            episodeTitle = task.episodeTitle,
            phase = PlayPhase.BUFFERING,
            positionMs = 0,
            durationMs = null,
            failure = null,
            qualities = emptyList(),
            qualityId = null,
            request = PlaybackRequest(task.key.episodeKey, "file://$path", MediaKind.OTHER, emptyMap()),
        ),
    )
}

private fun toggleFavorite(state: AppState): AppState {
    val detail = state.detail ?: return state
    val title = detail.detail?.title?.ifBlank { null } ?: detail.titleHint
    val exists = state.favorites.any { it.sourceId == detail.sourceId && it.vodId == detail.vodId }
    val favorites = if (exists) {
        state.favorites.filterNot { it.sourceId == detail.sourceId && it.vodId == detail.vodId }
    } else {
        state.favorites + FavoriteRecord(
            sourceId = detail.sourceId,
            sourceName = state.sources.firstOrNull { it.sourceId == detail.sourceId }?.name.orEmpty(),
            vodId = detail.vodId,
            title = title,
            cover = detail.detail?.cover,
        )
    }
    return state.copy(favorites = favorites, message = if (exists) "已取消收藏" else "已收藏")
}

private fun remember(state: AppState, nowMs: Long, completed: Boolean): AppState {
    val player = state.player ?: return state
    val record = WatchRecord(
        sourceId = player.sourceId,
        sourceName = state.sources.firstOrNull { it.sourceId == player.sourceId }?.name.orEmpty(),
        vodId = player.vodId,
        title = player.title,
        cover = state.detail?.detail?.cover,
        lineKey = player.lineKey,
        episodeKey = player.episodeKey,
        episodeTitle = player.episodeTitle,
        positionMs = player.positionMs,
        durationMs = player.durationMs,
        completed = completed,
        updatedAtMs = nowMs,
    )
    val rest = state.history.filterNot {
        it.sourceId == record.sourceId && it.vodId == record.vodId && it.episodeKey == record.episodeKey
    }
    return state.copy(history = listOf(record) + rest)
}
