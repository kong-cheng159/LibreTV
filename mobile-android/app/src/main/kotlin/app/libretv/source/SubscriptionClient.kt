package app.libretv.source

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

internal fun subscriptionUrl(value: String): HttpUrl? = value.trim().toHttpUrlOrNull()
    ?.takeIf { it.username.isEmpty() && it.password.isEmpty() }
    ?.newBuilder()?.fragment(null)?.build()

internal class SubscriptionFetchException(message: String) : Exception(message)
internal data class FetchedSubscription(val text: String, val finalUrl: String)

internal class SubscriptionClient {
    private val client = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .callTimeout(SourcePolicy.SOURCE_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        .build()

    fun fetch(address: String): FetchedSubscription {
        var url = subscriptionUrl(address) ?: throw SubscriptionFetchException("请输入有效的 HTTP 或 HTTPS 订阅地址")
        repeat(5) {
            val request = Request.Builder().url(url).header("Accept", "application/json, text/plain, */*").build()
            client.newCall(request).execute().use { response ->
                if (response.code in setOf(301, 302, 303, 307, 308)) {
                    val next = response.header("Location")?.let(url::resolve)
                        ?.takeIf { it.username.isEmpty() && it.password.isEmpty() }
                        ?: throw SubscriptionFetchException("订阅重定向地址无效")
                    if (url.isHttps && !next.isHttps) throw SubscriptionFetchException("订阅尝试从 HTTPS 跳转到 HTTP")
                    url = next
                    return@use
                }
                if (!response.isSuccessful) throw SubscriptionFetchException("订阅服务器返回 HTTP ${response.code}")
                val body = response.body ?: throw SubscriptionFetchException("订阅返回空内容")
                if (body.contentLength() > SourcePolicy.MAX_IMPORT_BYTES) throw SubscriptionFetchException("订阅超过 2 MB")
                val input = body.source()
                val bytes = okio.Buffer()
                val limit = SourcePolicy.MAX_IMPORT_BYTES.toLong()
                while (bytes.size <= limit) {
                    val read = input.read(bytes, minOf(8192L, limit + 1 - bytes.size))
                    if (read < 0) {
                        val text = bytes.readUtf8()
                        if (text.trimStart('\uFEFF', ' ', '\r', '\n', '\t').startsWith("<")) {
                            throw SubscriptionFetchException("该地址返回了网页，请填写直接返回 JSON 的订阅链接")
                        }
                        return FetchedSubscription(text, url.toString())
                    }
                }
                throw SubscriptionFetchException("订阅超过 2 MB")
            }
        }
        throw SubscriptionFetchException("订阅重定向次数过多")
    }
}
