mod family_session;
mod external_player;
mod media_library;
mod download_write;

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::webview::{DownloadEvent, WebviewWindowBuilder};
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use url::Url;
use uuid::Uuid;

use download_write::DownloadWriteState;

const DESKTOP_PORT: u16 = 47321;
const DEV_PORT: u16 = 18080;
const DEV_BOOT_TOKEN: &str = "dev-desktop";

struct SidecarState {
    child: Mutex<Option<CommandChild>>,
}

#[derive(Serialize, Deserialize)]
struct DesktopConfig {
    password: String,
    #[serde(rename = "proxySecret")]
    proxy_secret: String,
}

pub fn run() {
    let mut builder = tauri::Builder::default();
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));
    }
    builder
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(SidecarState {
            child: Mutex::new(None),
        })
        .manage(DownloadWriteState::default())
        .invoke_handler(tauri::generate_handler![
            stop_desktop_server_for_update,
            desktop_window_action,
            open_watch_window,
            save_text_file,
            family_session::desktop_save_family_session,
            family_session::desktop_clear_family_session,
            media_library::desktop_library_load,
            media_library::desktop_library_add,
            media_library::desktop_library_refresh,
            media_library::desktop_library_remove,
            media_library::desktop_library_open_external,
            open_system_player,
            external_player::desktop_external_player,
            external_player::desktop_choose_external_player,
            open_download_output,
            delete_download_output,
            download_write::desktop_download_pick,
            download_write::desktop_download_directory,
            download_write::desktop_download_default,
            download_write::desktop_download_choose_directory,
            download_write::desktop_download_check_space,
            download_write::desktop_download_check_directory_space,
            download_write::desktop_download_open,
            download_write::desktop_download_write,
            download_write::desktop_download_close,
            download_write::desktop_download_abort,
        ])
        .setup(|app| {
            let opener_url_ok = |url: &Url| {
                if allow_in_app(url) {
                    return true;
                }
                let _ = opener::open(url.as_str());
                false
            };

            let start_url = if cfg!(debug_assertions) {
                WebviewUrl::External(Url::parse("http://127.0.0.1:18080").expect("dev url"))
            } else {
                WebviewUrl::App("index.html".into())
            };

            let window = WebviewWindowBuilder::new(app, "main", start_url)
                .title("LibreTV")
                .inner_size(1280.0, 800.0)
                .min_inner_size(960.0, 600.0)
                .resizable(true)
                .center()
                .visible(false)
                .on_navigation(opener_url_ok)
                .on_download(|webview, event| {
                    match event {
                        DownloadEvent::Requested { destination, .. } => {
                            place_download(&webview, destination);
                            true
                        }
                        DownloadEvent::Finished { .. } => true,
                        _ => true,
                    }
                })
                .build()?;

            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(err) = boot(handle.clone()).await {
                    report_error(&handle, &err);
                }
            });
            let show = tauri::menu::MenuItem::with_id(app, "show", "显示 LibreTV", true, None::<&str>)?;
            let quit = tauri::menu::MenuItem::with_id(app, "quit", "退出 LibreTV", true, None::<&str>)?;
            let menu = tauri::menu::Menu::with_items(app, &[&show, &quit])?;
            let mut tray = tauri::tray::TrayIconBuilder::new().menu(&menu).tooltip("LibreTV");
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.on_menu_event(|app, event| match event.id().as_ref() {
                "show" => {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    }
                }
                "quit" => app.exit(0),
                _ => {}
            }).build(app)?;
            let background_window = window.clone();
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    if desktop_close_mode(background_window.app_handle()) == "exit" {
                        background_window.app_handle().exit(0);
                    } else if desktop_close_mode(background_window.app_handle()) == "ask" {
                        api.prevent_close();
                        let current = background_window.clone();
                        background_window.dialog().message("是否退出 LibreTV？选择否将隐藏到托盘。")
                            .title("关闭窗口").buttons(tauri_plugin_dialog::MessageDialogButtons::YesNo)
                            .show(move |exit| {
                                if exit { current.app_handle().exit(0); } else { let _ = current.hide(); }
                            });
                    } else if background_window.hide().is_ok() {
                        api.prevent_close();
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("启动 LibreTV 桌面壳失败")
        .run(|app, event| {
            if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
                kill_sidecar(app);
            }
        });
}

/// 仅打开已存在的本地视频或其父目录，禁止执行其他文件类型。
#[tauri::command]
fn open_download_output(path: String, directory: bool) -> Result<(), String> {
    let path = PathBuf::from(path);
    if !path.is_absolute() || !path.is_file() {
        return Err("下载文件不存在或已移动".to_string());
    }
    let extension = path.extension().and_then(|ext| ext.to_str()).unwrap_or("").to_lowercase();
    if !matches!(extension.as_str(), "mp4" | "ts") {
        return Err("仅支持打开 MP4 或 TS 下载文件".to_string());
    }
    let canonical = path.canonicalize().map_err(|err| err.to_string())?;
    let target = if directory { canonical.parent().ok_or("文件没有父目录")? } else { canonical.as_path() };
    opener::open(target).map_err(|err| format!("无法打开下载文件：{err}"))
}

