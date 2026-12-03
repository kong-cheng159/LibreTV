//! 桌面端下载直写：用户另存为选路径后，按句柄流式追加写入，避免 WebView2 Blob「假完成」。

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

use base64::Engine;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

pub struct DownloadWriteState {
    next_id: AtomicU32,
    files: Mutex<HashMap<u32, OpenDownload>>,
}

struct OpenDownload {
    path: PathBuf,
    file: File,
}

impl Default for DownloadWriteState {
    fn default() -> Self {
        Self {
            next_id: AtomicU32::new(1),
            files: Mutex::new(HashMap::new()),
        }
    }
}

#[derive(serde::Serialize)]
pub struct DefaultDownloadTarget { id: u32, path: String }

/// 默认目录自动保存，create_new 原子避让重名文件（包含并发下载）。
#[tauri::command]
pub fn desktop_download_default(app: AppHandle, state: State<'_, DownloadWriteState>, default_name: String) -> Result<Option<DefaultDownloadTarget>, String> {
    let Some(directory) = desktop_download_directory(app)? else { return Ok(None); };
    let directory = PathBuf::from(directory);
    if !directory.is_dir() { return Err("默认下载目录不存在，请重新选择目录".into()); }
    check_space(&directory, 0)?;
    let mut parts = std::path::Path::new(&default_name).components().filter_map(|part| part.as_os_str().to_str()).collect::<Vec<_>>();
    let name = parts.pop().unwrap_or("video");
    let folder = parts.join("_");
    let sanitize = |value: &str| value.chars().map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c }).collect::<String>().trim_end_matches(['.', ' ']).to_string();
    let name = sanitize(name);
    let file_name = std::path::Path::new(&name);
    let extension = file_name.extension().and_then(|v| v.to_str()).unwrap_or("").to_lowercase();
    if !matches!(extension.as_str(), "mp4" | "ts") { return Err("默认目录仅支持 MP4/TS 视频".into()); }
    let stem: String = file_name.file_stem().and_then(|v| v.to_str()).unwrap_or("video").chars().take(100).collect();
    for suffix in 0..10000 {
        // 前缀也避免 Windows 保留设备名（CON、NUL 等）。
        let candidate = if suffix == 0 { format!("LibreTV-{stem}.{extension}") } else { format!("LibreTV-{stem} ({suffix}).{extension}") };
        let target_directory = if folder.is_empty() { directory.clone() } else { let path = directory.join(sanitize(&folder)); std::fs::create_dir_all(&path).map_err(|err| format!("无法创建剧集目录：{err}"))?; path };
        let path = target_directory.join(candidate);
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => {
                let mut lock = state.files.lock().map_err(|_| "下载写盘状态锁损坏")?;
                let id = state.next_id.fetch_add(1, Ordering::Relaxed);
                let value = path.display().to_string();
                lock.insert(id, OpenDownload { path, file });
                return Ok(Some(DefaultDownloadTarget { id, path: value }));
            }
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(format!("无法在默认目录创建下载文件：{err}")),
        }
    }
    Err("默认目录同名文件过多，请修改影片名称".into())
}

/// 弹出系统另存为；取消返回 None。
#[tauri::command]
pub async fn desktop_download_pick(
    app: AppHandle,
    default_name: String,
    extensions: Vec<String>,
    use_default_directory: Option<bool>,
) -> Result<Option<String>, String> {
    let directory = if use_default_directory.unwrap_or(false) { desktop_download_directory(app.clone())? } else { None };
    let exts = extensions;
    let chosen = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app.dialog().file().set_file_name(&default_name);
        if let Some(directory) = directory { dialog = dialog.set_directory(directory); }
        let labels: Vec<&str> = exts.iter().map(String::as_str).collect();
        if !labels.is_empty() {
            let label = if labels.iter().any(|e| e.eq_ignore_ascii_case("mp4")) {
                "Video"
            } else if labels.iter().any(|e| e.eq_ignore_ascii_case("ts")) {
                "MPEG-TS"
            } else {
                "File"
            };
            dialog = dialog.add_filter(label, &labels);
        }
        dialog.blocking_save_file()
    })
    .await
    .map_err(|err| format!("另存为对话框中断：{err}"))?;

    let Some(file) = chosen else {
        return Ok(None);
    };
    let path = file.into_path().map_err(|err| err.to_string())?;
    Ok(Some(path.display().to_string()))
}

/// 创建/截断文件并返回写句柄 id。
#[tauri::command]
pub fn desktop_download_open(
    state: State<'_, DownloadWriteState>,
    path: String,
) -> Result<u32, String> {
    let path = PathBuf::from(path);
    let parent = path.parent().ok_or("下载路径没有父目录")?;
    check_space(parent, 0)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    let file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&path)
        .map_err(|err| format!("无法创建文件 {}: {err}", path.display()))?;
    let id = state.next_id.fetch_add(1, Ordering::Relaxed);
    let mut lock = state
        .files
        .lock()
        .map_err(|_| "下载写盘状态锁损坏".to_string())?;
    lock.insert(id, OpenDownload { path, file });
    Ok(id)
}

/// 追加一段 base64 编码的字节（避免 JSON 数字数组膨胀）。
#[tauri::command]
pub fn desktop_download_write(
    state: State<'_, DownloadWriteState>,
    id: u32,
    chunk_base64: String,
) -> Result<(), String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(chunk_base64.as_bytes())
        .map_err(|err| format!("分片解码失败：{err}"))?;
    let mut lock = state
        .files
        .lock()
        .map_err(|_| "下载写盘状态锁损坏".to_string())?;
    let entry = lock
        .get_mut(&id)
        .ok_or_else(|| format!("无效的下载写句柄：{id}"))?;
    check_space(entry.path.parent().ok_or("下载路径没有父目录")?, bytes.len() as u64)?;
    entry
        .file
        .write_all(&bytes)
        .map_err(|err| format!("写入失败 {}: {err}", entry.path.display()))?;
    Ok(())
}

