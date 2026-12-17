//! Forgor as the default web browser (macOS).
//!
//! Info.plist declares http/https (and HTML documents), so macOS lists Forgor as a browser;
//! `default_browser_set` asks macOS to make it the default (macOS confirms with the user).
//! Links then arrive as `RunEvent::Opened` (macOS) or as a second instance's arguments
//! (elsewhere): `receive` queues the web addresses, shows the main window and tells the page
//! (`default-browser://incoming`), which takes them (`default_browser_take`) and opens them in
//! Forgor's tabs.
//!
//! Loops: with Forgor as the default, everything Forgor "opens in the browser" comes back here.
//! When the page has no tab for a link (the Browser plugin off, links in Forgor off) it opens it
//! in the browser that was the default before Forgor (`previous`, saved in app data when Forgor
//! became the default; else Safari), never "in the default browser" again
//! (`default_browser_open_elsewhere`).

use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Url, Webview};
use crate::access::only_main;

/// Links waiting for the page (one batch from another app is at most `PER_BATCH`).
static INCOMING: Mutex<Vec<String>> = Mutex::new(Vec::new());
const PER_BATCH: usize = 20;
const MAX_WAITING: usize = 50;
const MAX_URL: usize = 8192;

/// A link from another app that Forgor may open: a web address without a login in it.
fn web_address(raw: &str) -> Option<String> {
    if raw.len() > MAX_URL {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    Some(url.to_string())
}

/// Adds web addresses to the queue (oldest dropped past `MAX_WAITING`); true when any were added.
fn enqueue(queue: &mut Vec<String>, urls: impl IntoIterator<Item = String>) -> bool {
    let new: Vec<String> = urls.into_iter().filter_map(|u| web_address(&u)).take(PER_BATCH).collect();
    if new.is_empty() {
        return false;
    }
    queue.extend(new);
    let over = queue.len().saturating_sub(MAX_WAITING);
    queue.drain(..over);
    true
}

/// Links handed to Forgor by macOS or another instance.
pub(crate) fn receive(app: &AppHandle, urls: impl IntoIterator<Item = String>) {
    let added = enqueue(&mut INCOMING.lock().unwrap_or_else(|e| e.into_inner()), urls);
    if added {
        crate::show_main(app);
        let _ = app.emit_to("main", "default-browser://incoming", ());
    }
}

/// The links waiting for the page.
#[tauri::command]
pub fn default_browser_take(webview: Webview) -> Result<Vec<String>, String> {
    only_main(&webview)?;
    Ok(std::mem::take(&mut *INCOMING.lock().unwrap_or_else(|e| e.into_inner())))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// This system can make Forgor the default (macOS 12+, a bundled app).
    supported: bool,
    is_default: bool,
    /// The name of the browser that was the default before Forgor (where links Forgor has no tab for go).
    previous: Option<String>,
}

fn saved_file(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_data_dir().ok()?.join("default-browser.json"))
}

fn saved_previous(app: &AppHandle) -> Option<PathBuf> {
    let text = std::fs::read_to_string(saved_file(app)?).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    let path = PathBuf::from(v.get("previous")?.as_str()?);
    path.exists().then_some(path)
}

fn save_previous(app: &AppHandle, path: &std::path::Path) {
    let Some(file) = saved_file(app) else { return };
    let _ = std::fs::create_dir_all(file.parent().unwrap_or(&file));
    let _ = std::fs::write(file, serde_json::json!({ "previous": path.to_string_lossy() }).to_string());
}

