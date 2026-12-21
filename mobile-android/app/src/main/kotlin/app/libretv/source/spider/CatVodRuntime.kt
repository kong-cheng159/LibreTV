package app.libretv.source.spider

import android.content.Context
import com.github.catvod.crawler.Spider
import com.github.catvod.crawler.SpiderApi
import dalvik.system.DexClassLoader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Modifier
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import java.util.zip.ZipFile

data class CatVodConfig(
    val className: String,
    val jarUrl: String,
    /** User-approved SHA-256 from a trusted source, not automatically copied from subscriptions. */
    val sha256: String,
    val ext: String = "",
    val siteKey: String = "",
)

sealed interface CatVodAction {
    data object Home : CatVodAction
    data object Featured : CatVodAction
    data class Category(val id: String, val page: Int, val filters: Map<String, String>) : CatVodAction
    data class Search(val query: String, val page: Int = 1) : CatVodAction
    data class Detail(val id: String) : CatVodAction
    data class Play(val flag: String, val id: String, val flags: List<String> = emptyList()) : CatVodAction
}

/**
 * Runs standard CatVod Android DEX/JAR plugins on this device. Approved plugins run with
 * the app's permissions. Approval must therefore establish trust in the publisher as well
 * as pinning the specific binary; the checksum is an integrity check, not a sandbox.
 */
class CatVodRuntime(context: Context) {
    private val appContext = context.applicationContext
    private val client = OkHttpClient.Builder()
        .callTimeout(25, TimeUnit.SECONDS)
        .followSslRedirects(false)
        .build()
    private val setup = Mutex()
    private val loaders = LinkedHashMap<String, ClassLoader>(8, 0.75f, true)
    private val instances = LinkedHashMap<CatVodConfig, Instance>(16, 0.75f, true)

    private class Instance(val spider: Spider) {
        val lock = Mutex()
    }

    suspend fun call(config: CatVodConfig, action: CatVodAction): String {
        val digest = config.sha256.trim().lowercase()
        require(digest.matches(SHA256)) { "此 Spider 需要先填写可信的 SHA-256 并授权" }
        val shortName = config.className.trim().removePrefix("csp_").removePrefix(PACKAGE)
        require(shortName.matches(CLASS_NAME)) { "Spider 类名无效" }
        val jar = config.jarUrl.toHttpUrlOrNull()
        require(jar != null && jar.isHttps && jar.username.isEmpty() && jar.password.isEmpty()) {
            "Spider JAR 必须使用无账号信息的 HTTPS 地址"
        }

        val normalized = config.copy(className = shortName, jarUrl = jar.toString(), sha256 = digest)
        val instance = setup.withLock {
            instances[normalized] ?: runInterruptible(Dispatchers.IO) {
                load(normalized)
            }.also {
                instances[normalized] = it
                if (instances.size > 16) instances.remove(instances.keys.first())
            }
        }
        return instance.lock.withLock {
            runInterruptible(Dispatchers.IO) {
                try {
                    val spider = instance.spider
                    val result = when (action) {
                        CatVodAction.Home -> spider.homeContent(true)
                        CatVodAction.Featured -> spider.homeVideoContent()
                        is CatVodAction.Category -> spider.categoryContent(
                            action.id, action.page.coerceAtLeast(1).toString(), true, HashMap(action.filters),
                        )
                        is CatVodAction.Search -> spider.searchContent(action.query, false, action.page.coerceAtLeast(1).toString())
                        is CatVodAction.Detail -> spider.detailContent(listOf(action.id))
                        is CatVodAction.Play -> spider.playerContent(action.flag, action.id, action.flags)
                    }
                    require(result != null && result.length <= MAX_RESULT_LENGTH) { "Spider 返回结果无效或过大" }
                    if (result.isBlank()) "{}" else result
                } catch (_: LinkageError) {
                    throw IllegalStateException("Spider 需要 LibreTV 尚未接入的宿主功能")
                } catch (_: UnsupportedOperationException) {
                    throw IllegalStateException("Spider 需要 LibreTV 尚未接入的宿主功能")
                }
            }
        }
    }