/// 删除由 LibreTV 创建的本地视频文件。
#[tauri::command]
fn delete_download_output(path: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    if !path.is_absolute() || !path.is_file() {
        return Err("下载文件不存在或已移动".to_string());
    }
    let extension = path.extension().and_then(|ext| ext.to_str()).unwrap_or("").to_lowercase();
    if !matches!(extension.as_str(), "mp4" | "ts") {
        return Err("仅支持删除 MP4 或 TS 下载文件".to_string());
    }
    fs::remove_file(path).map_err(|err| format!("无法删除下载文件：{err}"))
}

/// 将 HTTP(S) 媒体地址交给系统默认关联程序。严格限制协议，避免把任意本地命令或文件交给 opener。
#[tauri::command]
fn open_system_player(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = Url::parse(&url).map_err(|_| "播放地址无效".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("仅支持 HTTP(S) 播放地址".to_string());
    }
    external_player::open(&app, parsed.as_str())
}

#[tauri::command]
async fn open_watch_window(app: AppHandle, href: String) -> Result<(), String> {
    let port = if cfg!(debug_assertions) { DEV_PORT } else { DESKTOP_PORT };
    let base = Url::parse(&format!("http://127.0.0.1:{port}/")).map_err(|e| e.to_string())?;
    let target = base.join(&href).map_err(|e| e.to_string())?;
    if target.origin() != base.origin() || target.path() != "/watch" || !href.starts_with("/watch?") {
        return Err("播放地址无效".into());
    }
    let origin = base.origin();
    WebviewWindowBuilder::new(&app, format!("watch-{}", Uuid::new_v4()), WebviewUrl::External(target))
        .title("LibreTV · 播放")
        .inner_size(1152.0, 720.0)
        .on_navigation(move |url| url.origin() == origin)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 站内导航留在窗口里。Tauri 在 Windows 上用 http://tauri.localhost 提供启动页，
/// 这个名字同样解析到 127.0.0.1。若把它交给系统浏览器，浏览器会去连 80 端口，
/// 本机若跑着 Nginx 就会打开 Nginx 默认页。
fn allow_in_app(url: &Url) -> bool {
    if url.scheme() != "http" && url.scheme() != "https" {
        return true;
    }
    match url.host_str() {
        Some("127.0.0.1") | Some("localhost") | Some("::1") => true,
        Some(host) if host.ends_with(".localhost") => true,
        _ => false,
    }
}

/// 系统「另存为」对话框，写入文本后返回绝对路径；用户取消返回 None。
#[tauri::command]
async fn save_text_file(
    app: AppHandle,
    default_name: String,
    contents: String,
    extensions: Vec<String>,
) -> Result<Option<String>, String> {
    let exts = extensions;
    let chosen = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app.dialog().file().set_file_name(&default_name);
        let labels: Vec<&str> = exts.iter().map(String::as_str).collect();
        if !labels.is_empty() {
            dialog = dialog.add_filter("JSON", &labels);
        }
        dialog.blocking_save_file()
    })
    .await
    .map_err(|err| format!("另存为对话框中断：{err}"))?;

    let Some(file) = chosen else {
        return Ok(None);
    };
    let path = file.into_path().map_err(|err| err.to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    fs::write(&path, contents).map_err(|err| err.to_string())?;
    Ok(Some(path.display().to_string()))
}

/// WebView2 没有浏览器的下载栏。这里把文件放到系统「下载」目录，允许下载继续。
fn place_download(webview: &tauri::Webview, destination: &mut PathBuf) {
    let name = destination
        .file_name()
        .map(|n| n.to_os_string())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| std::ffi::OsString::from("LibreTV-download"));
    let dir = if destination.is_absolute() {
        destination
            .parent()
            .map(|p| p.to_path_buf())
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| download_dir(webview))
    } else {
        download_dir(webview)
    };
    let _ = fs::create_dir_all(&dir);
    *destination = dir.join(name);
}

fn download_dir(webview: &tauri::Webview) -> PathBuf {
    let path = webview.app_handle().path();
    path.download_dir()
        .or_else(|_| path.document_dir())
        .unwrap_or_else(|_| std::env::temp_dir())
}

