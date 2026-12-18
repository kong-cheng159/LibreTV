@file:OptIn(ExperimentalMaterial3Api::class)

package app.libretv.ui.screens

import android.content.res.Configuration
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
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
import app.libretv.source.DuplicateChoice
import app.libretv.source.phaseText
import app.libretv.source.searchPhase
import app.libretv.source.skipReasonText
import app.libretv.ui.state.AppEvent
import app.libretv.ui.state.AppState
import app.libretv.ui.state.PhoneTab

@Composable
fun HomeScreen(state: AppState, takeInitialFocus: Boolean, onEvent: (AppEvent) -> Unit) {
    Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("首页", style = MaterialTheme.typography.headlineSmall)
        if (state.sources.isEmpty()) {
            Text("先添加或导入自己的点播源。应用不会连接 LibreTV 服务。")
            FocusButton("添加数据源", takeInitialFocus) { onEvent(AppEvent.OpenSources) }
        } else {
            FocusButton("数据源", takeInitialFocus && continueItems(state.history).isEmpty()) { onEvent(AppEvent.OpenSources) }
        }
        Text("继续观看", style = MaterialTheme.typography.titleMedium)
        val watching = continueItems(state.history)
        if (watching.isEmpty()) {
            Text("还没有观看记录。")
        } else {
            watching.forEach { item ->
                Button(
                    onClick = { onEvent(AppEvent.ContinueWatching(item.sourceId, item.vodId, item.episodeKey)) },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("${item.title} · ${item.episodeTitle}")
                }
            }
        }
        SearchPane(state, takeInitialFocus && state.sources.isNotEmpty(), onEvent)
    }
}

@Composable
fun SourceScreen(state: AppState, takeInitialFocus: Boolean, onEvent: (AppEvent) -> Unit) {
    Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(if (state.editor.editingId == null) "添加数据源" else "编辑数据源", style = MaterialTheme.typography.headlineSmall)
        TextField(state.editor.name, { onEvent(AppEvent.EditorName(it)) }, label = { Text("名称") }, modifier = Modifier.fillMaxWidth())
        TextField(state.editor.url, { onEvent(AppEvent.EditorUrl(it)) }, label = { Text("API 地址") }, modifier = Modifier.fillMaxWidth())
        TextField(state.editor.detail, { onEvent(AppEvent.EditorDetail(it)) }, label = { Text("详情地址，可空") }, modifier = Modifier.fillMaxWidth())
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("允许这个源使用 HTTP")
            Switch(state.editor.allowCleartext, { onEvent(AppEvent.EditorCleartext(it)) })
        }
        FocusButton(if (state.editor.editingId == null) "保存" else "更新", takeInitialFocus) { onEvent(AppEvent.SubmitEditor) }
        if (state.editor.editingId != null) {
            OutlinedButton(onClick = { onEvent(AppEvent.ResetEditor) }) { Text("取消编辑") }
        }
        Text("导入 LibreTV 点播配置", style = MaterialTheme.typography.titleMedium)
        TextField(
            state.importText,
            { onEvent(AppEvent.ImportTextChanged(it)) },
            label = { Text("JSON") },
            modifier = Modifier.fillMaxWidth(),
            minLines = 3,
        )
        Button(onClick = { onEvent(AppEvent.PreviewImport) }) { Text("预览导入") }
        ImportPreviewBlock(state, onEvent)
        Text("已保存的源", style = MaterialTheme.typography.titleMedium)
        if (state.sources.isEmpty()) Text("还没有数据源。")
        state.sources.forEach { source ->
            Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                Text("${source.name}  ${if (source.enabled) "启用" else "停用"}")
                Text(source.apiUrl, style = MaterialTheme.typography.bodySmall)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { onEvent(AppEvent.SetSourceEnabled(source.sourceId, !source.enabled)) }) {
                        Text(if (source.enabled) "停用" else "启用")
                    }
                    OutlinedButton(onClick = { onEvent(AppEvent.StartEdit(source.sourceId)) }) { Text("编辑") }
                    OutlinedButton(onClick = { onEvent(AppEvent.AskDeleteSource(source.sourceId)) }) { Text("删除") }
                }
            }
        }
    }
}

