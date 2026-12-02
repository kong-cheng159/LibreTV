# LibreTV PC 版

本仓库是 [LibreSpark/LibreTV](https://github.com/LibreSpark/LibreTV) 的 fork，在原有 **Next.js 15 影视聚合站** 之上，增加了 **Windows 桌面客户端**（Tauri v2 + Node.js Sidecar），并补齐一批接近 TVBox 体验的点播 / 直播能力。

> 上游 Web 版完整说明见仓库内 [`README.md`](./README.md) 与 [官方文档](https://libretv.is-an.org/wiki/)。  
> 本文件只描述 **本 fork 的定位、桌面端与增量功能**。

| 项 | 说明 |
| --- | --- |
| 仓库 | https://github.com/kong-cheng159/LibreTV |
| 上游 | https://github.com/LibreSpark/LibreTV |
| 版本 | 以 `package.json` 为准（当前 2.23.2） |
| 桌面端一期 | Windows x64 NSIS 安装包 |
| 安装包输出 | 仓库根目录 `release/`（**不要**放到 `app/`） |

---

## 这个 fork 多了什么

### 桌面壳

- Tauri v2 窗口 + 系统 WebView2
- 内置 Node.js sidecar 跑 Next.js standalone，仅监听 `127.0.0.1:47321`
- 本机免密启动（一次性 bootstrap 令牌签发会话）
- 单实例；外链用系统浏览器打开
- 安装包体积大约 90–140 MB（主要是 `node.exe` + standalone）

### 点播体验

- 分类浏览（按源 / 分类拉取 Apple CMS 目录，可搜索、粘性筛选、分页）
- 追剧 / 收藏、观看历史独立页面
- 追剧新增集数检查、最近更新、标记已读（启动/前台检查每 6 小时节流，无痕模式跳过）
- 桌面本地媒体库：目录递归扫描、持久化索引、重新扫描与移除目录
- 自定义外部播放器 EXE，支持本地媒体和播放信息中的外部播放入口
- 家庭同步、一次性 PIN/二维码配对与手机 WebSocket 遥控；使用说明见 [家庭互联](docs/family.md)
- 播放失败自动换源，集名 / 集数尽量对齐
- 播放器：亮度 / 音量 / 进度手势、画面比例、画中画、定时关闭、清晰度手选
- 连播倒计时、进度条命中区优化
- 整季 / 多集下载管理
- 下载中心设置默认目录后自动保存，重名自动编号；Windows 磁盘空间预检及写入复查
- 下载失败可重试失败分片，复用成功缓存后重新合成完整文件（清单变化或缓存失效时重新下载）

### 直播体验

- 数字键换台、恢复上次频道
- 继续沿用上游的 M3U / EPG / 收藏能力

### 源管理

- 订阅 LibreTV-SourceList JSON、TVBOX 配置、接口目录
- **本地 JSON 文件直接导入**（导入的是源列表，不是 CMS 搜索接口返回）
- 成人内容过滤、源测活、健康度自动停用

Web 部署方式（Docker / standalone / 环境变量）与上游一致，细节请看 [`README.md`](./README.md)。

---

## 桌面端：安装使用

1. 安装 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)（多数 Win10/11 已自带）
2. 运行 `release/LibreTV_<版本>_x64-setup.exe`（当前用户安装）
3. 启动后短暂停留启动页 → 自动进入本机站点（免输密码）

### 升级（无需先卸载）

已安装旧版时，直接运行新安装包即可：

| 场景 | 默认选项 | 结果 |
| --- | --- | --- |
| 同版本再装 | 「覆盖安装（保留数据）」 | 覆盖程序文件，数据保留 |
| 升到新版本 | 「直接覆盖安装（保留数据）」 | 覆盖程序文件，数据保留 |

观看历史、源列表、密码配置等在 `%APPDATA%\com.libretv.desktop\` 与 WebView 本地存储中，**只要不卸载时勾选「删除应用数据」就不会丢**。  
只有想彻底清除时，才选「卸载」并勾选删除数据。

应用内更新：设置 → 数据 → 桌面更新。需向 GitHub Release 发布带 `.sig` 的安装包与 `latest.json`（见 `src-tauri/keys/README.txt`）。

### 桌面下载与配置备份

- 下载本集：桌面端用系统「另存为」流式写盘，完成后即为真实落盘（不再依赖 WebView2 Blob）。
- 配置导出：含源/偏好、观看历史、播放进度、搜索历史、直播测活、下载队列元数据。

若启动失败：

- 确认安装的是修复后的包（路由清单含 `/api/status`）
- 不要把安装包目录命名为项目根下的 `app/` 再去打包（Next 会误把它当成 App Router，导致 API 全 404）
- 查看本机日志：`%APPDATA%\com.libretv.desktop\`（配置与启动相关信息）
- 端口 `47321` 被占用时会启动失败，请释放端口后重试

---

## 桌面端：开发与打包

### 环境

- Node.js 18+
- Rust / Visual Studio C++ 构建工具（Tauri 需要）
- Windows x64

### 命令

```bash
npm install

# 桌面开发（拉起 next dev + Tauri 窗口，端口 18080）
npm run desktop:dev

# 仅准备 sidecar（standalone + node.exe，并校验路由清单）
npm run desktop:prepare

# 打完整安装包 → 输出到 release/
npm run desktop:build

# 一键发布桌面热更新（也可用 minor / major / 指定版本号）
npm run release:desktop -- patch
```

首次使用前，在 GitHub 仓库的 Actions Secrets 中配置：

- `TAURI_SIGNING_PRIVATE_KEY`：更新签名私钥全文
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`：私钥密码（无密码时可不配）

本地执行 `npm run desktop:build` 时如果没有配置私钥，会自动关闭 updater
签名产物并生成普通 NSIS 安装包，不会生成 `.sig`，该安装包不能用于应用内热更新。
正式热更新发布必须通过 GitHub Actions Secrets 提供上述私钥。

一键发布命令要求工作区干净且本地分支已与 `origin` 同步。它会更新版本号、运行
TypeScript 检查和测试、创建提交与 `v*` tag 并推送；随后 `desktop-updater`
工作流自动构建并把安装包、签名和 `latest.json` 上传到 GitHub Release。

### 架构简述

```
LibreTV.exe
  └─ node.exe  →  standalone/server.js  (127.0.0.1:47321)
       └─ WebView 打开 /api/desktop-bootstrap → 写入会话 → /
```

关键目录：

```
scripts/           # desktop-dev / prepare-sidecar / desktop-build
src-tauri/         # Tauri 壳、图标、sidecar 资源
release/           # 安装包输出（勿改名为根目录 app/）
src/app/browse/    # 分类浏览
src/app/downloads/ # 下载管理
src/app/history/   # 历史
src/app/settings/  # 设置
```

更细的设计说明见：[`LibreTV PC端改造完整技术实现方案（Tauri v2 + Node.js Sidecar）.md`](./LibreTV%20PC端改造完整技术实现方案（Tauri%20v2%20+%20Node.js%20Sidecar）.md)

---

## Web 开发（与上游相同）

```bash
npm install
PASSWORD=dev-password npm run dev    # http://localhost:8080
npm test
npm run typecheck
```

Docker / 环境变量 / 订阅 JSON 格式等仍以 [`README.md`](./README.md) 为准。

---

## 与上游的关系

| | 说明 |
| --- | --- |
| `origin` | 本 fork：`kong-cheng159/LibreTV` |
| `upstream` | 源仓库：`LibreSpark/LibreTV` |
| 同步 | `git fetch upstream` 后按需合并 `upstream/main` |
| 推送 | 推到 `origin`，不要默认推上游 |

本 fork **不替代** 上游官方镜像与文档站点；桌面安装包与 PC 增量功能以本仓库 Releases / `release/` 为准。

---

## 免责声明

本项目不存储、不制作任何视频内容，仅提供第三方公开接口的聚合与播放能力。内容合法性由对应数据源负责。请勿将本软件用于传播违法违规内容。

### 电视、手机与媒体库

侧栏「电视模式」进入独立电视首页；手机使用安全区底栏并提供横屏播放入口。「媒体库」支持 WebDAV、Jellyfin、Emby 的浏览和播放，连接凭据在主设备加密保存；BYTERANGE 下载支持范围校验与初始化段。使用方法、格式限制和实机验收状态见 [设备与媒体库说明](docs/devices-and-libraries.md)。字幕、弹幕本轮继续跳过。

菜单现已拆分为独立「源管理」和「系统设置」，媒体库、我的和家庭互联提供二级导航。各功能位置见 [菜单与功能说明](docs/navigation.md)。