#[tauri::command]
async fn stop_desktop_server_for_update(app: AppHandle) -> Result<(), String> {
    if cfg!(debug_assertions) {
        return Ok(());
    }
    kill_sidecar(&app);
    if wait_for_port_release(DESKTOP_PORT).await {
        Ok(())
    } else {
        Err("LibreTV 后台尚未关闭，请退出应用后重试更新。".into())
    }
}

async fn wait_for_port_release(port: u16) -> bool {
    for _ in 0..30 {
        if port_is_free(port) {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    port_is_free(port)
}

fn kill_sidecar(app: &AppHandle) {
    let state = app.state::<SidecarState>();
    if let Some(child) = state.child.lock().ok().and_then(|mut lock| lock.take()) {
        let _ = child.kill();
    }
}

async fn boot(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "找不到主窗口".to_string())?;

    if cfg!(debug_assertions) {
        set_status(&window, "正在连接开发服务器…");
        let _ = window.show();
        if !wait_for_server(DEV_PORT).await {
            return Err("开发服务器没有在 127.0.0.1:18080 就绪。请确认 desktop:dev 已启动 next dev。".into());
        }
        navigate_bootstrap(&window, DEV_PORT, DEV_BOOT_TOKEN)?;
        let _ = window.set_focus();
        return Ok(());
    }

    set_status(&window, "正在启动…");
    let _ = window.show();

    if !wait_for_port_release(DESKTOP_PORT).await {
        return Err(format!(
            "127.0.0.1:{DESKTOP_PORT} 已被占用。请结束占用该端口的进程后重新打开 LibreTV。"
        ));
    }

    let config = load_or_create_config(&app)?;
    #[cfg(target_os = "windows")]
    let library_key = family_session::library_key(&app)?;
    #[cfg(not(target_os = "windows"))]
    let library_key = config.proxy_secret.clone();
    let boot_token = Uuid::new_v4().to_string();
    let log_path = log_path(&app);
    append_log(
        &log_path,
        &format!("\n----- boot port={DESKTOP_PORT} -----\n"),
    );

    let resource_dir = app.path().resource_dir().map_err(|err| err.to_string())?;
    // resource_dir 在 Windows 上会带 \\?\ 前缀。Node 把这种路径当成脚本入口时会解析成 "C:"。
    let standalone_dir = strip_verbatim(&resource_dir.join("standalone"));
    let server_js = standalone_dir.join("server.js");
    if !server_js.is_file() {
        return Err(format!("找不到服务入口：{}", server_js.display()));
    }
    append_log(&log_path, &format!("cwd = {}\n", standalone_dir.display()));

    let (mut rx, child) = app
        .shell()
        .sidecar("node")
        .map_err(|err| format!("无法定位 Node sidecar：{err}"))?
        .args(["-e", concat!(
            "process.stdin.on('end', () => process.exit(0));",
            "process.stdin.resume();",
            "require('./server.js');"
        )])
        .current_dir(&standalone_dir)
        .env("PORT", DESKTOP_PORT.to_string())
        .env("HOSTNAME", "127.0.0.1")
        .env("NODE_ENV", "production")
        .env("DESKTOP_MODE", "1")
        .env("DESKTOP_BOOT_TOKEN", &boot_token)
        .env("PASSWORD", &config.password)
        .env("PROXY_SECRET", &config.proxy_secret)
        .env("LIBRARY_ENCRYPTION_KEY", &library_key)
        .env("COOKIE_SECURE", "false")
        .env("LIVE_ALLOW_PRIVATE", "1")
        .env("FAMILY_DB_PATH", strip_verbatim(&app.path().app_data_dir().map_err(|err| err.to_string())?.join("family/family.sqlite")))
        .set_process_group(true)
        .spawn()
        .map_err(|err| format!("启动 Node sidecar 失败：{err}"))?;

    {
        let state = app.state::<SidecarState>();
        let mut lock = state.child.lock().map_err(|_| "sidecar 状态锁损坏".to_string())?;
        *lock = Some(child);
    }

    let log_for_output = log_path.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(bytes) | CommandEvent::Stderr(bytes) => {
                    append_log(&log_for_output, &String::from_utf8_lossy(&bytes));
                    append_log(&log_for_output, "\n");
                }
                CommandEvent::Error(message) => {
                    append_log(&log_for_output, &format!("[sidecar] {message}\n"));
                }
                CommandEvent::Terminated(payload) => {
                    append_log(
                        &log_for_output,
                        &format!("[sidecar] exited code={:?}\n", payload.code),
                    );
                }
                _ => {}
            }
        }
    });

    if !wait_for_server_logged(DESKTOP_PORT, Some(&log_path)).await {
        kill_sidecar(&app);
        return Err(format!(
            "服务在 30 秒内没有就绪（/api/status 未成功）。日志：{}",
            log_path.display()
        ));
    }

    navigate_bootstrap(&window, DESKTOP_PORT, &boot_token)?;
    let _ = window.set_focus();
    Ok(())
}

