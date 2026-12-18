# LibreTV 安卓客户端

手机和 Android TV 共用的独立应用。安装后由设备直接访问用户导入的点播源，搜索、详情和播放请求发往源站及其媒体地址。本目录的调试包尚未在真机上安装。

## 构建

需要 JDK 17。这台机器的 `JAVA_HOME` 若指向更高版本，Gradle 会用错 JDK。构建前把 `JAVA_HOME` 指到 JDK 17，并设置 `ANDROID_HOME`。SDK 路径写在本机的 `local.properties`（已忽略，不提交），例如 `sdk.dir=C:\\Users\\Administrator\\AppData\\Local\\Android\\Sdk`。

```powershell
$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-17.0.14.7-hotspot"
$env:Path = "$env:JAVA_HOME\bin;" + $env:Path
$env:ANDROID_HOME = "C:\Users\Administrator\AppData\Local\Android\Sdk"
.\gradlew.bat --no-daemon --max-workers=2 :app:assembleDebug
```

调试包路径：`app/build/outputs/apk/debug/app-debug.apk`。

手机和 TV 启动后可用预置的 360 资源站搜索，也可自行添加 Apple CMS 源。选择有媒体地址的剧集后，Media3 会加载视频。

仓库路径含中文时，AGP 默认拒绝构建。`gradle.properties` 里已设置 `android.overridePathCheck=true`。该选项仍会打印实验性警告。

同一路径下，Gradle 的单元测试进程会报 `ClassNotFoundException: app.libretv.LogicTest`，测试类文件本身已生成。把工程目录映射到纯英文盘符后再执行测试即可：

```powershell
subst L: "D:\你的路径\LibreTV\mobile-android"
Set-Location L:\
.\gradlew.bat --no-daemon --max-workers=2 :app:testDebugUnitTest
subst L: /d
```

`assembleDebug` 可以在原路径完成。测试任务需要这次映射。

## 本次绿色构建记录

| 项 | 值 |
| --- | --- |
| 基线提交 | `7bd8a183ee29577e3b511102ac480f98c97d281a`（安卓工程当时尚未提交，包由工作区源码打出） |
| 命令 | 在 `subst L:` 映射的目录中执行 `.\gradlew.bat --no-daemon --max-workers=2 :app:testDebugUnitTest`，随后执行 `.\gradlew.bat --no-daemon --max-workers=2 :app:assembleDebug` |
| JDK | Eclipse Temurin 17.0.14.7 |
| 包名 | `app.libretv.debug` |
| 版本 | `versionName` 0.1.0，`versionCode` 1 |
| 显示名 | LibreTV 调试 |
| 入口 | `app.libretv.MainActivity`（桌面），`app.libretv.TvActivity`（Leanback） |
| 签名 | Android Debug。证书 SHA-256：`ee27bacd5fa88523b4348767a56906d8d01d1280f71b336c874489d0e0a64215` |
| 大小 | 16,212,917 字节 |
| SHA-256 | `e43f2fc624df7d671890d006646abddc15b6fcce745f710287bd2273e80892e4` |
| 单测 | `LogicTest` 17 项，0 失败，0 错误（2026-12-18，映射盘符下的 Gradle 任务） |

正式包 applicationId 为 `app.libretv`，显示名为 LibreTV，与调试包分开存储。发布签名尚未配置。

## 锁定的版本

这组版本已在上述命令下完成编译、单测和打包。

| 组件 | 版本 |
| --- | --- |
| Gradle | 8.11.1 |
| Android Gradle Plugin | 8.9.1 |
| Kotlin / KSP | 2.2.10 / 2.2.10-2.0.2 |
| compileSdk / targetSdk / build-tools | 36 / 36 / 36.0.0 |
| minSdk | 26 |
| Compose BOM | 2025.12.00 |
| Activity / Lifecycle | 1.10.1 / 2.9.4 |
| Coroutines / kotlinx-serialization | 1.10.2 / 1.9.0 |
| OkHttp | 4.12.0 |
| Room / DataStore | 2.7.2 / 1.1.7 |
| Media3 | 1.8.0 |
| JUnit | 4.13.2 |

命令行工具对 SDK XML 版本 4 会打印一条警告，构建仍继续。

## 当前实现

Debug 和 Release 均通过 HttpCatalogGateway 请求真实数据。

界面状态在进程内。Room 表结构（`app/schemas`）和 DataStore 键已经写好，界面还没有调用它们。进程结束后，源、历史、收藏、进度和下载队列会丢掉。

播放页使用 ExoPlayer 解码，并读取实际媒体时长和播放位置。

搜索只请求第一页（`ac=videolist&wd=`）。详情走 `ac=videolist&ids=`，列表里没有剧集时再尝试 HTML 详情页。

下载队列的去重、并发、暂停和速度计算是纯函数，由单测覆盖。界面上的 Wi-Fi 开关只改变队列策略，没有读取系统网络类型。默认开启时，新任务进入等待网络。离线播放按钮在任务已完成且校验通过时出现，点下去只会说明本地文件播放器尚未接上。

导入上限为 2MB、100 个点播源。空的 `sources` 视为空配置，不写入。非法 JSON 整份拒绝。重复项按规范化后的 API 地址匹配，更新时保留原来的 id 和启用状态。HTTP 源先挂起，直到用户明确允许明文。直播条目只计数并跳过。

## 隐私边界

应用没有账号，也不把配置发回 LibreTV 服务。源地址、观看记录和下载队列留在本机。导出文本会涂掉 URL 里的 `token`、`key`、`sign`、`auth`、`password` 一类参数。诊断只保留源名称、阶段和错误类别。

网络安全配置允许系统层明文，因为用户的源主机无法事先写进清单。应用仍会在请求前拒绝未勾选明文的 HTTP 源。TLS 使用系统信任库。

## 源兼容范围

本阶段接受 LibreTV 点播配置里的 `sources` 数组，以及 Apple CMS 的 `list`、`vod_id`、`vod_name`、`vod_pic`、`vod_play_from`、`vod_play_url`。线路用 `$$$` 分隔，剧集用 `#`，标题和地址用最后一个 `$` 分开，因此标题里可以含有 `$`。缺线路名时显示为「线路N」。

`liveSources`、TVBox、M3U、FLV 和依赖网页脚本的源不在本阶段。

## 验收记录

下列真机项都还没有做。没有连接设备，也没有执行 `adb install`。

| 用例 | 记录 |
| --- | --- |
| 安装与升级 | 未验证 |
| 本机直连 | 未验证 |
| 导入与异常 | 预览计数、非法输入不写入、空配置、重复更新保留 id：JVM 已通过。真机未验证 |
| 搜索与并发 | 过期搜索忽略、部分失败仍可见：JVM 已通过。真机未验证 |
| 播放与请求头 | 地址规范化和请求头主机限制：JVM 已通过。HLS、MP4 解码和过期链接刷新：未验证 |
| TV 操作 | 未验证 |
| 手机布局 | 未验证 |
| 下载恢复 | 去重、并发、用户暂停在重启后保持、未校验文件不算完成：JVM 已通过。锁屏、断网、杀进程：未验证 |
| 离线与删除 | 共享分片的删除计划：JVM 已通过。飞行模式播放：未验证 |
