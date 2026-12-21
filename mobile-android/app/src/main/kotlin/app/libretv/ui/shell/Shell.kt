package app.libretv.ui.shell

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.Surface
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Icon
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Storage
import androidx.compose.material.icons.filled.Tv
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.libretv.ui.screens.DetailScreen
import app.libretv.ui.screens.DownloadScreen
import app.libretv.ui.screens.ExternalLibraryScreen
import app.libretv.ui.screens.HomeScreen
import app.libretv.ui.screens.LibraryKind
import app.libretv.ui.screens.LibraryScreen
import app.libretv.ui.screens.LiveScreen
import app.libretv.ui.screens.PlayerScreen
import app.libretv.ui.screens.SearchPane
import app.libretv.ui.screens.SettingsScreen
import app.libretv.ui.screens.SourceScreen
import app.libretv.ui.state.AppEvent
import app.libretv.ui.state.AppState
import app.libretv.ui.state.Overlay
import app.libretv.ui.state.PhoneTab
import app.libretv.ui.state.TvSection

@Composable
fun PhoneApp(state: AppState, onEvent: (AppEvent) -> Unit) {
    if (state.overlay == Overlay.PLAYER) {
        PlayerScreen(state, true, onEvent)
        return
    }
    val showBars = state.overlay == Overlay.NONE
    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            if (showBars) {
                Surface(tonalElevation = 3.dp) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 2.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        Text("LibreTV", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(end = 12.dp))
                        Tab(PhoneTab.HOME, "首页", Icons.Filled.Home, state, onEvent)
                        Tab(PhoneTab.FAVORITES, "收藏", Icons.Filled.Favorite, state, onEvent)
                        Tab(PhoneTab.HISTORY, "历史", Icons.Filled.History, state, onEvent)
                        Tab(PhoneTab.DOWNLOADS, "下载", Icons.Filled.Download, state, onEvent)
                        Tab(PhoneTab.LIVE, "直播", Icons.Filled.Tv, state, onEvent)
                        Tab(PhoneTab.SETTINGS, "设置", Icons.Filled.Settings, state, onEvent)
                    }
                }
            }
        },
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            Notices(state, onEvent) {
                when {
                    state.overlay == Overlay.DETAIL -> DetailScreen(state, true, onEvent)
                    state.managingLibraries -> ExternalLibraryScreen(state, onEvent)
                    state.managingSources -> SourceScreen(state, true, onEvent)
                    state.phoneTab == PhoneTab.FAVORITES -> LibraryScreen(state, LibraryKind.FAVORITES, onEvent)
                    state.phoneTab == PhoneTab.HISTORY -> LibraryScreen(state, LibraryKind.HISTORY, onEvent)
                    state.phoneTab == PhoneTab.DOWNLOADS -> DownloadScreen(state, true, onEvent)
                    state.phoneTab == PhoneTab.LIVE -> LiveScreen(state, onEvent)
                    state.phoneTab == PhoneTab.SETTINGS -> SettingsScreen(state, true, onEvent)
                    else -> HomeScreen(state, true, onEvent)
                }
            }
        }
    }
}