fn navigate_bootstrap(window: &tauri::WebviewWindow, port: u16, token: &str) -> Result<(), String> {
    let _ = family_session::restore(window.app_handle(), window);
    let url = format!("http://127.0.0.1:{port}/api/desktop-bootstrap?t={token}");
    let parsed = Url::parse(&url).map_err(|err| err.to_string())?;
    window.navigate(parsed).map_err(|err| err.to_string())
}

async fn wait_for_server(port: u16) -> bool {
    wait_for_server_logged(port, None).await
}

async fn wait_for_server_logged(port: u16, log: Option<&PathBuf>) -> bool {
    let client = match reqwest::Client::builder().timeout(Duration::from_secs(2)).build() {
        Ok(client) => client,
        Err(_) => return false,
    };
    let url = format!("http://127.0.0.1:{port}/api/status");
    let mut last_status = String::from("无响应");
    for i in 0..60 {
        match client.get(&url).send().await {
            Ok(response) => {
                let code = response.status();
                if code.is_success() {
                    return true;
                }
                last_status = format!("HTTP {}", code.as_u16());
                // 每 5 秒记一次，方便判断是 404（路由清单坏了）还是其它错误
                if let Some(path) = log {
                    if i % 10 == 0 {
                        append_log(path, &format!("[wait] /api/status -> {last_status}\n"));
                    }
                }
            }
            Err(err) => {
                last_status = err.to_string();
            }
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    if let Some(path) = log {
        append_log(path, &format!("[wait] 超时，最后状态：{last_status}\n"));
    }
    false
}

fn strip_verbatim(path: &std::path::Path) -> PathBuf {
    let text = path.to_string_lossy();
    text.strip_prefix(r"\\?\")
        .map(PathBuf::from)
        .unwrap_or_else(|| path.to_path_buf())
}

fn port_is_free(port: u16) -> bool {
    std::net::TcpListener::bind(("127.0.0.1", port)).is_ok()
}

fn load_or_create_config(app: &AppHandle) -> Result<DesktopConfig, String> {
    let dir = app.path().app_config_dir().map_err(|err| err.to_string())?;
    fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    let path = dir.join("config.json");
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(config) = serde_json::from_str::<DesktopConfig>(&raw) {
            if !config.password.is_empty() && !config.proxy_secret.is_empty() {
                return Ok(config);
            }
        }
    }
    let config = DesktopConfig {
        password: Uuid::new_v4().to_string(),
        proxy_secret: Uuid::new_v4().to_string(),
    };
    let raw = serde_json::to_string_pretty(&config).map_err(|err| err.to_string())?;
    fs::write(&path, raw).map_err(|err| err.to_string())?;
    Ok(config)
}

fn log_path(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_log_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("libretv-desktop"));
    let _ = fs::create_dir_all(&dir);
    dir.join("sidecar.log")
}

fn append_log(path: &PathBuf, text: &str) {
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = file.write_all(text.as_bytes());
    }
}

fn set_status(window: &tauri::WebviewWindow, text: &str) {
    let quoted = serde_json::to_string(text).unwrap_or_else(|_| "\"正在启动…\"".to_string());
    let script = format!(
        "(function(){{var el=document.getElementById('status');if(el){{el.textContent={quoted};}}else{{document.title={quoted};}}}})();"
    );
    let _ = window.eval(&script);
}

fn report_error(app: &AppHandle, message: &str) {
    append_log(&log_path(app), &format!("[boot] {message}\n"));
    if let Some(window) = app.get_webview_window("main") {
        set_status(&window, message);
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn desktop_close_mode(app: &AppHandle) -> String {
    match app.path().app_config_dir().ok()
        .and_then(|dir| fs::read_to_string(dir.join("close-mode")).ok())
        .as_deref() {
        Some("exit") => "exit".into(),
        Some("ask") => "ask".into(),
        _ => "tray".into(),
    }
}

#[tauri::command]
fn desktop_window_action(window: tauri::WebviewWindow, action: String) -> Result<String, String> {
    let app = window.app_handle();
    match action.as_str() {
        "read" => return Ok(desktop_close_mode(app)),
        "tray" | "exit" | "ask" => {
            let dir = app.path().app_config_dir().map_err(|err| err.to_string())?;
            fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
            fs::write(dir.join("close-mode"), &action).map_err(|err| err.to_string())?;
        }
        "pin" | "unpin" => window.set_always_on_top(action == "pin").map_err(|err| err.to_string())?,
        "hide" => {
            if window.label() == "main" {
                window.hide().map_err(|err| err.to_string())?;
            } else {
                window.minimize().map_err(|err| err.to_string())?;
            }
        }
        _ => return Err("Unknown window action".into()),
    }
    Ok(action)
}
