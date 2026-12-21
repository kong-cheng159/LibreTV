package app.libretv.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.libretv.ui.state.AppEvent
import app.libretv.ui.state.AppState

@Composable
fun LiveScreen(state: AppState, onEvent: (AppEvent) -> Unit) {
    val playlist = state.live.playlist
    val channels = playlist.channels.filter { state.live.selectedGroup == null || it.group == state.live.selectedGroup }
    Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("直播频道")
        OutlinedTextField(
            value = state.live.input,
            onValueChange = { onEvent(AppEvent.LiveTextChanged(it)) },
            modifier = Modifier.fillMaxWidth(),
            minLines = 4,
            label = { Text("粘贴 M3U 播放列表") },
        )
        Button(onClick = { onEvent(AppEvent.ImportLivePlaylist) }) { Text("导入频道") }
        if (playlist.groups.isNotEmpty()) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(selected = state.live.selectedGroup == null, onClick = { onEvent(AppEvent.SelectLiveGroup(null)) }, label = { Text("全部") })
                playlist.groups.forEach { group ->
                    FilterChip(selected = state.live.selectedGroup == group, onClick = { onEvent(AppEvent.SelectLiveGroup(group)) }, label = { Text(group) })
                }
            }
        }
        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(channels, key = { it.id }) { channel ->
                Button(onClick = { onEvent(AppEvent.PlayLiveChannel(channel.id)) }, modifier = Modifier.fillMaxWidth()) {
                    Text(channel.name + (channel.group?.let { " · $it" } ?: ""))
                }
            }
        }
    }
}
