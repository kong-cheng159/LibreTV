package app.libretv.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.libretv.source.hostOf
import app.libretv.ui.state.AppEvent
import app.libretv.ui.state.AppState

@Composable
internal fun SubscriptionControls(state: AppState, onEvent: (AppEvent) -> Unit) {
    val subscription = state.subscription
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TextField(
                value = subscription.input,
                onValueChange = { onEvent(AppEvent.SubscriptionInputChanged(it)) },
                label = { Text("订阅地址") },
                modifier = Modifier.weight(1f),
                singleLine = true,
            )
            OutlinedButton(
                enabled = !subscription.loading && subscription.input.isNotBlank(),
                onClick = { onEvent(AppEvent.FetchSubscription()) },
            ) {
                Text(if (subscription.loading) "正在获取…" else "获取并预览")
            }
        }
        subscription.status?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        subscription.urls.sorted().forEachIndexed { index, url ->
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "#${index + 1} ${hostOf(url) ?: "已保存订阅"}",
                    modifier = Modifier.weight(1f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                TextButton(enabled = !subscription.loading, onClick = { onEvent(AppEvent.FetchSubscription(url)) }) {
                    Text("刷新并预览")
                }
                TextButton(
                    enabled = !subscription.loading && subscription.pendingUrl == null,
                    onClick = { onEvent(AppEvent.RemoveSubscription(url)) },
                ) {
                    Text("移除订阅")
                }
            }
        }
    }
}
