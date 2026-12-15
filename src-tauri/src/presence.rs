//! Whether the user is at the computer and working in Forgor, for the work log
//! (src/app/workLog.ts). Input in child webviews (T3 Code, Slack, Gmail, HubSpot)
//! never reaches the main page, so the page can't tell idle time itself: the
//! system's last-input time covers every app and every webview. Also whether
//! the screen is locked, for the Creatures game's running time.

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Presence {
    /// Seconds since the last keyboard/mouse input anywhere on the computer; None where unknown.
    idle_sec: Option<f64>,
    /// One of Forgor's windows is the focused window (its own or a child webview in it).
    focused: bool,
    /// The screen is locked (macOS); None where unknown.
    locked: Option<bool>,
}

#[tauri::command]
pub fn work_presence<R: Runtime>(app: AppHandle<R>) -> Presence {
    let focused = app.windows().values().any(|w| w.is_focused().unwrap_or(false));
    Presence { idle_sec: idle_seconds(), focused, locked: screen_locked() }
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

/// macOS: the login session's `CGSSessionScreenIsLocked` (present and true only while locked).
#[cfg(target_os = "macos")]
fn screen_locked() -> Option<bool> {
    use std::ffi::c_void;
    type CFTypeRef = *const c_void;
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGSessionCopyCurrentDictionary() -> CFTypeRef;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithCString(alloc: CFTypeRef, c_str: *const std::ffi::c_char, encoding: u32) -> CFTypeRef;
        fn CFDictionaryGetValue(dict: CFTypeRef, key: CFTypeRef) -> CFTypeRef;
        fn CFBooleanGetTypeID() -> usize;
        fn CFGetTypeID(cf: CFTypeRef) -> usize;
        fn CFBooleanGetValue(boolean: CFTypeRef) -> u8;
        fn CFRelease(cf: CFTypeRef);
    }
    const UTF8: u32 = 0x0800_0100;
    unsafe {
        let dict = CGSessionCopyCurrentDictionary();
        if dict.is_null() {
            return None; // no window server session (a remote shell)
        }
        let key = CFStringCreateWithCString(std::ptr::null(), c"CGSSessionScreenIsLocked".as_ptr(), UTF8);
        let value = if key.is_null() { std::ptr::null() } else { CFDictionaryGetValue(dict, key) };
        let locked = !value.is_null() && CFGetTypeID(value) == CFBooleanGetTypeID() && CFBooleanGetValue(value) != 0;
        if !key.is_null() {
            CFRelease(key);
        }
        CFRelease(dict);
        Some(locked)
    }
}

#[cfg(not(target_os = "macos"))]
fn screen_locked() -> Option<bool> {
    None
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
    fn lock_state_reads() {
        // Running tests means the screen isn't locked (or there's no session at all).
        assert_ne!(super::screen_locked(), Some(true));
    }

    #[test]
    fn idle_time_is_sane() {
        if let Some(s) = super::idle_seconds() {
            assert!(s >= 0.0 && s < 60.0 * 60.0 * 24.0 * 365.0, "{s}");
        }
    }
}
