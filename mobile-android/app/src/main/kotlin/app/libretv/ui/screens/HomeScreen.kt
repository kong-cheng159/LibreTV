package app.libretv.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.libretv.data.StoredSource
import app.libretv.data.continueItems
import app.libretv.source.CatalogFilter
import app.libretv.source.CatalogFilterOption
import app.libretv.source.SourceHit
import app.libretv.ui.FormFactor
import app.libretv.ui.state.AppEvent
import app.libretv.ui.state.AppState

@Composable
fun HomeScreen(state: AppState, takeInitialFocus: Boolean, onEvent: (AppEvent) -> Unit) {
    val sources = state.sources.filter { it.enabled }
    val selectedSource = sources.firstOrNull { it.sourceId == state.search.sourceFilterId }
    val focus = LocalFocusManager.current
    val scroll = rememberScrollState()
    var showSources by remember { mutableStateOf(false) }
    val submit = {
        focus.clearFocus()
        onEvent(AppEvent.SubmitSearch)
    }
    val query = state.search.query
    val feed = state.homeFeed
    val categoryScroll = remember(feed.sourceId) { androidx.compose.foundation.ScrollState(0) }
    var pageFilters by remember(feed.sourceId, feed.categoryId, feed.page, feed.filters) {
        mutableStateOf<Map<String, String>>(emptyMap())
    }
    val showingResults = state.formFactor == FormFactor.PHONE &&
        query.isNotBlank() && state.search.board.query == query.trim()
    LaunchedEffect(feed.sourceId, feed.categoryId, feed.page, feed.filters, showingResults) {
        if (!showingResults) scroll.scrollTo(0)
    }

    Column(
        Modifier.verticalScroll(scroll).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                value = query,
                onValueChange = { onEvent(AppEvent.SearchQueryChanged(it)) },
                placeholder = { Text("搜索影片") },
                modifier = Modifier.weight(1f),
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { submit() }),
                trailingIcon = {
                    if (query.isNotEmpty()) {
                        IconButton(onClick = { onEvent(AppEvent.SearchQueryChanged("")) }) {
                            Icon(Icons.Filled.Close, "清空搜索")
                        }
                    }
                },
            )
            IconButton(onClick = submit, enabled = query.isNotBlank()) {
                Icon(Icons.Filled.Search, "搜索")
            }
            TextButton(onClick = { showSources = true }) {
                Text(
                    selectedSource?.name ?: "全部源",
                    modifier = Modifier.widthIn(max = 110.dp),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Icon(Icons.Filled.ArrowDropDown, "选择数据源")
            }
        }

        if (showingResults) {
            SectionTitle("搜索结果")
            SearchPane(state, takeInitialFocus = false, onEvent = onEvent, showTitle = false, showControls = false)
        } else {
            if (feed.categories.isNotEmpty()) {
                Row(
                    Modifier.fillMaxWidth().horizontalScroll(categoryScroll),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    FilterChip(
                        selected = feed.categoryId == null,
                        onClick = { onEvent(AppEvent.SelectHomeCategory(null)) },
                        label = { Text("全部影片") },
                    )
                    feed.categories.forEach { category ->
                        FilterChip(
                            selected = feed.categoryId == category.id,
                            onClick = { onEvent(AppEvent.SelectHomeCategory(category.id)) },
                            label = { Text(category.name, maxLines = 1) },
                        )
                    }
                }
            }
            val localGroups = listOf(
                pageFilter("area", "地区", feed.items.map { it.area }),
                pageFilter("lang", "语言", feed.items.map { it.language }),
            ).filter { group -> group.options.isNotEmpty() && feed.filterGroups.none { it.key == group.key } }
            val yearFilter = pageFilter("year", "年份", feed.yearOptions)
            val remoteGroups = feed.filterGroups + listOfNotNull(
                yearFilter.takeIf { it.options.isNotEmpty() && feed.filterGroups.none { group -> group.key == "year" } },
            )
            if (remoteGroups.isNotEmpty() || localGroups.isNotEmpty()) {
                Row(
                    Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    remoteGroups.forEach { group ->
                        CatalogFilterMenu(group, feed.filters[group.key]) { value ->
                            onEvent(AppEvent.SelectHomeFilter(group.key, value))
                        }
                    }
                    if (localGroups.isNotEmpty()) Text("本页筛选", style = MaterialTheme.typography.bodySmall)
                    localGroups.forEach { group ->
                        CatalogFilterMenu(group, pageFilters[group.key]) { value ->
                            pageFilters = if (value == null) pageFilters - group.key else pageFilters + (group.key to value)
                        }
                    }
                }
            }
            if (feed.yearFilteredOnPage) Text("当前源未按年份返回结果，已筛选本页", style = MaterialTheme.typography.bodySmall)
            continueItems(state.history).firstOrNull { !it.completed && it.positionMs > 0 }?.let { item ->
                ContentCard(Modifier.fillMaxWidth().clickable(onClickLabel = "继续观看 ${item.title}") {
                    onEvent(AppEvent.ContinueWatching(item.sourceId, item.vodId, item.episodeKey))
                }) {
                    Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Filled.PlayArrow, null, tint = MaterialTheme.colorScheme.primary)
                        Column(Modifier.weight(1f).padding(start = 8.dp)) {
                            Text("继续观看", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
                            Text(item.title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium)
                        }
                        Text(item.episodeTitle, Modifier.widthIn(max = 120.dp), maxLines = 1, overflow = TextOverflow.Ellipsis,
                            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }

            val category = feed.categories.firstOrNull { it.id == feed.categoryId }
            val visibleFilms = feed.items.filter { film ->
                pageFilters.all { (key, value) -> fieldValue(film, key) == value }
            }
            SectionTitle(category?.name ?: "推荐影片", feed.sourceName)
            when {
                sources.isEmpty() -> FocusButton("添加或启用数据源", takeInitialFocus) { onEvent(AppEvent.OpenSources) }
                state.homeFeed.loading -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    CircularProgressIndicator(Modifier.width(18.dp).height(18.dp), strokeWidth = 2.dp)
                    Text("正在加载影片")
                }
                state.homeFeed.error != null -> {
                    Text("无法加载推荐影片", color = MaterialTheme.colorScheme.error)
                    TextButton(onClick = { showSources = true }) { Text("换个数据源") }
                }
                feed.items.isEmpty() -> Text(
                    if (category == null) "这个数据源暂无推荐影片" else "这个分类暂无影片",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                visibleFilms.isEmpty() -> Text("本页没有符合筛选条件的影片", color = MaterialTheme.colorScheme.onSurfaceVariant)
                else -> BoxWithConstraints {
                    val columns = (maxWidth / 130.dp).toInt().coerceIn(2, 6)
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        visibleFilms.chunked(columns).forEach { films ->
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                films.forEach { film ->
                                    Column(Modifier.weight(1f)) {
                                        PlayablePoster(film.title, film.cover, Modifier.fillMaxWidth().height(132.dp)) {
                                            onEvent(AppEvent.OpenHit(film.sourceId, film.vodId, film.title, playImmediately = true))
                                        }
                                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                            val quality = film.remarks.orEmpty().uppercase().let { remarks ->
                                                listOf("8K", "4K", "2160P", "1080P", "720P", "540P", "HD").firstOrNull { it in remarks }
                                            }
                                            Text(
                                                listOfNotNull(quality, film.year, film.typeName).filter { it.isNotBlank() }.joinToString(" · "),
                                                Modifier.weight(1f),
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                                style = MaterialTheme.typography.bodySmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            )
                                            IconButton(onClick = { onEvent(AppEvent.OpenHit(film.sourceId, film.vodId, film.title)) }) {
                                                Icon(Icons.Filled.Info, "${film.title}的详情")
                                            }
                                        }
                                    }
                                }
                                repeat(columns - films.size) { Spacer(Modifier.weight(1f)) }
                            }
                        }
                    }
                }
            }
            if ((feed.pageCount ?: 1) > 1 && !feed.loading) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = { onEvent(AppEvent.SelectHomePage(feed.page - 1)) }, enabled = feed.page > 1) {
                        Text("上一页")
                    }
                    Text("${feed.page} / ${feed.pageCount}", style = MaterialTheme.typography.bodySmall)
                    TextButton(onClick = { onEvent(AppEvent.SelectHomePage(feed.page + 1)) }, enabled = feed.page < (feed.pageCount ?: 1)) {
                        Text("下一页")
                    }
                }
            }
        }
    }

    if (showSources) {
        HomeSourcePicker(
            sources = sources,
            selectedId = selectedSource?.sourceId,
            onDismiss = { showSources = false },
            onSelect = {
                showSources = false
                onEvent(AppEvent.SearchSourceFilter(it))
            },
            onManage = {
                showSources = false
                onEvent(AppEvent.OpenSources)
            },
        )
    }
}

