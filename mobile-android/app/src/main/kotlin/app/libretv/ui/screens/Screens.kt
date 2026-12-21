@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package app.libretv.ui.screens

import android.content.res.Configuration
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.BackHandler
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.material3.Button
import androidx.compose.material3.AssistChip
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.TextButton
import androidx.compose.material3.IconButton
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.FastForward
import androidx.compose.material.icons.filled.FastRewind
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.VideoLibrary
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import app.libretv.data.continueItems
import app.libretv.download.canPlayOffline
import app.libretv.download.etaMillis
import app.libretv.download.formatBytes
import app.libretv.download.formatEta
import app.libretv.download.statusText
import app.libretv.download.totals
import app.libretv.playback.PlayPhase
import app.libretv.playback.matchingLineEpisode
import app.libretv.source.DuplicateChoice
import app.libretv.source.CATVOD_SPIDER
import app.libretv.source.APPLE_CMS_XML
import app.libretv.source.TVBOX_REMOTE
import app.libretv.source.phaseText
import app.libretv.source.searchPhase
import app.libretv.source.skipReasonText
import app.libretv.ui.state.AppEvent
import app.libretv.ui.state.AppState
import app.libretv.ui.state.PhoneTab
import app.libretv.ui.state.SearchSort
import app.libretv.data.FavoriteRecord
import app.libretv.data.WatchRecord

enum class LibraryKind { FAVORITES, HISTORY }

