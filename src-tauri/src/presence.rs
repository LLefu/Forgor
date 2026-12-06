//! Whether the user is at the computer and working in Forgor, for the work log
//! (src/app/workLog.ts). Input in child webviews (T3 Code, Slack, Gmail, HubSpot)
//! never reaches the main page, so the page can't tell idle time itself: the
//! system's last-input time covers every app and every webview.

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Presence {
    /// Seconds since the last keyboard/mouse input anywhere on the computer; None where unknown.
    idle_sec: Option<f64>,
    /// One of Forgor's windows is the focused window (its own or a child webview in it).
    focused: bool,
}

#[tauri::command]
pub fn work_presence<R: Runtime>(app: AppHandle<R>) -> Presence {
    let focused = app.windows().values().any(|w| w.is_focused().unwrap_or(false));
    Presence { idle_sec: idle_seconds(), focused }
}

#[cfg(target_os = "macos")]
fn idle_seconds() -> Option<f64> {
    // CoreGraphics: CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, kCGAnyInputEventType).
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event_type: u32) -> f64;
    }
    const COMBINED_SESSION_STATE: i32 = 0;
    const ANY_INPUT_EVENT: u32 = u32::MAX;
    let secs = unsafe { CGEventSourceSecondsSinceLastEventType(COMBINED_SESSION_STATE, ANY_INPUT_EVENT) };
    secs.is_finite().then_some(secs.max(0.0))
}

#[cfg(target_os = "windows")]
fn idle_seconds() -> Option<f64> {
    #[repr(C)]
    struct LastInputInfo {
        cb_size: u32,
        dw_time: u32,
    }
    #[link(name = "user32")]
    extern "system" {
        fn GetLastInputInfo(plii: *mut LastInputInfo) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetTickCount() -> u32;
    }
    let mut info = LastInputInfo { cb_size: std::mem::size_of::<LastInputInfo>() as u32, dw_time: 0 };
    if unsafe { GetLastInputInfo(&mut info) } == 0 {
        return None;
    }
    // Both wrap after ~49 days; the difference stays right across the wrap.
    let ms = unsafe { GetTickCount() }.wrapping_sub(info.dw_time);
    Some(ms as f64 / 1000.0)
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn idle_seconds() -> Option<f64> {
    None
}

#[cfg(test)]
mod tests {
    #[test]
    fn idle_time_is_sane() {
        if let Some(s) = super::idle_seconds() {
            assert!(s >= 0.0 && s < 60.0 * 60.0 * 24.0 * 365.0, "{s}");
        }
    }
}