    private fun load(config: CatVodConfig): Instance {
        val loader = loaders[config.sha256] ?: run {
            val file = verifiedJar(config)
            DexClassLoader(file.absolutePath, appContext.codeCacheDir.absolutePath, null, Spider::class.java.classLoader)
                .also { loaded ->
                    initializeJar(loaded)
                    loaders[config.sha256] = loaded
                    if (loaders.size > 8) loaders.remove(loaders.keys.first())
                }
        }
        return try {
            val type = Class.forName(PACKAGE + config.className, false, loader).asSubclass(Spider::class.java)
            val spider = type.getConstructor().newInstance()
            spider.siteKey = config.siteKey.ifBlank { config.className }
            spider.initApi(SpiderApi())
            spider.init(appContext, config.ext)
            Instance(spider)
        } catch (_: ReflectiveOperationException) {
            throw IllegalStateException("JAR 缺少匹配的 Spider 类或初始化失败")
        } catch (_: LinkageError) {
            throw IllegalStateException("Spider 所需的宿主接口与 LibreTV 不兼容")
        }
    }

    private fun initializeJar(loader: ClassLoader) {
        val method = try {
            Class.forName("${PACKAGE}Init", false, loader).getMethod("init", Context::class.java)
        } catch (_: ClassNotFoundException) {
            return
        } catch (_: NoSuchMethodException) {
            return
        }
        if (!Modifier.isStatic(method.modifiers)) return
        try {
            method.invoke(null, appContext)
        } catch (_: InvocationTargetException) {
            throw IllegalStateException("Spider JAR 初始化失败")
        } catch (_: LinkageError) {
            throw IllegalStateException("Spider JAR 所需的宿主接口不兼容")
        }
    }

    private fun verifiedJar(config: CatVodConfig): File {
        val directory = File(appContext.codeCacheDir, "catvod")
        check(directory.isDirectory || directory.mkdirs()) { "无法创建 Spider 缓存目录" }
        val target = File(directory, "${config.sha256}.jar")
        if (target.isFile && !target.canWrite() && target.length() in 1L..MAX_JAR_BYTES
            && target.inputStream().use { it.sha256() } == config.sha256
        ) return target

        val temporary = File.createTempFile("download-", ".jar", directory)
        try {
            val request = Request.Builder().url(config.jarUrl).build()
            client.newCall(request).execute().use { response ->
                check(response.isSuccessful && response.request.url.isHttps) { "Spider JAR 下载失败" }
                val body = requireNotNull(response.body) { "Spider JAR 下载内容为空" }
                check(body.contentLength() <= MAX_JAR_BYTES) { "Spider JAR 超过大小上限" }
                FileOutputStream(temporary).use { output ->
                    check(temporary.setReadOnly()) { "无法设置 Spider JAR 为只读" }
                    body.byteStream().use { input ->
                        val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                        var total = 0L
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            total += count
                            check(total <= MAX_JAR_BYTES) { "Spider JAR 超过大小上限" }
                            output.write(buffer, 0, count)
                        }
                    }
                }
            }
            check(temporary.inputStream().use { it.sha256() } == config.sha256) { "Spider JAR 与已授权的 SHA-256 不一致" }
            ZipFile(temporary).use { jar ->
                check(jar.getEntry("classes.dex") != null) { "该 JAR 不是包含 classes.dex 的安卓插件" }
            }
            check(temporary.renameTo(target)) { "无法保存 Spider JAR" }
            return target
        } finally {
            temporary.delete()
        }
    }

    private fun java.io.InputStream.sha256(): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
        while (true) {
            val count = read(buffer)
            if (count < 0) break
            digest.update(buffer, 0, count)
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private companion object {
        const val PACKAGE = "com.github.catvod.spider."
        const val MAX_JAR_BYTES = 32L * 1024 * 1024
        const val MAX_RESULT_LENGTH = 2 * 1024 * 1024
        val SHA256 = Regex("[a-f0-9]{64}")
        val CLASS_NAME = Regex("[A-Za-z_$][A-Za-z0-9_$]{0,127}")
    }
}
