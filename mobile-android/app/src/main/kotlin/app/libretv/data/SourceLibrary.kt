package app.libretv.data

import app.libretv.source.DuplicateChoice
import app.libretv.source.ImportPreview
import app.libretv.source.VodDraft
import app.libretv.source.redactUrl

data class CommitResult(
    val sources: List<StoredSource>,
    val wrote: Boolean,
    val message: String,
)

fun commitSources(
    existing: List<StoredSource>,
    preview: ImportPreview,
    choices: Map<String, DuplicateChoice>,
    allowCleartext: Set<String>,
): CommitResult {
    if (preview.fatal != null) return CommitResult(existing, false, preview.fatal)
    val byUrl = existing.associateBy { it.apiUrl }
    val updates = preview.duplicates.mapNotNull { draft ->
        if ((choices[draft.apiUrl] ?: DuplicateChoice.SKIP) != DuplicateChoice.UPDATE) return@mapNotNull null
        val current = byUrl[draft.apiUrl] ?: return@mapNotNull null
        if (draft.cleartext && !current.allowCleartext && draft.apiUrl !in allowCleartext) return@mapNotNull null
        current.copy(
            name = draft.name,
            detailUrl = draft.detailUrl,
            isAdult = draft.isAdult,
            allowCleartext = current.allowCleartext || (draft.cleartext && draft.apiUrl in allowCleartext),
        )
    }
    val inserts = (preview.accepted + preview.cleartextPending.filter { it.apiUrl in allowCleartext })
        .filter { it.apiUrl !in byUrl }
    if (updates.isEmpty() && inserts.isEmpty()) {
        val hint = when {
            preview.emptyConfig && preview.liveSkipped == 0 -> "这份配置里没有点播源"
            preview.liveSkipped > 0 && preview.accepted.isEmpty() && preview.duplicates.isEmpty() ->
                "直播源已跳过 ${preview.liveSkipped} 条，当前版本不导入"
            else -> "没有需要写入的新条目"
        }
        return CommitResult(existing, false, hint)
    }
    val ids = allocateIds(existing, inserts.size)
    val created = inserts.mapIndexed { index, draft -> draft.toStored(ids[index]) }
    val merged = existing.map { current -> updates.find { it.sourceId == current.sourceId } ?: current } + created
    val held = preview.cleartextPending.count { it.apiUrl !in allowCleartext }
    val extra = if (held > 0) "，未允许 HTTP 的 $held 条未写入" else ""
    val live = if (preview.liveSkipped > 0) "，直播源跳过 ${preview.liveSkipped} 条" else ""
    return CommitResult(merged, true, "已写入 ${created.size} 条，更新 ${updates.size} 条$extra$live")
}

fun exportSourceList(sources: List<StoredSource>): String = buildString {
    append("{\n  \"name\": \"LibreTV\",\n  \"sources\": [\n")
    sources.forEachIndexed { index, source ->
        append("    {\"name\": ${jsonString(source.name)}, \"url\": ${jsonString(redactUrl(source.apiUrl))}")
        if (source.detailUrl != null) append(", \"detail\": ${jsonString(redactUrl(source.detailUrl))}")
        append(", \"isAdult\": ${source.isAdult}}")
        if (index != sources.lastIndex) append(",")
        append('\n')
    }
    append("  ]\n}")
}

private fun VodDraft.toStored(id: String) = StoredSource(
    sourceId = id,
    name = name,
    apiUrl = apiUrl,
    detailUrl = detailUrl,
    isAdult = isAdult,
    allowCleartext = cleartext,
    enabled = true,
)

private fun allocateIds(existing: List<StoredSource>, count: Int): List<String> {
    var next = existing.mapNotNull { it.sourceId.removePrefix("src-").toIntOrNull() }.maxOrNull() ?: 0
    return List(count) { "src-${++next}" }
}

private fun jsonString(value: String): String = buildString {
    append('"')
    value.forEach { char ->
        when (char) {
            '\\' -> append("\\\\")
            '"' -> append("\\\"")
            '\n' -> append("\\n")
            '\r' -> append("\\r")
            '\t' -> append("\\t")
            else -> if (char.code < 0x20) append("\\u%04x".format(char.code)) else append(char)
        }
    }
    append('"')
}
