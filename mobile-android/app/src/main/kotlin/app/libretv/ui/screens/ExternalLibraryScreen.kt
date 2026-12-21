package app.libretv.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.FilterChip
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.libretv.data.ExternalLibraryConfig
import app.libretv.data.ExternalLibraryKind
import app.libretv.ui.state.AppEvent
import app.libretv.ui.state.AppState

@Composable
fun ExternalLibraryScreen(state: AppState, onEvent: (AppEvent) -> Unit) {
    var name by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf(ExternalLibraryKind.WEBDAV) }
    var query by remember { mutableStateOf("") }
    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("外部媒体库")
            OutlinedButton(onClick = { onEvent(AppEvent.CloseExternalLibraries) }) { Text("返回") }
        }
        Text("支持 WebDAV、Jellyfin 和 Emby。保存后可浏览、搜索并使用统一播放器播放。")
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            ExternalLibraryKind.entries.forEach { value ->
                FilterChip(selected = kind == value, onClick = { kind = value }, label = { Text(value.name) })
            }
        }
        OutlinedTextField(name, { name = it }, label = { Text("名称") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(url, { url = it }, label = { Text("服务器地址") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(username, { username = it }, label = { Text("用户名（可选）") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(token, { token = it }, label = { Text("Token / 密码（可选）") }, modifier = Modifier.fillMaxWidth())
        Button(enabled = name.isNotBlank() && url.startsWith("http"), onClick = {
            onEvent(AppEvent.SaveExternalLibrary(ExternalLibraryConfig(name.lowercase().replace("[^a-z0-9]+".toRegex(), "-"), name.trim(), kind, url.trim(), username.trim(), token)))
            name = ""; url = ""; username = ""; token = ""
        }) { Text("保存媒体库") }
        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(state.externalLibraries, key = { it.id }) { library ->
                Card(Modifier.fillMaxWidth()) {
                    Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                        Column(Modifier.weight(1f)) {
                            Text(library.name); Text("${library.kind.name} · ${library.baseUrl}")
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                OutlinedButton(onClick = { onEvent(AppEvent.BrowseExternalLibrary(library.id, query)) }) { Text("浏览") }
                                OutlinedButton(onClick = { onEvent(AppEvent.BrowseExternalLibrary(library.id, query)) }) { Text("搜索") }
                            }
                        }
                        OutlinedButton(onClick = { onEvent(AppEvent.RemoveExternalLibrary(library.id)) }) { Text("删除") }
                    }
                }
            }
            item {
                OutlinedTextField(query, { query = it }, label = { Text("媒体库搜索关键词（可选）") }, modifier = Modifier.fillMaxWidth())
            }
            items(state.externalLibraryItems, key = { it.id }) { item ->
                Card(Modifier.fillMaxWidth()) {
                    Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(item.title, modifier = Modifier.weight(1f))
                        Button(onClick = { onEvent(AppEvent.PlayExternalItem(item)) }) { Text("播放") }
                    }
                }
            }
        }
    }
}
