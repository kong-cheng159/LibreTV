package app.libretv.source

enum class FailureKind {
    UNREACHABLE,
    TIMEOUT,
    HTTP_REJECTED,
    UNSUPPORTED_FORMAT,
    MISSING_MEDIA,
    LINK_EXPIRED,
    DECODE_FAILED,
}

data class ClassifiedFailure(
    val kind: FailureKind,
    val stage: String,
    val sourceName: String,
    val detail: String,
)

fun failureText(kind: FailureKind): String = when (kind) {
    FailureKind.UNREACHABLE -> "源站不可达"
    FailureKind.TIMEOUT -> "源站超时"
    FailureKind.HTTP_REJECTED -> "源站拒绝访问"
    FailureKind.UNSUPPORTED_FORMAT -> "响应格式暂不支持"
    FailureKind.MISSING_MEDIA -> "没有可用的播放地址"
    FailureKind.LINK_EXPIRED -> "播放地址已失效"
    FailureKind.DECODE_FAILED -> "设备无法解码"
}

/** 诊断只保留源名称、阶段和错误类别，不带地址。 */
fun diagnosticLine(failure: ClassifiedFailure): String =
    "${failure.sourceName} / ${failure.stage} / ${failure.kind.name}"

fun classifyHttp(code: Int): FailureKind = when (code) {
    in 400..499 -> FailureKind.HTTP_REJECTED
    else -> FailureKind.UNREACHABLE
}

data class FetchResult(
    val code: Int,
    val body: String,
    val finalUrl: String,
    val failure: FailureKind?,
)