@Composable
private fun ImportPreviewBlock(state: AppState, onEvent: (AppEvent) -> Unit) {
    val preview = state.importPreview ?: return
    if (preview.fatal != null) {
        Text(preview.fatal)
        return
    }
    if (preview.emptyConfig) Text("这份配置里没有点播源。")
    Text("可导入 ${preview.accepted.size} 条，重复 ${preview.duplicates.size} 条，待确认 HTTP ${preview.cleartextPending.size} 条，跳过 ${preview.skipped.size} 条。")
    if (preview.liveSkipped > 0) Text("直播源 ${preview.liveSkipped} 条将跳过。")
    preview.warnings.distinct().forEach { Text(it) }
    preview.skipped.forEach { Text("${it.label ?: "未命名"}：${skipReasonText(it.reason)}") }
    preview.duplicates.forEach { draft ->
        val choice = state.duplicateChoices[draft.apiUrl] ?: DuplicateChoice.SKIP
        Text("重复：${draft.name}")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(choice == DuplicateChoice.SKIP, { onEvent(AppEvent.ChooseDuplicate(draft.apiUrl, DuplicateChoice.SKIP)) }, label = { Text("跳过") })
            FilterChip(choice == DuplicateChoice.UPDATE, { onEvent(AppEvent.ChooseDuplicate(draft.apiUrl, DuplicateChoice.UPDATE)) }, label = { Text("更新") })
        }
    }
    preview.cleartextPending.forEach { draft ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("HTTP：${draft.name}")
            Switch(draft.apiUrl in state.cleartextAllowed, { onEvent(AppEvent.AllowCleartextUrl(draft.apiUrl, it)) })
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(onClick = { onEvent(AppEvent.ConfirmImport) }) { Text("确认写入") }
        OutlinedButton(onClick = { onEvent(AppEvent.CancelImport) }) { Text("取消") }
    }
}

@Composable
fun SearchPane(state: AppState, takeInitialFocus: Boolean, onEvent: (AppEvent) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        TextField(
            value = state.search.query,
            onValueChange = { onEvent(AppEvent.SearchQueryChanged(it)) },
            label = { Text("搜索") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { onEvent(AppEvent.SubmitSearch) }),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(state.search.sourceFilterId == null, { onEvent(AppEvent.SearchSourceFilter(null)) }, label = { Text("全部启用源") })
            state.sources.filter { it.enabled }.forEach { source ->
                FilterChip(
                    state.search.sourceFilterId == source.sourceId,
                    { onEvent(AppEvent.SearchSourceFilter(source.sourceId)) },
                    label = { Text(source.name) },
                )
            }
        }
        FocusButton("搜索", takeInitialFocus) { onEvent(AppEvent.SubmitSearch) }
        val phase = searchPhase(state.search.board)
        val label = phaseText(phase)
        if (label.isNotEmpty()) Text(label)
        state.search.board.failures.forEach { Text("${it.sourceName}：${it.detail}") }
        state.search.board.hits.forEachIndexed { index, hit ->
            Button(
                onClick = {
                    onEvent(AppEvent.FocusSearchRow(index))
                    onEvent(AppEvent.OpenHit(hit.sourceId, hit.vodId, hit.title))
                },
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = "${hit.title}，来自${hit.sourceName}" },
            ) {
                Text("${hit.title} · ${hit.sourceName}")
            }
        }
    }
}

@Composable
fun DetailScreen(state: AppState, takeInitialFocus: Boolean, onEvent: (AppEvent) -> Unit) {
    val detail = state.detail
    Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (detail == null) return@Column
        Text(detail.detail?.title?.ifBlank { null } ?: detail.titleHint, style = MaterialTheme.typography.headlineSmall)
        if (detail.loading) Text("正在读取详情")
        detail.failure?.let { Text("${it.detail}。可以返回后重试，或换一条线路。") }
        detail.detail?.description?.let { Text(it) }
        detail.detail?.warnings?.forEach { Text(it) }
        val parsed = detail.detail
        if (parsed != null) {
            Text("线路")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                parsed.lines.forEach { line ->
                    FilterChip(
                        detail.selectedLineKey == line.key,
                        { onEvent(AppEvent.SelectLine(line.key)) },
                        label = { Text(if (line.episodes.isEmpty()) "${line.name}（无地址）" else line.name) },
                    )
                }
            }
            val line = parsed.lines.firstOrNull { it.key == detail.selectedLineKey }
            val favorite = state.favorites.any { it.sourceId == detail.sourceId && it.vodId == detail.vodId }
            FocusButton(if (favorite) "取消收藏" else "收藏", takeInitialFocus && line?.episodes.isNullOrEmpty()) {
                onEvent(AppEvent.ToggleFavorite)
            }
            line?.episodes?.forEachIndexed { index, episode ->
                val focused = detail.focusedEpisodeKey == episode.key || state.returnEpisodeKey == episode.key
                FocusButton(
                    "${episode.title} · ${episode.kind.name}",
                    requestFocus = focused || (takeInitialFocus && index == 0 && detail.focusedEpisodeKey == null),
                ) { onEvent(AppEvent.PlayEpisode(episode.key)) }
            }
            if (line != null && line.episodes.isNotEmpty()) {
                Button(onClick = { onEvent(AppEvent.DownloadEpisodes(line.episodes.map { it.key }.toSet())) }) {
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
    val engine = remember(player.generation, player.request) { app.libretv.playback.Media3PlayerEngine(context) }
    val landscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE
    Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(player.title, style = MaterialTheme.typography.headlineSmall)
        VideoSurface(engine, player, onEvent)
        Text("${player.episodeTitle} · ${phaseLabel(player.phase)}")
        player.failure?.let { Text("播放失败。可以重试，或返回详情换线路。") }
        val duration = player.durationMs
        val fraction = if (duration != null && duration > 0) player.positionMs.toFloat() / duration else 0f
        if (landscape) {
            Text(if (duration == null) "时长未知" else "进度")
        }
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
        if (player.qualities.isEmpty()) {
            Text("清晰度要等播放器报告可用轨道。")
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                player.qualities.forEach { quality ->
                    FilterChip(player.qualityId == quality, { onEvent(AppEvent.SelectQuality(quality)) }, label = { Text(quality) })
                }
            }
        }
        if (!landscape) {
            Text("选集", style = MaterialTheme.typography.titleMedium)
            state.detail?.detail?.lines?.firstOrNull { it.key == player.lineKey }?.episodes?.forEach { episode ->
                OutlinedButton(onClick = { onEvent(AppEvent.PlayEpisode(episode.key)) }, modifier = Modifier.fillMaxWidth()) {
                    Text(episode.title)
                }
            }
        }
        OutlinedButton(onClick = { onEvent(AppEvent.Back) }) { Text("返回详情") }
    }
}

