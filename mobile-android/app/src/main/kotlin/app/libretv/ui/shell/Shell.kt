package app.libretv.ui.shell

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.libretv.ui.screens.DetailScreen
import app.libretv.ui.screens.DownloadScreen
import app.libretv.ui.screens.HomeScreen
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
    val showBars = state.overlay == Overlay.NONE
    Scaffold(
        bottomBar = {
            if (showBars) {
                Row(Modifier.padding(horizontal = 8.dp)) {
                    Tab(PhoneTab.HOME, "首页", state, onEvent)
                    Tab(PhoneTab.DOWNLOADS, "下载", state, onEvent)
                    Tab(PhoneTab.SETTINGS, "设置", state, onEvent)
                }
            }
        },
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            Notices(state, onEvent) {
                when {
                    state.overlay == Overlay.PLAYER -> PlayerScreen(state, true, onEvent)
                    state.overlay == Overlay.DETAIL -> DetailScreen(state, true, onEvent)
                    state.managingSources -> SourceScreen(state, true, onEvent)
                    state.phoneTab == PhoneTab.DOWNLOADS -> DownloadScreen(state, true, onEvent)
                    state.phoneTab == PhoneTab.SETTINGS -> SettingsScreen(state, true, onEvent)
                    else -> HomeScreen(state, true, onEvent)
                }
            }
        }
    }
}

@Composable
private fun Tab(tab: PhoneTab, label: String, state: AppState, onEvent: (AppEvent) -> Unit) {
    val selected = state.phoneTab == tab && !state.managingSources && state.overlay == Overlay.NONE
    TextButton(onClick = { onEvent(AppEvent.SelectPhoneTab(tab)) }) {
        Text(if (selected) "● $label" else label)
    }
}

@Composable
fun TvApp(state: AppState, onEvent: (AppEvent) -> Unit) {
    Row(Modifier.fillMaxSize()) {
        Column(Modifier.width(160.dp).verticalScroll(rememberScrollState()).padding(8.dp)) {
            TvItem("首页", state.tvSection == TvSection.HOME, onEvent) { onEvent(AppEvent.SelectTvSection(TvSection.HOME)) }
            TvItem("搜索", state.tvSection == TvSection.SEARCH, onEvent) { onEvent(AppEvent.SelectTvSection(TvSection.SEARCH)) }
            TvItem("数据源", state.tvSection == TvSection.SOURCES, onEvent) { onEvent(AppEvent.SelectTvSection(TvSection.SOURCES)) }
            TvItem("下载", state.tvSection == TvSection.DOWNLOADS, onEvent) { onEvent(AppEvent.SelectTvSection(TvSection.DOWNLOADS)) }
            TvItem("设置", state.tvSection == TvSection.SETTINGS, onEvent) { onEvent(AppEvent.SelectTvSection(TvSection.SETTINGS)) }
        }
        Box(Modifier.weight(1f)) {
            Notices(state, onEvent) {
                val pageFocus = state.overlay == Overlay.NONE
                when {
                    state.overlay == Overlay.PLAYER -> PlayerScreen(state, true, onEvent)
                    state.overlay == Overlay.DETAIL -> DetailScreen(state, true, onEvent)
                    state.tvSection == TvSection.SEARCH -> Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp)) {
                        SearchPane(state, pageFocus, onEvent)
                    }
                    state.tvSection == TvSection.SOURCES -> SourceScreen(state, pageFocus, onEvent)
                    state.tvSection == TvSection.DOWNLOADS -> DownloadScreen(state, pageFocus, onEvent)
                    state.tvSection == TvSection.SETTINGS -> SettingsScreen(state, pageFocus, onEvent)
                    else -> HomeScreen(state, pageFocus, onEvent)
                }
            }
        }
    }
}

@Composable
private fun TvItem(label: String, selected: Boolean, onEvent: (AppEvent) -> Unit, onClick: () -> Unit) {
    TextButton(onClick = onClick, modifier = Modifier.padding(vertical = 4.dp)) {
        Text(if (selected) "● $label" else label)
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