fn directory_config(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|err| err.to_string())?.join("download-directory.json"))
}

#[tauri::command]
pub fn desktop_download_directory(app: AppHandle) -> Result<Option<String>, String> {
    let config = directory_config(&app)?;
    if config.exists() {
        return serde_json::from_slice(&std::fs::read(config).map_err(|err| err.to_string())?).map_err(|err| err.to_string());
    }
    // 首次使用直接采用系统“下载”目录下的 LibreTV 子目录，不弹出另存为窗口。
    let directory = app.path().download_dir().map_err(|err| err.to_string())?.join("LibreTV");
    std::fs::create_dir_all(&directory).map_err(|err| err.to_string())?;
    std::fs::create_dir_all(config.parent().ok_or("配置目录无效")?).map_err(|err| err.to_string())?;
    let value = directory.display().to_string();
    std::fs::write(config, serde_json::to_vec(&value).map_err(|err| err.to_string())?).map_err(|err| err.to_string())?;
    Ok(Some(value))
}

#[tauri::command]
pub async fn desktop_download_choose_directory(app: AppHandle, reset: bool) -> Result<Option<String>, String> {
    let config = directory_config(&app)?;
    if reset {
        if config.exists() { std::fs::remove_file(config).map_err(|err| err.to_string())?; }
        return Ok(None);
    }
    let dialog_app = app.clone();
    let chosen = tauri::async_runtime::spawn_blocking(move || dialog_app.dialog().file().blocking_pick_folder())
        .await.map_err(|err| err.to_string())?;
    let Some(folder) = chosen else { return desktop_download_directory(app); };
    let path = folder.into_path().map_err(|err| err.to_string())?;
    if !path.is_dir() { return Err("请选择有效目录".into()); }
    std::fs::create_dir_all(config.parent().ok_or("配置目录无效")?).map_err(|err| err.to_string())?;
    let value = path.display().to_string();
    std::fs::write(config, serde_json::to_vec(&value).map_err(|err| err.to_string())?).map_err(|err| err.to_string())?;
    Ok(Some(value))
}

// 保留 64 MiB 余量；并发任务最终写入前仍会逐批复查。
fn check_space(path: &std::path::Path, bytes: u64) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        extern "system" {
            fn GetDiskFreeSpaceExW(path: *const u16, available: *mut u64, total: *mut u64, free: *mut u64) -> i32;
        }
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut available = 0u64;
        if unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut available, std::ptr::null_mut(), std::ptr::null_mut()) } == 0 {
            return Err(format!("无法检查下载磁盘空间：{}", std::io::Error::last_os_error()));
        }
        let required = bytes.saturating_add(64 * 1024 * 1024);
        if available < required {
            return Err(format!("磁盘空间不足：可用 {} MiB，需要至少 {} MiB（含安全余量）", available / 1048576, required.div_ceil(1048576)));
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (path, bytes);
    Ok(())
}

#[tauri::command]
pub fn desktop_download_check_space(state: State<'_, DownloadWriteState>, id: u32, bytes: u64) -> Result<(), String> {
    let lock = state.files.lock().map_err(|_| "下载写盘状态锁损坏")?;
    let entry = lock.get(&id).ok_or("下载句柄已失效")?;
    check_space(entry.path.parent().ok_or("下载路径没有父目录")?, bytes)
}

#[tauri::command]
pub fn desktop_download_check_directory_space(app: AppHandle, bytes: u64) -> Result<(), String> {
    let Some(directory) = desktop_download_directory(app)? else { return Err("默认下载目录尚未设置".into()); };
    check_space(&PathBuf::from(directory), bytes)
}

/// 刷盘并关闭句柄；返回最终路径。
#[tauri::command]
pub fn desktop_download_close(
    state: State<'_, DownloadWriteState>,
    id: u32,
) -> Result<String, String> {
    let mut lock = state
        .files
        .lock()
        .map_err(|_| "下载写盘状态锁损坏".to_string())?;
    let entry = lock
        .get_mut(&id)
        .ok_or_else(|| format!("无效的下载写句柄：{id}"))?;
    entry
        .file
        .flush()
        .map_err(|err| format!("刷盘失败：{err}"))?;
    let path = entry.path.display().to_string();
    lock.remove(&id);
    Ok(path)
}

/// 关闭并删除未完成文件。
#[tauri::command]
pub fn desktop_download_abort(
    state: State<'_, DownloadWriteState>,
    id: u32,
) -> Result<(), String> {
    let mut lock = state
        .files
        .lock()
        .map_err(|_| "下载写盘状态锁损坏".to_string())?;
    if let Some(entry) = lock.remove(&id) {
        drop(entry.file);
        let _ = std::fs::remove_file(&entry.path);
    }
    Ok(())
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::check_space;

    #[test]
    fn disk_preflight_rejects_impossible_output_size() {
        let error = check_space(&std::env::temp_dir(), u64::MAX).unwrap_err();
        assert!(error.contains("磁盘空间不足"));
    }

    #[test]
    fn disk_preflight_reports_invalid_volume() {
        let missing = std::env::temp_dir().join(format!("libretv-missing-{}", uuid::Uuid::new_v4()));
        assert!(check_space(&missing, 0).unwrap_err().contains("无法检查下载磁盘空间"));
    }
}