@Composable
private fun Tab(tab: PhoneTab, label: String, icon: androidx.compose.ui.graphics.vector.ImageVector, state: AppState, onEvent: (AppEvent) -> Unit) {
    val selected = state.phoneTab == tab && !state.managingSources && state.overlay == Overlay.NONE
    TextButton(
        onClick = { onEvent(AppEvent.SelectPhoneTab(tab)) },
        contentPadding = PaddingValues(horizontal = 9.dp, vertical = 0.dp),
        modifier = Modifier.height(42.dp).background(
            if (selected) MaterialTheme.colorScheme.primary.copy(alpha = 0.14f) else androidx.compose.ui.graphics.Color.Transparent,
            RoundedCornerShape(12.dp),
        ),
    ) {
        Icon(icon, contentDescription = label, modifier = Modifier.padding(end = 5.dp))
        Text(label, color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
fun TvApp(state: AppState, onEvent: (AppEvent) -> Unit) {
    if (state.overlay == Overlay.PLAYER) {
        PlayerScreen(state, true, onEvent)
        return
    }
    Row(Modifier.fillMaxSize().padding(12.dp)) {
        Surface(tonalElevation = 5.dp, shape = androidx.compose.foundation.shape.RoundedCornerShape(18.dp)) {
        Column(Modifier.width(208.dp).verticalScroll(rememberScrollState()).padding(14.dp)) {
            Text("LibreTV", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(bottom = 18.dp))
            TvItem("首页", Icons.Filled.Home, state.tvSection == TvSection.HOME) { onEvent(AppEvent.SelectTvSection(TvSection.HOME)) }
            TvItem("搜索", Icons.Filled.Search, state.tvSection == TvSection.SEARCH) { onEvent(AppEvent.SelectTvSection(TvSection.SEARCH)) }
            TvItem("数据源", Icons.Filled.Storage, state.tvSection == TvSection.SOURCES) { onEvent(AppEvent.SelectTvSection(TvSection.SOURCES)) }
            TvItem("下载", Icons.Filled.Download, state.tvSection == TvSection.DOWNLOADS) { onEvent(AppEvent.SelectTvSection(TvSection.DOWNLOADS)) }
            TvItem("直播", Icons.Filled.Tv, state.tvSection == TvSection.LIVE) { onEvent(AppEvent.SelectTvSection(TvSection.LIVE)) }
            TvItem("设置", Icons.Filled.Settings, state.tvSection == TvSection.SETTINGS) { onEvent(AppEvent.SelectTvSection(TvSection.SETTINGS)) }
        }
        }
        Box(Modifier.weight(1f).padding(start = 16.dp)) {
            Notices(state, onEvent) {
                val pageFocus = state.overlay == Overlay.NONE
                when {
                    state.overlay == Overlay.DETAIL -> DetailScreen(state, true, onEvent)
                    state.managingLibraries -> ExternalLibraryScreen(state, onEvent)
                    state.tvSection == TvSection.SEARCH -> Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp)) {
                        SearchPane(state, pageFocus, onEvent)
                    }
                    state.tvSection == TvSection.SOURCES -> SourceScreen(state, pageFocus, onEvent)
                    state.tvSection == TvSection.DOWNLOADS -> DownloadScreen(state, pageFocus, onEvent)
                    state.tvSection == TvSection.LIVE -> LiveScreen(state, onEvent)
                    state.tvSection == TvSection.SETTINGS -> SettingsScreen(state, pageFocus, onEvent)
                    else -> HomeScreen(state, pageFocus, onEvent)
                }
            }
        }
    }
}

@Composable
private fun TvItem(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector, selected: Boolean, onClick: () -> Unit) {
    TextButton(onClick = onClick, modifier = Modifier.padding(vertical = 4.dp)) {
        Icon(icon, contentDescription = label, modifier = Modifier.padding(end = 8.dp))
        Text(label, color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface)
    }
}

@Composable
private fun Notices(state: AppState, onEvent: (AppEvent) -> Unit, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        state.message?.let { message ->
            Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                Text(message, modifier = Modifier.weight(1f))
                TextButton(onClick = { onEvent(AppEvent.DismissMessage) }) { Text("关闭") }
            }
        }
        state.deletePrompt?.let { prompt ->
            Column(Modifier.padding(16.dp)) {
                Text("删除「${prompt.sourceName}」？")
                Text("仍会保留 ${prompt.favoriteCount} 条收藏和 ${prompt.historyCount} 条历史。离线文件不在这里删除。")
                Row {
                    TextButton(onClick = { onEvent(AppEvent.ConfirmDeleteSource) }) { Text("删除") }
                    TextButton(onClick = { onEvent(AppEvent.CancelDeleteSource) }) { Text("取消") }
                }
            }
        }
        if (state.exportText != null) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp)) {
                Text("导出结果已去掉地址中的口令参数。")
                Text(state.exportText)
                TextButton(onClick = { onEvent(AppEvent.DismissExport) }) { Text("关闭") }
            }
        } else {
            content()
        }
    }
}