@Composable
fun LibraryScreen(state: AppState, kind: LibraryKind, onEvent: (AppEvent) -> Unit) {
    val title = if (kind == LibraryKind.FAVORITES) "我的收藏" else "观看历史"
    val subtitle = if (kind == LibraryKind.FAVORITES) "收藏的影片会保留来源快照" else "从上次离开的集数继续播放"
    Column(Modifier.verticalScroll(rememberScrollState()).padding(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        PageHeader(title, subtitle)
        if (kind == LibraryKind.FAVORITES) {
            if (state.favorites.isEmpty()) EmptyLibrary("还没有收藏影片", "在详情页点击收藏，影片会出现在这里。")
            else state.favorites.forEach { favorite -> FavoriteTile(favorite, onEvent) }
        } else {
            if (state.history.isEmpty()) EmptyLibrary("还没有观看历史", "播放影片后，进度和集数会自动记录。")
            else continueItems(state.history).forEach { record -> HistoryTile(record, onEvent) }
        }
    }
}

@Composable
private fun EmptyLibrary(title: String, message: String) {
    ContentCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            Text(message, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun FavoriteTile(favorite: FavoriteRecord, onEvent: (AppEvent) -> Unit) {
    ContentCard(Modifier.fillMaxWidth()) {
        Row(Modifier.padding(10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            PlayablePoster(favorite.title, favorite.cover, Modifier.width(72.dp).height(100.dp), showTitle = false) {
                onEvent(AppEvent.OpenHit(favorite.sourceId, favorite.vodId, favorite.title, playImmediately = true))
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                MediaSummary(favorite.title, favorite.sourceName)
                OutlinedButton(onClick = { onEvent(AppEvent.OpenHit(favorite.sourceId, favorite.vodId, favorite.title)) }) { Text("查看详情") }
            }
        }
    }
}

@Composable
private fun HistoryTile(record: WatchRecord, onEvent: (AppEvent) -> Unit) {
    ContentCard(Modifier.fillMaxWidth()) {
        Row(Modifier.padding(10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            PosterPlaceholder(record.title, record.cover, Modifier.width(72.dp).height(100.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                MediaSummary(record.title, record.sourceName, record.episodeTitle)
                Button(onClick = { onEvent(AppEvent.ContinueWatching(record.sourceId, record.vodId, record.episodeKey)) }) { Text("继续播放") }
            }
        }
    }
}

@Composable
fun SourceScreen(state: AppState, takeInitialFocus: Boolean, onEvent: (AppEvent) -> Unit) {
    var query by remember { mutableStateOf("") }
    var pluginSource by remember { mutableStateOf<String?>(null) }
    var resolverSource by remember { mutableStateOf<String?>(null) }
    val visibleSources = state.sources.filter { query.isBlank() || it.name.contains(query, true) || it.apiUrl.contains(query, true) }
    Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 22.dp, vertical = 18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        PageHeader("数据源", "共 ${state.sources.size} 个 · 管理启用状态和连接质量") {
            OutlinedButton(onClick = { onEvent(AppEvent.ProbeSources) }) { Text("检测全部") }
        }
        ContentCard(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                SectionTitle(if (state.editor.editingId == null) "添加数据源" else "编辑数据源", "直连 Apple CMS 点播接口")
                TextField(state.editor.name, { onEvent(AppEvent.EditorName(it)) }, label = { Text("名称") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                TextField(state.editor.url, { onEvent(AppEvent.EditorUrl(it)) }, label = { Text("API 地址") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("允许 HTTP 明文连接", modifier = Modifier.weight(1f))
                    Switch(state.editor.allowCleartext, { onEvent(AppEvent.EditorCleartext(it)) })
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FocusButton(if (state.editor.editingId == null) "添加源" else "保存修改", takeInitialFocus) { onEvent(AppEvent.SubmitEditor) }
                    if (state.editor.editingId != null) OutlinedButton(onClick = { onEvent(AppEvent.ResetEditor) }) { Text("取消") }
                }
            }
        }
        ContentCard(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                SectionTitle("订阅链接", "支持 LibreTV JSON、TVBox 直连源、XML、远程扩展和 CatVod")
                SubscriptionControls(state, onEvent)
                if (state.subscription.pendingUrl != null) ImportPreviewBlock(state, onEvent)
                SectionTitle("粘贴配置")
                TextField(state.importText, { onEvent(AppEvent.ImportTextChanged(it)) }, label = { Text("粘贴配置 JSON") }, modifier = Modifier.fillMaxWidth(), minLines = 2)
                Button(onClick = { onEvent(AppEvent.PreviewImport) }) { Text("预览导入") }
                if (state.subscription.pendingUrl == null) ImportPreviewBlock(state, onEvent)
            }
        }
        TextField(query, { query = it }, label = { Text("搜索已保存的数据源") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
        if (visibleSources.isEmpty()) Text("没有匹配的数据源", color = MaterialTheme.colorScheme.onSurfaceVariant)
        visibleSources.forEach { source ->
            ContentCard(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(source.name, style = MaterialTheme.typography.titleMedium)
                            val protocol = when (source.protocol) {
                                CATVOD_SPIDER -> "CatVod Spider"
                                APPLE_CMS_XML -> "Apple CMS XML"
                                TVBOX_REMOTE -> "TVBox 远程扩展"
                                else -> "Apple CMS JSON"
                            }
                            Text("$protocol · ${source.apiUrl.substringBefore('?')}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        StatusPill(if (source.enabled) "已启用" else "已停用", source.enabled)
                    }
                    state.sourceHealth[source.sourceId]?.let { health ->
                        Text(if (health.ok) "连接正常 · ${health.latencyMs} ms" else "连接失败 · ${health.message ?: "无法访问"}", color = if (health.ok) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                    }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (source.protocol == CATVOD_SPIDER && source.tvBox?.approvedSha256 == null) {
                            OutlinedButton(onClick = { pluginSource = source.sourceId }) { Text("授权并启用") }
                        } else {
                            OutlinedButton(onClick = { onEvent(AppEvent.SetSourceEnabled(source.sourceId, !source.enabled)) }) { Text(if (source.enabled) "停用" else "启用") }
                        }
                        if (source.protocol == CATVOD_SPIDER && source.tvBox?.approvedSha256 != null) {
                            TextButton(onClick = { onEvent(AppEvent.ApproveSpider(source.sourceId, null)) }) { Text("撤销授权") }
                        }
                        if (source.tvBox?.resolvers?.isNotEmpty() == true) {
                            TextButton(onClick = { resolverSource = source.sourceId }) { Text("播放解析") }
                        }
                        OutlinedButton(onClick = { onEvent(AppEvent.StartEdit(source.sourceId)) }) { Text("编辑") }
                        OutlinedButton(onClick = { onEvent(AppEvent.AskDeleteSource(source.sourceId)) }) { Text("删除") }
                    }
                }
            }
        }
    }
    state.sources.firstOrNull { it.sourceId == pluginSource }?.let { source ->
        var digest by remember(source.sourceId) { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { pluginSource = null },
            title = { Text("授权 ${source.name}") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("JAR 会使用本应用的权限运行。请先确认发布者可信，再填写从可信渠道核对过的 SHA-256。")
                    TextField(digest, { digest = it }, label = { Text("SHA-256") }, singleLine = true)
                }
            },
            confirmButton = {
                TextButton(enabled = digest.trim().matches(Regex("[0-9a-fA-F]{64}")), onClick = {
                    onEvent(AppEvent.ApproveSpider(source.sourceId, digest))
                    pluginSource = null
                }) { Text("授权并启用") }
            },
            dismissButton = { TextButton(onClick = { pluginSource = null }) { Text("取消") } },
        )
    }
    state.sources.firstOrNull { it.sourceId == resolverSource }?.let { source ->
        val config = source.tvBox
        AlertDialog(
            onDismissRequest = { resolverSource = null },
            title = { Text("播放解析") },
            text = {
                Column(Modifier.heightIn(max = 220.dp).verticalScroll(rememberScrollState())) {
                    Text("请只为有授权的媒体选择可信接口。需要解析时，媒体地址会发送给所选接口。")
                    TextButton(onClick = {
                        onEvent(AppEvent.SelectSourceResolver(source.sourceId, null))
                        resolverSource = null
                    }) { Text(if (config?.selectedResolver == null) "关闭（当前）" else "关闭") }
                    config?.resolvers.orEmpty().forEach { resolver ->
                        TextButton(onClick = {
                            onEvent(AppEvent.SelectSourceResolver(source.sourceId, resolver.endpoint))
                            resolverSource = null
                        }) { Text(resolver.name + if (config?.selectedResolver == resolver.endpoint) "（当前）" else "") }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { resolverSource = null }) { Text("关闭") } },
        )
    }
}

@Composable
private fun ImportPreviewBlock(state: AppState, onEvent: (AppEvent) -> Unit) {
    val preview = state.importPreview ?: return
    if (preview.fatal != null) {
        Text(preview.fatal)
        TextButton(onClick = { onEvent(AppEvent.CancelImport) }) { Text("关闭") }
        return
    }
    if (preview.emptyConfig) Text("这份配置里没有点播源。")
    Text("可导入 ${preview.accepted.size} 条，重复 ${preview.duplicates.size} 条，待确认 HTTP ${preview.cleartextPending.size} 条，跳过 ${preview.skipped.size} 条。")
    if (preview.liveSkipped > 0) Text("直播源 ${preview.liveSkipped} 条将跳过。")
    preview.warnings.distinct().forEach { Text(it) }
    preview.skipped.forEach { Text("${it.label?.substringBefore('?') ?: "未命名"}：${skipReasonText(it.reason)}") }
    preview.duplicates.forEach { draft ->
        val choice = state.duplicateChoices[draft.catalogIdentity] ?: DuplicateChoice.SKIP
        Text("重复：${draft.name}")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(choice == DuplicateChoice.SKIP, { onEvent(AppEvent.ChooseDuplicate(draft.catalogIdentity, DuplicateChoice.SKIP)) }, label = { Text("跳过") })
            FilterChip(choice == DuplicateChoice.UPDATE, { onEvent(AppEvent.ChooseDuplicate(draft.catalogIdentity, DuplicateChoice.UPDATE)) }, label = { Text("更新") })
        }
    }
    preview.cleartextPending.forEach { draft ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("HTTP：${draft.name}")
            Switch(draft.catalogIdentity in state.cleartextAllowed, { onEvent(AppEvent.AllowCleartextUrl(draft.catalogIdentity, it)) })
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(onClick = { onEvent(AppEvent.ConfirmImport) }) {
            Text(if (state.subscription.pendingUrl != null) "确认并保存订阅" else "确认写入")
        }
        OutlinedButton(onClick = { onEvent(AppEvent.CancelImport) }) { Text("取消") }
    }
}

@Composable
fun SearchPane(state: AppState, takeInitialFocus: Boolean, onEvent: (AppEvent) -> Unit, showTitle: Boolean = true, showControls: Boolean = true) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (showTitle) SectionTitle("搜索影片", "从已启用的数据源获取结果")
        if (showControls) {
        TextField(
            value = state.search.query,
            onValueChange = { onEvent(AppEvent.SearchQueryChanged(it)) },
            label = { Text("搜索") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { onEvent(AppEvent.SubmitSearch) }),
        )
        if (state.search.history.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("搜索历史", color = MaterialTheme.colorScheme.onSurfaceVariant)
                OutlinedButton(onClick = { onEvent(AppEvent.ClearSearchHistory) }) { Text("清除") }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                state.search.history.forEach { query ->
                    AssistChip(onClick = { onEvent(AppEvent.UseSearchHistory(query)) }, label = { Text(query) })
                }
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            FilterChip(state.search.sourceFilterId == null, { onEvent(AppEvent.SearchSourceFilter(null)) }, label = { Text("全部启用源", maxLines = 1) })
            state.sources.filter { it.enabled }.forEach { source ->
                FilterChip(
                    state.search.sourceFilterId == source.sourceId,
                    { onEvent(AppEvent.SearchSourceFilter(source.sourceId)) },
                    label = { Text(source.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                )
            }
        }
        FocusButton("搜索", takeInitialFocus) { onEvent(AppEvent.SubmitSearch) }
        }
        val phase = searchPhase(state.search.board)
        val label = phaseText(phase)
        if (label.isNotEmpty()) Text(label)
        if (showControls) {
            state.search.board.failures.forEach { Text("${it.sourceName}：${it.detail}") }
        } else if (state.search.board.failures.isNotEmpty()) {
            Text("${state.search.board.failures.size} 个数据源未响应", style = MaterialTheme.typography.bodySmall)
        }
        val sortedHits = when (state.search.sort) {
            SearchSort.RELEVANCE -> state.search.board.hits
            SearchSort.TITLE -> state.search.board.hits.sortedBy { it.title.lowercase() }
            SearchSort.YEAR -> state.search.board.hits.sortedByDescending { it.year.orEmpty() }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("排序", color = MaterialTheme.colorScheme.onSurfaceVariant)
            FilterChip(state.search.sort == SearchSort.RELEVANCE, { onEvent(AppEvent.SetSearchSort(SearchSort.RELEVANCE)) }, label = { Text("相关") })
            FilterChip(state.search.sort == SearchSort.TITLE, { onEvent(AppEvent.SetSearchSort(SearchSort.TITLE)) }, label = { Text("名称") })
            FilterChip(state.search.sort == SearchSort.YEAR, { onEvent(AppEvent.SetSearchSort(SearchSort.YEAR)) }, label = { Text("年份") })
        }
        val pageSize = 12
        val pageCount = (sortedHits.size + pageSize - 1) / pageSize
        val page = state.search.page.coerceAtMost((pageCount - 1).coerceAtLeast(0))
        val pageHits = sortedHits.drop(page * pageSize).take(pageSize)
        if (pageCount > 1) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedButton(onClick = { onEvent(AppEvent.PreviousSearchPage) }, enabled = page > 0) { Text("上一页") }
                Text("${page + 1} / $pageCount", color = MaterialTheme.colorScheme.onSurfaceVariant)
                OutlinedButton(onClick = { onEvent(AppEvent.NextSearchPage) }, enabled = page < pageCount - 1) { Text("下一页") }
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            pageHits.forEachIndexed { index, hit ->
                ContentCard(Modifier.fillMaxWidth(0.48f).semantics { contentDescription = "${hit.title}，来自${hit.sourceName}" }) {
                    Column(Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                        val poster = Modifier.fillMaxWidth().then(if (showControls) Modifier.aspectRatio(0.72f) else Modifier.height(124.dp))
                        PlayablePoster(hit.title, hit.cover, poster) {
                            onEvent(AppEvent.FocusSearchRow(index))
                            onEvent(AppEvent.OpenHit(hit.sourceId, hit.vodId, hit.title, playImmediately = true))
                        }
                        Text(listOfNotNull(hit.sourceName, hit.year, hit.typeName).joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        TextButton(onClick = {
                            onEvent(AppEvent.FocusSearchRow(index))
                            onEvent(AppEvent.OpenHit(hit.sourceId, hit.vodId, hit.title))
                        }, modifier = Modifier.fillMaxWidth()) { Text("详情") }
                    }
                }
            }
        }
    }
}

@Composable
internal fun PlayablePoster(title: String, cover: String?, poster: Modifier, showTitle: Boolean = true, onPlay: () -> Unit) {
    Column(
        Modifier.clickable(onClickLabel = "播放 $title", onClick = onPlay),
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Box {
            PosterPlaceholder(title, cover, poster)
            Box(
                Modifier.align(Alignment.BottomEnd).padding(6.dp)
                    .background(Color.Black.copy(alpha = 0.75f), RoundedCornerShape(50)).padding(5.dp),
            ) {
                Icon(Icons.Filled.PlayArrow, contentDescription = null, tint = Color.White)
            }
        }
        if (showTitle) Text(title, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun DetailScreen(state: AppState, takeInitialFocus: Boolean, onEvent: (AppEvent) -> Unit) {
    val detail = state.detail
    Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (detail == null) return@Column
        val title = detail.detail?.title?.ifBlank { null } ?: detail.titleHint
        val line = detail.detail?.lines?.firstOrNull { it.key == detail.selectedLineKey }
        val resume = state.history.asSequence()
            .filter { it.sourceId == detail.sourceId && it.vodId == detail.vodId && it.lineKey == line?.key }
            .filter { record -> line?.episodes?.any { it.key == record.episodeKey } == true }
            .maxByOrNull { it.updatedAtMs }
            ?.takeIf { app.libretv.playback.resumePosition(it.positionMs, it.durationMs, it.completed) > 0 }
        val playEpisode = line?.episodes?.let { episodes ->
            episodes.firstOrNull { it.key == (resume?.episodeKey ?: detail.focusedEpisodeKey) } ?: episodes.firstOrNull()
        }
        val favorite = state.favorites.any { it.sourceId == detail.sourceId && it.vodId == detail.vodId }
        ContentCard(Modifier.fillMaxWidth()) {
            Row(Modifier.padding(14.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.Top) {
                PosterPlaceholder(title, detail.detail?.cover, Modifier.width(112.dp).height(156.dp))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(title, style = MaterialTheme.typography.headlineSmall)
                    val metadata = listOfNotNull(detail.detail?.year, detail.detail?.typeName).filter { it.isNotBlank() }
                    if (metadata.isNotEmpty()) Text(metadata.joinToString("  "), style = MaterialTheme.typography.bodySmall)
                    if (detail.detail != null) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            playEpisode?.let { episode ->
                                FocusButton(if (resume == null) "播放" else "继续播放", takeInitialFocus) {
                                    onEvent(AppEvent.PlayEpisode(episode.key))
                                }
                            }
                            OutlinedButton(onClick = { onEvent(AppEvent.ToggleFavorite) }) {
                                Text(if (favorite) "取消收藏" else "收藏")
                            }
                        }
                        resume?.let { Text("${it.episodeTitle}  ${timeLabel(it.positionMs)}", style = MaterialTheme.typography.bodySmall) }
                    }
                    detail.detail?.description?.takeIf { it.isNotBlank() }?.let {
                        Text(it, maxLines = 5, overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
        if (detail.loading) Text(if (detail.playImmediately) "正在准备播放…" else "正在读取详情…")
        detail.failure?.let {
            Text(it.detail)
            Button(onClick = {
                onEvent(AppEvent.OpenHit(detail.sourceId, detail.vodId, detail.titleHint, detail.playImmediately))
            }) { Text("重试") }
        }
        detail.detail?.warnings?.forEach { Text(it) }
        val parsed = detail.detail
        if (parsed != null) {
            if (parsed.lines.none { it.episodes.isNotEmpty() }) Text("当前来源没有可播放的剧集")
            SectionTitle("播放线路")
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                parsed.lines.forEach { line ->
                    FilterChip(
                        detail.selectedLineKey == line.key,
                        { onEvent(AppEvent.SelectLine(line.key)) },
                        label = { Text(if (line.episodes.isEmpty()) "${line.name}（无地址）" else line.name) },
                    )
                }
            }
            line?.let { selected ->
                SectionTitle("选集", "共 ${selected.episodes.size} 集")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    selected.episodes.forEach { episode ->
                        FilterChip(
                            selected = episode.key == playEpisode?.key,
                            onClick = { onEvent(AppEvent.PlayEpisode(episode.key)) },
                            label = { Text(episode.title) },
                        )
                    }
                }
            }
            if (line != null && line.episodes.isNotEmpty()) {
                OutlinedButton(onClick = { onEvent(AppEvent.DownloadEpisodes(line.episodes.map { it.key }.toSet())) }) {
                    Text("下载这一线路")
                }
            }
        }
        OutlinedButton(onClick = { onEvent(AppEvent.Back) }) { Text("返回") }
    }
}

@Composable
fun PlayerScreen(state: AppState, takeInitialFocus: Boolean, onEvent: (AppEvent) -> Unit) {
    val player = state.player ?: return
    val context = androidx.compose.ui.platform.LocalContext.current
    var localRequest by remember(player.generation) { mutableStateOf<app.libretv.playback.PlaybackRequest?>(null) }
    val engine = remember(player.generation, player.request, localRequest) { app.libretv.playback.Media3PlayerEngine(context) }
    val mediaPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        uri ?: return@rememberLauncherForActivityResult
        runCatching { context.contentResolver.takePersistableUriPermission(uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        localRequest = app.libretv.playback.PlaybackRequest(player.episodeKey, uri.toString(), app.libretv.source.MediaKind.OTHER, emptyMap())
    }
    val subtitlePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        uri ?: return@rememberLauncherForActivityResult
        runCatching { context.contentResolver.takePersistableUriPermission(uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        localRequest = (localRequest ?: player.request)?.copy(subtitleUri = uri.toString())
    }
    val renderedPlayer = if (localRequest == null) player else player.copy(request = localRequest)
    val landscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE
    var playerPanel by remember(player.sourceId, player.vodId) { mutableStateOf<PlayerPanel?>(null) }
    var controlsVisible by remember(player.generation) { mutableStateOf(true) }
    var scrubPosition by remember(player.generation) { mutableStateOf<Long?>(null) }
    var interaction by remember(player.generation) { mutableStateOf(0) }
    var skipFeedback by remember(player.generation) { mutableStateOf<Boolean?>(null) }
    var playbackSpeed by remember(player.sourceId, player.vodId) { mutableStateOf(1f) }
    var buffering by remember(engine) { mutableStateOf(false) }
    val lines = state.detail
        ?.takeIf { it.sourceId == player.sourceId && it.vodId == player.vodId }
        ?.detail?.lines.orEmpty()
    val currentLine = lines.firstOrNull { it.key == player.lineKey }
    val episodes = currentLine?.episodes.orEmpty()
    val lineOptions = remember(lines, currentLine, player.episodeKey) {
        lines.map { it to (matchingLineEpisode(currentLine, player.episodeKey, it) != null) }
    }
    val canOpenLines = lineOptions.any { (line, playable) -> playable && line.key != player.lineKey }
    val episodeIndex = episodes.indexOfFirst { it.key == player.episodeKey }
    val seekTo: (Long) -> Unit = { target ->
        scrubPosition = null
        interaction++
        engine.seekTo(target)
        onEvent(AppEvent.SeekTo(target))
    }
    val closePanel = { playerPanel = null }
    LaunchedEffect(player.lineKey) {
        if (playerPanel == PlayerPanel.LINES) closePanel()
    }
    BackHandler(enabled = landscape && playerPanel != null, onBack = closePanel)
    LaunchedEffect(skipFeedback, interaction) {
        if (skipFeedback != null) {
            kotlinx.coroutines.delay(650)
            skipFeedback = null
        }
    }
    LaunchedEffect(controlsVisible, player.generation, playerPanel, player.phase, interaction, scrubPosition != null) {
        if (controlsVisible && playerPanel == null && player.phase == PlayPhase.PLAYING && scrubPosition == null) {
            kotlinx.coroutines.delay(4_000)
            controlsVisible = false
        }
    }
    val playerLayout = if (landscape) Modifier.fillMaxSize().background(Color.Black)
        else Modifier.verticalScroll(rememberScrollState()).padding(16.dp)
    Column(playerLayout, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (!landscape) Text(player.title, style = MaterialTheme.typography.headlineSmall)
        Box(if (landscape) Modifier.fillMaxSize() else Modifier.fillMaxWidth()) {
            VideoSurface(
                engine,
                renderedPlayer,
                onEvent,
                fullScreen = landscape,
                onVideoTap = { if (playerPanel == null) controlsVisible = !controlsVisible },
                onVideoDoubleTap = if (landscape && state.formFactor == app.libretv.ui.FormFactor.PHONE) ({ forward ->
                    val exo = engine.player
                    val duration = player.durationMs
                    if (playerPanel == null && scrubPosition == null && exo?.isCurrentMediaItemSeekable == true &&
                        duration != null && duration > 0 && player.phase in setOf(PlayPhase.PLAYING, PlayPhase.PAUSED)
                    ) {
                        val offset = if (forward) 10_000L else -10_000L
                        seekTo((exo.currentPosition + offset).coerceIn(0L, duration))
                        skipFeedback = forward
                    }
                }) else null,
                playbackSpeed = playbackSpeed,
                onBufferingChanged = { buffering = it },
            )
            skipFeedback?.takeIf { playerPanel == null }?.let { forward ->
                Row(
                    Modifier.align(if (forward) Alignment.CenterEnd else Alignment.CenterStart)
                        .padding(horizontal = 32.dp)
                        .background(Color.Black.copy(alpha = 0.68f), RoundedCornerShape(24.dp))
                        .padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Icon(if (forward) Icons.Filled.FastForward else Icons.Filled.FastRewind, null, tint = Color.White)
                    Text(if (forward) "+10 秒" else "−10 秒", color = Color.White)
                }
            }
            if (landscape && playerPanel == null) {
                val status = when {
                    player.phase == PlayPhase.ERROR -> "播放失败"
                    player.phase == PlayPhase.RESOLVING -> "正在加载视频"
                    buffering && player.phase == PlayPhase.PLAYING -> "正在缓冲"
                    else -> null
                }
                if (status != null) {
                    Column(
                        Modifier.align(Alignment.Center).background(Color.Black.copy(alpha = 0.8f), RoundedCornerShape(12.dp)).padding(16.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        if (player.phase != PlayPhase.ERROR) CircularProgressIndicator()
                        Text(status, color = Color.White)
                        if (player.phase == PlayPhase.ERROR) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(onClick = { onEvent(AppEvent.RetryPlayback) }) { Text("重试") }
                                if (canOpenLines) {
                                    OutlinedButton(onClick = { playerPanel = PlayerPanel.LINES }) { Text("换线路") }
                                }
                                OutlinedButton(onClick = { onEvent(AppEvent.Back) }) { Text("返回详情") }
                            }
                        }
                    }
                }
            }
            if (landscape && (controlsVisible || player.phase != PlayPhase.PLAYING) && playerPanel == null) {
                Text(
                    listOf(player.title, player.episodeTitle).filter { it.isNotBlank() }.distinct().joinToString("  ·  "),
                    modifier = Modifier.align(Alignment.TopCenter).padding(horizontal = 64.dp, vertical = 14.dp),
                    color = Color.White,
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                PlayerControlBar(
                    player = player,
                    modifier = Modifier.align(Alignment.BottomCenter),
                    scrubPosition = scrubPosition,
                    onScrub = { scrubPosition = it },
                    onScrubFinished = { scrubPosition?.let(seekTo) },
                    onSeek = seekTo,
                    onToggle = {
                        controlsVisible = true
                        interaction++
                        if (player.phase == PlayPhase.PLAYING) engine.pause() else {
                            if (player.phase == PlayPhase.COMPLETED) engine.seekTo(0)
                            engine.play()
                        }
                        onEvent(AppEvent.TogglePlay)
                    },
                    onPrevious = if (episodeIndex > 0) ({ onEvent(AppEvent.PreviousEpisode) }) else null,
                    onNext = if (episodeIndex in 0 until episodes.lastIndex) ({ onEvent(AppEvent.NextEpisode) }) else null,
                    hasEpisodes = episodes.size > 1,
                    hasLines = canOpenLines,
                    onPanel = {
                        controlsVisible = true
                        playerPanel = it
                    },
                )
                IconButton(
                onClick = { onEvent(AppEvent.Back) },
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(8.dp)
                    .background(Color.Black.copy(alpha = 0.58f), RoundedCornerShape(8.dp)),
                ) { Icon(Icons.Filled.ArrowBack, contentDescription = "返回", tint = Color.White) }
            } else if (!landscape) {
                TextButton(onClick = { onEvent(AppEvent.Back) }, modifier = Modifier.align(Alignment.TopStart).padding(8.dp)) { Text("‹ 返回") }
            }
            if (landscape) {
                PlayerDrawers(
                    modifier = Modifier.matchParentSize(),
                    panel = playerPanel,
                    player = player,
                    episodes = episodes,
                    lines = lineOptions,
                    lineMessage = state.message,
                    playbackSpeed = playbackSpeed,
                    onClose = closePanel,
                    onEpisode = { episodeKey ->
                        closePanel()
                        if (episodeKey != player.episodeKey) onEvent(AppEvent.PlayEpisode(episodeKey))
                    },
                    onLine = { lineKey ->
                        onEvent(AppEvent.DismissMessage)
                        val position = if (player.phase == PlayPhase.RESOLVING || player.phase == PlayPhase.ERROR) {
                            player.positionMs
                        } else {
                            engine.player?.currentPosition ?: player.positionMs
                        }
                        onEvent(AppEvent.SwitchPlayerLine(lineKey, position))
                    },
                    onQuality = { onEvent(AppEvent.SelectQuality(it)) },
                    onAudio = { index ->
                        engine.selectAudioTrack(index)
                        onEvent(AppEvent.SelectAudioTrack(index))
                    },
                    onSpeed = { speed ->
                        playbackSpeed = speed
                        engine.player?.setPlaybackSpeed(speed)
                    },
                    onLocalMedia = {
                        closePanel()
                        mediaPicker.launch(arrayOf("video/*", "audio/*"))
                    },
                    onSubtitle = {
                        closePanel()
                        subtitlePicker.launch(arrayOf("text/*", "application/x-subrip", "application/ttml+xml"))
                    },
                )
            }
        }
        if (!landscape) {
        Text("${player.episodeTitle} · ${phaseLabel(player.phase)}")
        player.failure?.let { Text("播放失败。可以重试，或返回详情换线路。") }
        val duration = player.durationMs
        val fraction = if (duration != null && duration > 0) player.positionMs.toFloat() / duration else 0f
        Slider(
            value = fraction.coerceIn(0f, 1f),
            onValueChange = { value ->
                val target = if (duration != null && duration > 0) (value * duration).toLong() else 0L
                engine.seekTo(target)
                onEvent(AppEvent.SeekTo(target))
            },
            modifier = Modifier.fillMaxWidth(),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FocusButton(
                if (player.phase == PlayPhase.PLAYING) "暂停" else "播放",
                takeInitialFocus,
            ) {
                if (player.phase == PlayPhase.PLAYING) engine.pause() else {
                    if (player.phase == PlayPhase.COMPLETED) engine.seekTo(0)
                    engine.play()
                }
                onEvent(AppEvent.TogglePlay)
            }
            Button(onClick = { onEvent(AppEvent.NextEpisode) }) { Text("下一集") }
            Button(onClick = { onEvent(AppEvent.RetryPlayback) }) { Text("重试") }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { mediaPicker.launch(arrayOf("video/*", "audio/*")) }) { Text("打开本地媒体") }
            OutlinedButton(onClick = { subtitlePicker.launch(arrayOf("text/*", "application/x-subrip", "application/ttml+xml")) }) { Text("加载字幕") }
        }
        if (player.qualities.isEmpty()) {
            Text("清晰度要等播放器报告可用轨道。")
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                player.qualities.forEach { quality ->
                    FilterChip(player.qualityId == quality, { onEvent(AppEvent.SelectQuality(quality)) }, label = { Text(quality) })
                }
            }
        }
        if (player.audioTracks.size > 1) {
            Text("音轨", style = MaterialTheme.typography.titleSmall)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                player.audioTracks.forEachIndexed { index, label ->
                    FilterChip(
                        selected = player.selectedAudioTrack == index,
                        onClick = {
                            engine.selectAudioTrack(index)
                            onEvent(AppEvent.SelectAudioTrack(index))
                        },
                        label = { Text(label) },
                    )
                }
            }
        }
            Text("选集", style = MaterialTheme.typography.titleMedium)
            state.detail?.detail?.lines?.firstOrNull { it.key == player.lineKey }?.episodes?.forEach { episode ->
                OutlinedButton(onClick = { onEvent(AppEvent.PlayEpisode(episode.key)) }, modifier = Modifier.fillMaxWidth()) {
                    Text(episode.title)
                }
            }
            OutlinedButton(onClick = { onEvent(AppEvent.Back) }) { Text("返回详情") }
        }
    }
}

@Composable
private fun PlayerControlBar(
    player: app.libretv.ui.state.PlayerUi,
    modifier: Modifier = Modifier,
    scrubPosition: Long?,
    onScrub: (Long) -> Unit,
    onScrubFinished: () -> Unit,
    onSeek: (Long) -> Unit,
    onToggle: () -> Unit,
    onPrevious: (() -> Unit)?,
    onNext: (() -> Unit)?,
    hasEpisodes: Boolean,
    hasLines: Boolean,
    onPanel: (PlayerPanel) -> Unit,
) {
    val duration = player.durationMs ?: 0L
    val position = scrubPosition ?: player.positionMs
    val canToggle = player.phase in setOf(PlayPhase.PLAYING, PlayPhase.PAUSED, PlayPhase.COMPLETED)
    val canSeek = duration > 0 && canToggle
    Column(modifier.fillMaxWidth().background(Color.Black.copy(alpha = 0.72f)).padding(horizontal = 12.dp, vertical = 4.dp)) {
        Slider(
            value = if (duration > 0) (position.toFloat() / duration).coerceIn(0f, 1f) else 0f,
            enabled = canSeek,
            onValueChange = { onScrub((duration * it).toLong()) },
            onValueChangeFinished = onScrubFinished,
            modifier = Modifier.fillMaxWidth().height(28.dp),
        )
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
            if (onPrevious != null) IconButton(onClick = onPrevious) { Icon(Icons.Filled.SkipPrevious, "上一集", tint = Color.White) }
            IconButton(enabled = canSeek, onClick = { onSeek((player.positionMs - 10_000).coerceAtLeast(0)) }) { Icon(Icons.Filled.FastRewind, "快退十秒", tint = Color.White.copy(alpha = if (canSeek) 1f else 0.38f)) }
            IconButton(enabled = canToggle, onClick = onToggle) {
                val playing = player.phase == PlayPhase.PLAYING
                Icon(if (playing) Icons.Filled.Pause else Icons.Filled.PlayArrow, if (playing) "暂停" else "播放", tint = Color.White.copy(alpha = if (canToggle) 1f else 0.38f))
            }
            IconButton(enabled = canSeek, onClick = { onSeek((player.positionMs + 10_000).coerceAtMost(duration)) }) { Icon(Icons.Filled.FastForward, "快进十秒", tint = Color.White.copy(alpha = if (canSeek) 1f else 0.38f)) }
            if (onNext != null) IconButton(onClick = onNext) { Icon(Icons.Filled.SkipNext, "下一集", tint = Color.White) }
            Text("${timeLabel(position)} / ${if (duration > 0) timeLabel(duration) else "--:--"}", style = MaterialTheme.typography.bodySmall, color = Color.White)
            Spacer(Modifier.weight(1f))
            if (hasEpisodes) IconButton(onClick = { onPanel(PlayerPanel.EPISODES) }) { Icon(Icons.Filled.VideoLibrary, "选集", tint = Color.White) }
            if (hasLines) IconButton(onClick = { onPanel(PlayerPanel.LINES) }) { Icon(Icons.Filled.SwapHoriz, "播放线路", tint = Color.White) }
            IconButton(onClick = { onPanel(PlayerPanel.SETTINGS) }) { Icon(Icons.Filled.Tune, "设置", tint = Color.White) }
        }
    }
}

private fun timeLabel(ms: Long): String {
    val seconds = ms.coerceAtLeast(0) / 1000
    val hours = seconds / 3600
    return if (hours > 0) "%d:%02d:%02d".format(hours, seconds / 60 % 60, seconds % 60)
    else "%02d:%02d".format(seconds / 60, seconds % 60)
}

@Composable
fun DownloadScreen(state: AppState, takeInitialFocus: Boolean, onEvent: (AppEvent) -> Unit) {
    val totals = totals(state.downloads.tasks)
    Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        PageHeader("下载", "管理正在下载、已完成和等待中的任务")
        ContentCard(Modifier.fillMaxWidth()) {
            Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("已下载 ${formatBytes(totals.bytesDone)}", style = MaterialTheme.typography.titleMedium)
                    Text(if (totals.undetermined) "总大小未确定" else "共 ${formatBytes(totals.knownExpected)}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                FocusButton(if (state.downloads.globalPause) "继续全部" else "暂停全部", takeInitialFocus) {
                    onEvent(if (state.downloads.globalPause) AppEvent.ResumeAllDownloads else AppEvent.PauseAllDownloads)
                }
            }
        }
        if (state.downloads.tasks.isEmpty()) {
            EmptyLibrary("还没有下载任务", "在详情页选择线路后，可以把剧集保存到本地离线观看。")
        }
        state.downloads.tasks.groupBy { it.key.groupId }.forEach { (groupId, tasks) ->
            val collapsed = groupId in state.collapsedGroups
            ContentCard(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text(tasks.first().seriesTitle, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                        TextButton(onClick = { onEvent(AppEvent.ToggleDownloadGroup(groupId)) }) { Text(if (collapsed) "展开" else "收起") }
                    }
                    if (!collapsed) tasks.forEach { task ->
                    val speed = if (task.speedBps != null && task.status == app.libretv.download.TaskStatus.DOWNLOADING) {
                        "${formatBytes(task.speedBps)}/s"
                    } else {
                        "无速度"
                    }
                    val eta = formatEta(etaMillis(task))?.let { " 剩余 $it" }.orEmpty()
                    val size = task.bytesExpected?.let { formatBytes(it) } ?: "大小未确定"
                    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                        Text("${task.episodeTitle} · ${statusText(task.status)}", style = MaterialTheme.typography.titleMedium)
                        Text("$speed · $size$eta", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = { onEvent(AppEvent.PauseDownload(task.id)) }) { Text("暂停") }
                        OutlinedButton(onClick = { onEvent(AppEvent.ResumeDownload(task.id)) }) { Text("继续") }
                        OutlinedButton(onClick = { onEvent(AppEvent.DeleteDownload(task.id)) }) { Text("删除") }
                        if (canPlayOffline(task)) {
                            OutlinedButton(onClick = { onEvent(AppEvent.PlayOffline(task.id)) }) { Text("离线播放") }
                        }
                    }
                }
                }
            }
        }
    }
}

@Composable
fun SettingsScreen(state: AppState, takeInitialFocus: Boolean, onEvent: (AppEvent) -> Unit) {
    Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        PageHeader("设置", "把下载、数据源和播放环境整理在一起")
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top) {
            ContentCard(Modifier.weight(1f)) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    SectionTitle("下载策略", "控制后台任务的并发和网络条件")
                    Text("同时下载 ${state.prefs.downloadConcurrency}", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf(1, 2, 3).forEach { value ->
                            FilterChip(state.prefs.downloadConcurrency == value, { onEvent(AppEvent.SetConcurrency(value)) }, label = { Text("$value") })
                        }
                    }
                }
            }
            ContentCard(Modifier.weight(1f)) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    SectionTitle("网络条件", "避免移动网络下消耗流量")
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("仅 Wi-Fi 时下载", style = MaterialTheme.typography.titleMedium)
                            Text("开启后，任务会等待 Wi-Fi。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Switch(state.prefs.wifiOnly, { onEvent(AppEvent.SetWifiOnly(it)) })
                    }
                }
            }
        }
        ContentCard(Modifier.fillMaxWidth()) {
            Row(Modifier.padding(14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                FocusButton("导出配置", takeInitialFocus) { onEvent(AppEvent.ExportConfig) }
                if (state.phoneTab == PhoneTab.SETTINGS || state.formFactor == app.libretv.ui.FormFactor.TV) {
                    OutlinedButton(onClick = { onEvent(AppEvent.OpenSources) }) { Text("管理数据源") }
                    OutlinedButton(onClick = { onEvent(AppEvent.OpenExternalLibraries) }) { Text("外部媒体库") }
                }
            }
        }
        ContentCard(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                SectionTitle("诊断", "用于确认客户端版本和本地数据状态")
                Text("LibreTV Android ${state.formFactor.name} 0.1.0", style = MaterialTheme.typography.titleMedium)
                Text("调试包使用独立应用 ID，和正式包的数据分开存放。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text("已保存源 ${state.sources.size} 个。导出和诊断不包含地址里的口令。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
fun FocusButton(text: String, requestFocus: Boolean, onClick: () -> Unit) {
    val requester = remember { FocusRequester() }
    LaunchedEffect(requestFocus) {
        if (requestFocus) runCatching { requester.requestFocus() }
    }
    Button(onClick = onClick, modifier = Modifier.focusRequester(requester)) { Text(text) }
}

private fun phaseLabel(phase: PlayPhase): String = when (phase) {
    PlayPhase.RESOLVING -> "正在解析"
    PlayPhase.BUFFERING -> "正在缓冲"
    PlayPhase.PLAYING -> "播放中"
    PlayPhase.PAUSED -> "已暂停"
    PlayPhase.COMPLETED -> "已播完"
    PlayPhase.ERROR -> "播放失败"
}
