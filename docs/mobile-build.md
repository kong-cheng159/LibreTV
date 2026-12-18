# Android 移动端构建

本文记录仓库已有的 Tauri Android 构建流程。独立原生客户端的功能范围、工程结构和调试 APK 验收见 [LibreTV 独立安卓客户端建设方案](android-client-plan.md)。

## 必需环境

- Android Studio（包含 Android SDK Manager）
- Android SDK Platform 35
- Android SDK Build-Tools（最新稳定版）
- Android SDK Platform-Tools
- Android SDK Command-line Tools
- Android NDK（Side by side）
- JDK 17
- Rust 及 Android targets：

```powershell
rustup target add armv7-linux-androideabi aarch64-linux-android i686-linux-android x86_64-linux-android
```

Windows 环境变量建议设置：

```text
ANDROID_HOME=C:\Users\<用户>\AppData\Local\Android\Sdk
JAVA_HOME=<JDK 17 安装目录>
```

## 初始化和构建

```powershell
npm run mobile:android:init
npm run mobile:android:dev
npm run mobile:android:apk
npm run mobile:android:aab
```

APK 用于侧载测试，AAB 用于 Google Play 发布。首次构建前可运行 `node scripts/check-android-env.mjs` 检查 SDK 依赖。

移动端不会使用 Windows Node sidecar、NSIS 安装器和桌面专用命令；外部播放器、桌面下载目录等功能需要在移动端保持禁用或使用系统 API 替代。
