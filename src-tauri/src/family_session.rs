//! Windows DPAPI 保护家庭设备凭据；令牌从 HttpOnly Cookie 读取，绝不返回给前端。
use std::{fs, path::PathBuf};
use tauri::{AppHandle, Manager};
fn path(app: &AppHandle) -> Result<PathBuf, String> {
    let name = if cfg!(debug_assertions) {
        "family-device-dev.bin"
    } else {
        "family-device.bin"
    };
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join(name))
}
/// 媒体库的独立加密密钥只在原生端解封后交给 sidecar，不进入 WebView。
#[cfg(target_os = "windows")]
pub fn library_key(app: &AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let filename = if cfg!(debug_assertions) {
        "library-key-dev.bin"
    } else {
        "library-key.bin"
    };
    let key_path = dir.join(filename);
    if key_path.exists() {
        let encrypted = fs::read(&key_path).map_err(|e| e.to_string())?;
        return String::from_utf8(crypt(&encrypted, false)?).map_err(|e| e.to_string());
    }
    let key = format!("{}{}", uuid::Uuid::new_v4(), uuid::Uuid::new_v4());
    fs::write(key_path, crypt(key.as_bytes(), true)?).map_err(|e| e.to_string())?;
    Ok(key)
}
#[cfg(target_os = "windows")]
fn crypt(data: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    #[repr(C)]
    struct Blob {
        size: u32,
        data: *mut u8,
    }
    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            input: *const Blob,
            description: *const u16,
            entropy: *const Blob,
            reserved: *mut std::ffi::c_void,
            prompt: *mut std::ffi::c_void,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
        fn CryptUnprotectData(
            input: *const Blob,
            description: *mut *mut u16,
            entropy: *const Blob,
            reserved: *mut std::ffi::c_void,
            prompt: *mut std::ffi::c_void,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(data: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
    }
    let input = Blob {
        size: data.len() as u32,
        data: data.as_ptr() as *mut u8,
    };
    let mut output = Blob {
        size: 0,
        data: std::ptr::null_mut(),
    };
    let result = unsafe {
        if encrypt {
            CryptProtectData(
                &input,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                1,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                1,
                &mut output,
            )
        }
    };
    if result == 0 {
        return Err(format!(
            "无法处理设备安全凭据：{}",
            std::io::Error::last_os_error()
        ));
    }
    let value = unsafe { std::slice::from_raw_parts(output.data, output.size as usize).to_vec() };
    unsafe {
        LocalFree(output.data.cast());
    }
    Ok(value)
}
#[cfg(not(target_os = "windows"))]
fn crypt(_data: &[u8], _encrypt: bool) -> Result<Vec<u8>, String> {
    Err("设备安全凭据当前仅支持 Windows".into())
}
fn valid(token: &str) -> bool {
    (32..=100).contains(&token.len())
        && token
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}
#[tauri::command]
pub async fn desktop_save_family_session(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> Result<(), String> {
    let url = window.url().map_err(|e| e.to_string())?;
    if url.host_str() != Some("127.0.0.1") {
        return Err("仅允许本机桌面会话".into());
    }
    let cookies = window.cookies_for_url(url).map_err(|e| e.to_string())?;
    let token = cookies
        .iter()
        .find(|cookie| cookie.name() == "ltv_device")
        .map(|cookie| cookie.value())
        .ok_or("设备会话不存在")?;
    if !valid(token) {
        return Err("设备会话格式无效".into());
    }
    let file = path(&app)?;
    fs::create_dir_all(file.parent().ok_or("安全存储路径无效")?).map_err(|e| e.to_string())?;
    fs::write(file, crypt(token.as_bytes(), true)?).map_err(|e| e.to_string())
}
#[tauri::command]
pub fn desktop_clear_family_session(app: AppHandle) -> Result<(), String> {
    let file = path(&app)?;
    if file.exists() {
        fs::remove_file(file).map_err(|e| e.to_string())?;
    }
    Ok(())
}
pub fn restore(app: &AppHandle, window: &tauri::WebviewWindow) -> Result<(), String> {
    let file = path(app)?;
    if !file.exists() {
        return Ok(());
    }
    let token = String::from_utf8(crypt(&fs::read(file).map_err(|e| e.to_string())?, false)?)
        .map_err(|e| e.to_string())?;
    if !valid(&token) {
        return Err("已保存的设备会话格式无效".into());
    }
    let cookie = tauri::webview::Cookie::parse(format!(
        "ltv_device={token}; Domain=127.0.0.1; Path=/; HttpOnly; SameSite=Strict; Max-Age=7776000"
    ))
    .map_err(|e| e.to_string())?;
    window.set_cookie(cookie).map_err(|e| e.to_string())
}
#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::*;
    #[test]
    fn dpapi_round_trip_does_not_store_plaintext() {
        let token = b"family-device-token-for-test-1234567890";
        let encoded = crypt(token, true).unwrap();
        assert!(!encoded.windows(token.len()).any(|window| window == token));
        assert_eq!(crypt(&encoded, false).unwrap(), token);
    }
    #[test]
    fn malformed_token_is_rejected() {
        assert!(!valid("token; Path=/"));
        assert!(!valid("short"));
    }
}