private fun fieldValue(film: SourceHit, key: String): String? = when (key) {
    "area" -> film.area
    "lang" -> film.language
    else -> null
}

private fun pageFilter(key: String, name: String, values: List<String?>): CatalogFilter =
    CatalogFilter(key, name, values.filterNotNull().filter { it.isNotBlank() }.distinct().sortedDescending()
        .map { CatalogFilterOption(it, it) })

@Composable
private fun CatalogFilterMenu(group: CatalogFilter, selected: String?, onSelect: (String?) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    androidx.compose.foundation.layout.Box {
        FilterChip(
            selected = selected != null,
            onClick = { expanded = true },
            label = { Text(group.options.firstOrNull { it.value == selected }?.name ?: group.name) },
            trailingIcon = { Icon(Icons.Filled.ArrowDropDown, null) },
        )
        DropdownMenu(expanded, onDismissRequest = { expanded = false }) {
            DropdownMenuItem(text = { Text("全部${group.name}") }, onClick = { expanded = false; onSelect(null) })
            group.options.forEach { option ->
                DropdownMenuItem(text = { Text(option.name) }, onClick = { expanded = false; onSelect(option.value) })
            }
        }
    }
}

@Composable
private fun HomeSourcePicker(
    sources: List<StoredSource>,
    selectedId: String?,
    onDismiss: () -> Unit,
    onSelect: (String?) -> Unit,
    onManage: () -> Unit,
) {
    var filter by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("选择数据源") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedTextField(filter, { filter = it }, placeholder = { Text("按名称筛选") }, singleLine = true)
                val matches = sources.filter { it.name.contains(filter.trim(), ignoreCase = true) }
                LazyColumn(Modifier.heightIn(max = 200.dp)) {
                    if (filter.isBlank()) item { SourceChoice("全部源", selectedId == null) { onSelect(null) } }
                    items(matches, key = { it.sourceId }) { source ->
                        SourceChoice(source.name, selectedId == source.sourceId) { onSelect(source.sourceId) }
                    }
                    if (matches.isEmpty()) item { Text("没有匹配的数据源", Modifier.padding(vertical = 8.dp)) }
                }
            }
        },
        confirmButton = { TextButton(onClick = onManage) { Text("管理数据源") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("关闭") } },
    )
}

@Composable
private fun SourceChoice(name: String, selected: Boolean, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(onClick = onClick),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        RadioButton(selected = selected, onClick = null)
        Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