fn app_name(path: &std::path::Path) -> String {
    path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

#[tauri::command]
pub fn default_browser_status(app: AppHandle, webview: Webview) -> Result<Status, String> {
    only_main(&webview)?;
    Ok(Status { supported: mac::supported(), is_default: is_default(), previous: elsewhere_app(&app).map(|p| app_name(&p)) })
}

/// `app` is Forgor itself (this bundle, or another copy with its bundle id).
#[cfg(target_os = "macos")]
pub(crate) fn is_self_app(app: &std::path::Path) -> bool {
    mac::is_self(app)
}

/// Forgor opens https links on this system.
pub(crate) fn is_default() -> bool {
    mac::is_default()
}

/// The browser to use for links Forgor has no tab for while it is the default itself.
fn elsewhere_app(app: &AppHandle) -> Option<PathBuf> {
    match mac::default_app() {
        Some(current) if !mac::is_self(&current) => Some(current),
        _ => saved_previous(app).or_else(mac::safari),
    }
}

/// Asks macOS to make Forgor the default browser (macOS asks the user to confirm).
#[tauri::command]
pub async fn default_browser_set(app: AppHandle, webview: Webview) -> Result<bool, String> {
    only_main(&webview)?;
    if !mac::supported() {
        return Err("Forgor can only become the default browser as an installed app on macOS 12 or newer.".into());
    }
    if let Some(current) = mac::default_app().filter(|c| !mac::is_self(c)) {
        save_previous(&app, &current);
    }
    for scheme in ["http", "https"] {
        mac::set_default(scheme).await?;
    }
    Ok(is_default())
}

/// Opens a web address in the other browser (never "the default", which may be Forgor). Async: `open` waits for
/// LaunchServices (longer when that browser isn't running yet), and a sync command would wait on the main thread.
#[tauri::command]
pub async fn default_browser_open_elsewhere(app: AppHandle, webview: Webview, url: String) -> Result<(), String> {
    only_main(&webview)?;
    let url = web_address(&url).ok_or("Not a web address.")?;
    if !is_default() {
        use tauri_plugin_opener::OpenerExt;
        return app.opener().open_url(&url, None::<&str>).map_err(|e| e.to_string());
    }
    let target = elsewhere_app(&app).ok_or("No other browser to open it in.")?;
    let open = {
        let target = target.clone();
        move || std::process::Command::new("/usr/bin/open").arg("-a").arg(&target).arg("--").arg(&url).status().is_ok_and(|s| s.success())
    };
    let ok = tauri::async_runtime::spawn_blocking(open).await.unwrap_or(false);
    if ok {
        Ok(())
    } else {
        Err(format!("Couldn't open the link in {}.", app_name(&target)))
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use block2::RcBlock;
    use objc2::msg_send;
    use objc2::runtime::AnyObject;
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSBundle, NSError, NSProcessInfo, NSString, NSURL};
    use std::path::{Path, PathBuf};

    pub fn default_app() -> Option<PathBuf> {
        let probe = NSURL::URLWithString(&NSString::from_str("https://example.com"))?;
        let app = NSWorkspace::sharedWorkspace().URLForApplicationToOpenURL(&probe)?;
        Some(PathBuf::from(app.path()?.to_string()))
    }

    fn own_bundle() -> Option<PathBuf> {
        let path = NSBundle::mainBundle().bundlePath().to_string();
        path.ends_with(".app").then(|| PathBuf::from(path))
    }

    pub fn is_self(app: &Path) -> bool {
        let Some(own) = own_bundle() else { return false };
        let id = |p: &Path| NSBundle::bundleWithPath(&NSString::from_str(&p.to_string_lossy())).and_then(|b| b.bundleIdentifier()).map(|s| s.to_string());
        app == own || (id(app).is_some() && id(app) == id(&own))
    }

    pub fn is_default() -> bool {
        default_app().is_some_and(|a| is_self(&a))
    }

    /// macOS 12+ (NSWorkspace's setDefaultApplication…) and a bundled app (macOS only
    /// accepts an app bundle as a URL handler).
    pub fn supported() -> bool {
        let v = NSProcessInfo::processInfo().operatingSystemVersion();
        v.majorVersion >= 12 && own_bundle().is_some()
    }

    pub fn safari() -> Option<PathBuf> {
        let url = NSWorkspace::sharedWorkspace().URLForApplicationWithBundleIdentifier(&NSString::from_str("com.apple.Safari"))?;
        Some(PathBuf::from(url.path()?.to_string()))
    }

    pub async fn set_default(scheme: &str) -> Result<(), String> {
        let rx = start_set_default(scheme)?;
        rx.await.map_err(|_| "macOS didn't answer.".to_string())?
    }

    /// Starts the change; the block lives only here (it isn't Send, so not across an await).
    fn start_set_default(scheme: &str) -> Result<tokio::sync::oneshot::Receiver<Result<(), String>>, String> {
        let own = own_bundle().ok_or("Forgor isn't running as an installed app.")?;
        let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
        let tx = std::sync::Mutex::new(Some(tx));
        let scheme = scheme.to_string();
        let own = own.to_string_lossy().into_owned();
        let block = RcBlock::new(move |error: *mut NSError| {
            let result = if error.is_null() {
                Ok(())
            } else {
                // SAFETY: NSWorkspace passes a valid NSError or null.
                let e = unsafe { &*error };
                Err(if e.code() == -128 { "Forgor wasn't made the default browser.".to_string() } else { e.localizedDescription().to_string() })
            };
            if let Some(tx) = tx.lock().ok().and_then(|mut t| t.take()) {
                let _ = tx.send(result);
            }
        });
        // SAFETY: NSWorkspace's public setDefaultApplicationAtURL:toOpenURLsWithScheme:completionHandler:
        // (macOS 12+, checked by `supported`); the block is copied by the call.
        unsafe {
            let ws = NSWorkspace::sharedWorkspace();
            let url = NSURL::fileURLWithPath(&NSString::from_str(&own));
            let s = NSString::from_str(&scheme);
            let ws: &AnyObject = &ws;
            let () = msg_send![ws, setDefaultApplicationAtURL: &*url, toOpenURLsWithScheme: &*s, completionHandler: &*block];
        }
        Ok(rx)
    }
}

#[cfg(not(target_os = "macos"))]
mod mac {
    use std::path::{Path, PathBuf};
    pub fn default_app() -> Option<PathBuf> {
        None
    }
    pub fn is_self(_: &Path) -> bool {
        false
    }
    pub fn is_default() -> bool {
        false
    }
    pub fn supported() -> bool {
        false
    }
    pub fn safari() -> Option<PathBuf> {
        None
    }
    pub async fn set_default(_: &str) -> Result<(), String> {
        Err("Not on this system.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_addresses_come_in() {
        assert!(web_address("https://a.example/x?y#z").is_some());
        assert!(web_address("http://localhost:3000/").is_some());
        assert!(web_address("file:///etc/passwd").is_none());
        assert!(web_address("javascript:alert(1)").is_none());
        assert!(web_address("https://user:pw@a.example/").is_none());
        assert!(web_address("--flag").is_none());
    }

    #[test]
    fn the_queue_is_capped() {
        let mut q = Vec::new();
        assert!(!enqueue(&mut q, vec!["file:///x".to_string()]));
        assert!(enqueue(&mut q, (0..100).map(|i| format!("https://a.example/{i}"))));
        assert_eq!(q.len(), PER_BATCH);
        for _ in 0..5 {
            enqueue(&mut q, (0..100).map(|i| format!("https://b.example/{i}")));
        }
        assert_eq!(q.len(), MAX_WAITING);
    }
}
