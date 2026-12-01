//! 用户通过系统文件选择器授权的外部播放器；不通过 shell 解析参数。
use std::{fs, path::PathBuf, process::Command};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
fn config(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("external-player.json"))
}
#[tauri::command]
pub fn desktop_external_player(app: AppHandle) -> Result<Option<String>, String> {
    let path = config(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn desktop_choose_external_player(
    app: AppHandle,
    reset: bool,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = config(&app)?;
        if reset {
            if path.exists() {
                fs::remove_file(path).map_err(|e| e.to_string())?;
            }
            return Ok(None);
        }
        let Some(file) = app
            .dialog()
            .file()
            .add_filter("播放器程序", &["exe"])
            .blocking_pick_file()
        else {
            return desktop_external_player(app);
        };
        let executable = file
            .into_path()
            .map_err(|e| e.to_string())?
            .canonicalize()
            .map_err(|e| e.to_string())?;
        validate_executable(&executable)?;
        let value = executable.display().to_string();
        fs::create_dir_all(path.parent().ok_or("配置目录无效")?).map_err(|e| e.to_string())?;
        fs::write(path, serde_json::to_vec(&value).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        Ok(Some(value))
    })
    .await
    .map_err(|e| e.to_string())?
}
fn validate_executable(path: &std::path::Path) -> Result<(), String> {
    if !path.is_absolute()
        || !path.is_file()
        || !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
    {
        return Err("请选择有效的播放器 EXE 文件".into());
    }
    Ok(())
}
pub fn open(app: &AppHandle, media: &str) -> Result<(), String> {
    if let Some(path) = desktop_external_player(app.clone())? {
        let executable = PathBuf::from(path);
        validate_executable(&executable)?;
        let mut command = Command::new(executable);
        command.arg(media);
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        command
            .spawn()
            .map_err(|e| format!("无法启动外部播放器：{e}"))?;
        Ok(())
    } else {
        opener::open(media).map_err(|e| format!("无法调用系统播放器：{e}"))
    }
}
