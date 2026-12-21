package app.libretv.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.libretv.playback.AUTO_VIDEO_QUALITY
import app.libretv.source.ParsedEpisode
import app.libretv.source.ParsedLine
import app.libretv.ui.state.PlayerUi

internal enum class PlayerPanel(val title: String) {
    EPISODES("选集"),
    LINES("播放线路"),
    SETTINGS("播放设置"),
}

@Composable
@OptIn(ExperimentalLayoutApi::class)
internal fun PlayerDrawers(
    modifier: Modifier,
    panel: PlayerPanel?,
    player: PlayerUi,
    episodes: List<ParsedEpisode>,
    lines: List<Pair<ParsedLine, Boolean>>,
    lineMessage: String?,
    playbackSpeed: Float,
    onClose: () -> Unit,
    onEpisode: (String) -> Unit,
    onLine: (String) -> Unit,
    onQuality: (String) -> Unit,
    onAudio: (Int) -> Unit,
    onSpeed: (Float) -> Unit,
    onLocalMedia: () -> Unit,
    onSubtitle: () -> Unit,
) {
    BoxWithConstraints(modifier.clipToBounds()) {
        val drawerWidth = minOf(340.dp, maxWidth * 0.58f)
        if (panel != null) {
            Box(
                Modifier.width(maxWidth - drawerWidth).fillMaxHeight()
                    .background(Color.Black.copy(alpha = 0.24f))
                    .focusProperties { canFocus = false }
                    .clickable(onClickLabel = "收起抽屉", onClick = onClose),
            )
        }
        PlayerPanel.entries.forEach { drawer ->
            AnimatedVisibility(
                visible = panel == drawer,
                modifier = Modifier.align(Alignment.CenterEnd).width(drawerWidth).fillMaxHeight(),
                enter = slideInHorizontally { it },
                exit = slideOutHorizontally { it },
            ) {
                val closeFocus = remember { FocusRequester() }
                LaunchedEffect(Unit) { closeFocus.requestFocus() }
                Column(Modifier.fillMaxHeight().background(MaterialTheme.colorScheme.surface)) {
                    Row(
                        Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(drawer.title, style = MaterialTheme.typography.titleMedium)
                            if (drawer == PlayerPanel.EPISODES && episodes.isNotEmpty()) {
                                Text("共 ${episodes.size} 集", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                        IconButton(onClick = onClose, modifier = Modifier.focusRequester(closeFocus)) {
                            Icon(Icons.Filled.Close, "收起抽屉")
                        }
                    }
                    HorizontalDivider()
                    if (drawer == PlayerPanel.EPISODES) {
                        if (episodes.isEmpty()) {
                            Text("当前视频没有可选剧集", modifier = Modifier.padding(16.dp))
                        } else {
                            val currentIndex = episodes.indexOfFirst { it.key == player.episodeKey }
                            LazyVerticalGrid(
                                columns = GridCells.Fixed(2),
                                state = rememberLazyGridState(initialFirstVisibleItemIndex = currentIndex.coerceAtLeast(0)),
                                modifier = Modifier.weight(1f),
                                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                items(episodes) { episode ->
                                    FilterChip(
                                        selected = episode.key == player.episodeKey,
                                        onClick = { onEpisode(episode.key) },
                                        label = { Text(episode.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                                        modifier = Modifier.fillMaxWidth(),
                                    )
                                }
                            }
                        }
                    } else if (drawer == PlayerPanel.LINES) {
                        Column(
                            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            lineMessage?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                            lines.forEach { (line, playable) ->
                                FilterChip(
                                    selected = line.key == player.lineKey,
                                    enabled = playable && line.key != player.lineKey,
                                    onClick = { onLine(line.key) },
                                    label = {
                                        Text(
                                            if (playable || line.key == player.lineKey) line.name else "${line.name} · 无当前剧集",
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    },
                                    modifier = Modifier.fillMaxWidth(),
                                )
                            }
                        }
                    } else {
                        Column(
                            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text("播放速度", style = MaterialTheme.typography.titleMedium)
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf(0.75f, 1f, 1.25f, 1.5f, 2f).forEach { speed ->
                                    FilterChip(
                                        selected = playbackSpeed == speed,
                                        onClick = { onSpeed(speed) },
                                        label = { Text(if (speed == 1f) "正常" else "${speed.toString().removeSuffix(".0")}×") },
                                    )
                                }
                            }
                            HorizontalDivider()
                            Text("清晰度", style = MaterialTheme.typography.titleMedium)
                            if (player.qualities.isEmpty()) {
                                Text("当前视频没有可切换的清晰度", style = MaterialTheme.typography.bodySmall)
                            } else {
                                val activeQuality = player.qualityId?.takeIf { it in player.qualities } ?: AUTO_VIDEO_QUALITY
                                FilterChip(activeQuality == AUTO_VIDEO_QUALITY, { onQuality(AUTO_VIDEO_QUALITY) }, label = { Text("自动") })
                                player.qualities.forEach { quality ->
                                    FilterChip(activeQuality == quality, { onQuality(quality) }, label = { Text(quality) })
                                }
                            }
                            Text("音轨", style = MaterialTheme.typography.titleMedium)
                            if (player.audioTracks.isEmpty()) {
                                Text("当前视频没有可选音轨", style = MaterialTheme.typography.bodySmall)
                            }
                            player.audioTracks.forEachIndexed { index, name ->
                                FilterChip(player.selectedAudioTrack == index, { onAudio(index) }, label = { Text(name) })
                            }
                            HorizontalDivider()
                            TextButton(onClick = onSubtitle) { Text("加载字幕") }
                            TextButton(onClick = onLocalMedia) { Text("打开本地媒体") }
                        }
                    }
                }
            }
        }
    }
}