@Composable
fun DownloadScreen(state: AppState, takeInitialFocus: Boolean, onEvent: (AppEvent) -> Unit) {
    val totals = totals(state.downloads.tasks)
    Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("下载", style = MaterialTheme.typography.headlineSmall)
        Text(
            "已下载 ${formatBytes(totals.bytesDone)}" +
                if (totals.undetermined) "，总大小未确定" else " / ${formatBytes(totals.knownExpected)}",
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FocusButton(if (state.downloads.globalPause) "继续全部" else "暂停全部", takeInitialFocus) {
                onEvent(if (state.downloads.globalPause) AppEvent.ResumeAllDownloads else AppEvent.PauseAllDownloads)
            }
        }
        if (state.downloads.tasks.isEmpty()) Text("没有下载任务。")
        state.downloads.tasks.groupBy { it.key.groupId }.forEach { (groupId, tasks) ->
            val collapsed = groupId in state.collapsedGroups
            Button(onClick = { onEvent(AppEvent.ToggleDownloadGroup(groupId)) }, modifier = Modifier.fillMaxWidth()) {
                Text("${tasks.first().seriesTitle} ${if (collapsed) "展开" else "折叠"}")
            }
            if (!collapsed) {
                tasks.forEach { task ->
                    val speed = if (task.speedBps != null && task.status == app.libretv.download.TaskStatus.DOWNLOADING) {
                        "${formatBytes(task.speedBps)}/s"
                    } else {
                        "无速度"
                    }
                    val eta = formatEta(etaMillis(task))?.let { " 剩余 $it" }.orEmpty()
                    val size = task.bytesExpected?.let { formatBytes(it) } ?: "大小未确定"
                    Text("${task.episodeTitle} ${statusText(task.status)} $speed $size$eta")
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

@Composable
fun SettingsScreen(state: AppState, takeInitialFocus: Boolean, onEvent: (AppEvent) -> Unit) {
    Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("设置", style = MaterialTheme.typography.headlineSmall)
        Text("同时下载 ${state.prefs.downloadConcurrency}")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(1, 2, 3).forEach { value ->
                FilterChip(state.prefs.downloadConcurrency == value, { onEvent(AppEvent.SetConcurrency(value)) }, label = { Text("$value") })
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("仅 Wi-Fi 时下载")
            Switch(state.prefs.wifiOnly, { onEvent(AppEvent.SetWifiOnly(it)) })
        }
        Text("打开后，任务会进入等待网络。这里还没有读取系统网络类型。")
        FocusButton("导出配置", takeInitialFocus) { onEvent(AppEvent.ExportConfig) }
        Text("诊断", style = MaterialTheme.typography.titleMedium)
        Text("LibreTV Android ${state.formFactor.name} 0.1.0")
        Text("调试包使用独立应用 ID，和正式包的数据分开存放。")
        Text("已保存源 ${state.sources.size} 个。导出和诊断不包含地址里的口令。")
        if (state.phoneTab == PhoneTab.SETTINGS || state.formFactor == app.libretv.ui.FormFactor.TV) {
            Button(onClick = { onEvent(AppEvent.OpenSources) }) { Text("管理数据源") }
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
