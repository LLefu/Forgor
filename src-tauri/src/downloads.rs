//! Files downloaded in a child webview (Slack, Gmail, T3 Code, the HubSpot tab).
//! wry saves them in Downloads (adding " (1)" when the name is taken); without a
//! handler WebKit cancels every download. The page is told when one starts,
//! finishes or fails (`download://event`) and shows a notice; "Show in Finder"
//! asks Rust by id, so the page never names a path to reveal.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use serde::Serialize;
use tauri::webview::DownloadEvent;
use tauri::{AppHandle, Emitter, Webview};
use tauri_plugin_opener::OpenerExt;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    id: u64,
    /// The plugin page it came from: "Slack", "Gmail", "T3 Code", "Hubspot".
    source: &'static str,
    name: String,
    /// started | done | failed
    state: &'static str,
}

static NEXT: AtomicU64 = AtomicU64::new(1);
/// Downloads under way, by address (the finished event only gives the address back).
/// Also keeps where it was going: on macOS the finished event has no path.
static RUNNING: Mutex<Vec<(String, u64, String, PathBuf)>> = Mutex::new(Vec::new());
/// Finished downloads by id, for "Show in Finder".
static DONE: Mutex<Option<HashMap<u64, PathBuf>>> = Mutex::new(None);

fn file_name(path: &std::path::Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// The webview builder's `on_download` for a child webview.
pub fn handler(app: AppHandle, source: &'static str) -> impl Fn(Webview, DownloadEvent) -> bool + Send + Sync + 'static {
    move |_, event| {
        let emit = |id, name: String, state| {
            let _ = app.emit_to("main", "download://event", Event { id, source, name, state });
        };
        match event {
            DownloadEvent::Requested { url, destination } => {
                let id = NEXT.fetch_add(1, Ordering::Relaxed);
                let name = file_name(destination);
                RUNNING.lock().unwrap().push((url.to_string(), id, name.clone(), destination.clone()));
                emit(id, name, "started");
            }
            DownloadEvent::Finished { url, path, success } => {
                let found = {
                    let mut running = RUNNING.lock().unwrap();
                    running.iter().position(|(u, ..)| *u == url.as_str()).map(|i| running.remove(i))
                };
                let (id, mut name, planned) = match found {
                    Some((_, id, name, dest)) => (id, name, Some(dest)),
                    None => (NEXT.fetch_add(1, Ordering::Relaxed), String::new(), None),
                };
                if let Some(p) = path.as_deref() {
                    name = file_name(p);
                }
                match (success, path.or(planned)) {
                    (true, Some(p)) => {
                        DONE.lock().unwrap().get_or_insert_with(HashMap::new).insert(id, p);
                        emit(id, name, "done");
                    }
                    (true, None) => emit(id, name, "done"),
                    (false, _) => emit(id, name, "failed"),
                }
            }
            _ => {}
        }
        true
    }
}

/// Shows a finished download in Finder / Explorer.
#[tauri::command]
pub fn download_reveal(app: AppHandle, webview: Webview, id: u64) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("Not allowed from this page.".into());
    }
    let path = DONE.lock().unwrap().as_ref().and_then(|m| m.get(&id).cloned()).ok_or("That download isn't known any more.")?;
    if path.exists() {
        return app.opener().reveal_item_in_dir(path).map_err(|e| e.to_string());
    }
    // Saved under another name (" (1)") or moved since: show its folder.
    let dir = path.parent().ok_or("That download isn't there any more.")?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}
