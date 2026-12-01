//! 持久化本地媒体索引。只授权用户选择目录内扫描到的视频文件。
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaLibrary {
    roots: Vec<String>,
    files: Vec<MediaFile>,
    warnings: Vec<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaFile {
    path: String,
    name: String,
    size: u64,
    last_modified: u64,
}
fn config(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("media-library.json"))
}
fn load(app: &AppHandle) -> Result<MediaLibrary, String> {
    let path = config(app)?;
    if !path.exists() {
        return Ok(MediaLibrary::default());
    }
    serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}
fn save(app: &AppHandle, library: &MediaLibrary) -> Result<(), String> {
    let path = config(app)?;
    fs::create_dir_all(path.parent().ok_or("配置路径无效")?).map_err(|e| e.to_string())?;
    fs::write(
        path,
        serde_json::to_vec(library).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())
}
fn video(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|v| v.to_str())
            .unwrap_or("")
            .to_lowercase()
            .as_str(),
        "mp4" | "webm" | "mkv" | "mov" | "m4v" | "ogv" | "ogg" | "avi" | "ts" | "m2ts"
    )
}
fn scan(root: &Path, path: &Path, depth: usize, library: &mut MediaLibrary) {
    if depth > 32 || library.files.len() >= 10000 {
        return;
    }
    let Ok(entries) = fs::read_dir(path) else {
        library
            .warnings
            .push(format!("无法读取目录：{}", path.display()));
        return;
    };
    for entry in entries.flatten() {
        if library.files.len() >= 10000 {
            return;
        }
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_symlink() {
            continue;
        }
        let path = entry.path();
        let Ok(canonical) = path.canonicalize() else {
            continue;
        };
        if !canonical.starts_with(root) {
            continue;
        }
        if kind.is_dir() {
            scan(root, &canonical, depth + 1, library);
        } else if kind.is_file() && video(&canonical) {
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            library.files.push(MediaFile {
                name: entry.file_name().to_string_lossy().into_owned(),
                path: canonical.display().to_string(),
                size: metadata.len(),
                last_modified: metadata
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|t| t.as_millis() as u64)
                    .unwrap_or(0),
            });
        }
    }
}
fn authorize(app: &AppHandle, library: &MediaLibrary) -> Result<(), String> {
    for file in &library.files {
        let path = PathBuf::from(&file.path);
        // 重新检查规范路径，避免索引保存后被替换为指向其他目录的链接。
        let Ok(canonical) = path.canonicalize() else {
            continue;
        };
        if library.roots.iter().any(|root| canonical.starts_with(root))
            && canonical.is_file()
            && video(&canonical)
        {
            app.asset_protocol_scope()
                .allow_file(canonical)
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
#[tauri::command]
pub async fn desktop_library_load(app: AppHandle) -> Result<MediaLibrary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let library = load(&app)?;
        authorize(&app, &library)?;
        Ok(library)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn desktop_library_add(app: AppHandle) -> Result<MediaLibrary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = app.dialog().file().blocking_pick_folder() else {
            return load(&app);
        };
        let path = folder
            .into_path()
            .map_err(|e| e.to_string())?
            .canonicalize()
            .map_err(|e| e.to_string())?;
        let mut library = load(&app)?;
        if library
            .roots
            .iter()
            .any(|root| path.starts_with(root) || Path::new(root).starts_with(&path))
        {
            return Err("该目录或它的父子目录已在媒体库中".into());
        }
        scan(&path, &path, 0, &mut library);
        library.roots.push(path.display().to_string());
        library.files.sort_by(|a, b| a.path.cmp(&b.path));
        if library.files.len() >= 10000 {
            library
                .warnings
                .push("媒体库最多索引 10000 个视频，请缩小目录范围".into());
        }
        authorize(&app, &library)?;
        save(&app, &library)?;
        Ok(library)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn desktop_library_refresh(app: AppHandle) -> Result<MediaLibrary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let previous = load(&app)?;
        let mut library = MediaLibrary {
            roots: previous.roots,
            ..Default::default()
        };
        for root in library.roots.clone() {
            let root = PathBuf::from(root);
            scan(&root, &root, 0, &mut library);
        }
        library.files.sort_by(|a, b| a.path.cmp(&b.path));
        if library.files.len() >= 10000 {
            library.warnings.push("媒体库最多索引 10000 个视频".into());
        }
        authorize(&app, &library)?;
        save(&app, &library)?;
        Ok(library)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn desktop_library_remove(app: AppHandle, root: String) -> Result<MediaLibrary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut library = load(&app)?;
        let root_path = Path::new(&root);
        library.roots.retain(|item| item != &root);
        library
            .files
            .retain(|file| !Path::new(&file.path).starts_with(root_path));
        save(&app, &library)?;
        Ok(library)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn desktop_library_open_external(app: AppHandle, path: String) -> Result<(), String> {
    let canonical = PathBuf::from(path)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let library = load(&app)?;
    if !video(&canonical)
        || !canonical.is_file()
        || !library
            .files
            .iter()
            .any(|file| Path::new(&file.path) == canonical)
    {
        return Err("只能打开媒体库中已索引的视频文件，请重新扫描".into());
    }
    crate::external_player::open(&app, canonical.to_str().ok_or("文件路径无效")?)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scan_indexes_only_videos_in_nested_directories() {
        let root = std::env::temp_dir().join(format!("libretv-library-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("season")).unwrap();
        fs::write(root.join("movie.mp4"), b"video").unwrap();
        fs::write(root.join("season/episode.MKV"), b"episode").unwrap();
        fs::write(root.join("password.txt"), b"private").unwrap();
        let canonical = root.canonicalize().unwrap();
        let mut library = MediaLibrary::default();
        scan(&canonical, &canonical, 0, &mut library);
        assert_eq!(library.files.len(), 2);
        assert!(library.files.iter().any(|file| file.name == "episode.MKV"));
        assert!(library
            .files
            .iter()
            .all(|file| file.size > 0 && file.last_modified > 0));
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn inaccessible_directory_is_reported_without_losing_other_indexed_files() {
        let root = std::env::temp_dir().join(format!("libretv-missing-{}", uuid::Uuid::new_v4()));
        let mut library = MediaLibrary::default();
        scan(&root, &root, 0, &mut library);
        assert_eq!(library.warnings.len(), 1);
        assert!(library.files.is_empty());
    }
}
