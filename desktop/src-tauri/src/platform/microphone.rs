//! Разрешение на микрофон: macOS показывает системный запрос один раз, после отказа ведём в настройки.

use serde::Serialize;

#[derive(Serialize)]
pub struct State {
    pub supported: bool,
    pub access: &'static str,
}

#[cfg(target_os = "macos")]
pub fn state() -> State {
    let access = super::macos::call(serde_json::json!({"command": "microphone_state"}))
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_else(|| "unknown".into());
    State {
        supported: true,
        access: match access.as_str() {
            "authorized" => "authorized",
            "not-determined" => "not-determined",
            "denied" => "denied",
            "restricted" => "restricted",
            _ => "unknown",
        },
    }
}

#[cfg(not(target_os = "macos"))]
pub fn state() -> State {
    #[cfg(target_os = "windows")]
    { return State { supported: true, access: "system" }; }
    #[cfg(not(target_os = "windows"))]
    { State { supported: false, access: "unsupported" } }
}

#[cfg(target_os = "macos")]
pub fn request() -> bool {
    if matches!(state().access, "denied" | "restricted") {
        let _ = std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
            .spawn();
        return false;
    }
    let granted = super::macos::call(serde_json::json!({"command": "microphone_request"}))
        .ok()
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if !granted {
        let _ = std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
            .spawn();
    }
    granted
}

#[cfg(not(target_os = "macos"))]
pub fn request() -> bool {
    #[cfg(target_os = "windows")]
    {
        return std::process::Command::new("cmd")
            .args(["/C", "start", "", "ms-settings:privacy-microphone"])
            .spawn()
            .is_ok();
    }
    #[cfg(not(target_os = "windows"))]
    { false }
}
