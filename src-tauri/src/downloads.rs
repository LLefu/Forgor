//! Files downloaded in a child webview (browser tabs, Slack, Gmail, T3 Code, the HubSpot tab…).
//! wry saves them in Downloads (adding " (1)" when the name is taken); without a
//! handler WebKit cancels every download. Every download is kept in a list
//! (`<app data>/downloads.json`, newest `KEEP`), shown by the browser's downloads
//! popout and page; the page is told when one starts, finishes or fails
//! (`download://event`). Paths stay here: the page gets each download without
//! its path, and opening / "Show in Finder" ask by id, so the page never names a file.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::webview::DownloadEvent;
use tauri::{AppHandle, Emitter, Manager, Webview};
use tauri_plugin_opener::OpenerExt;

/// How many downloads the list keeps.
const KEEP: usize = 300;
const FILE: &str = "downloads.json";

/// started | done | failed
#[derive(Clone, Serialize, Deserialize)]
struct Record {
    id: u64,
    /// Where it came from: "Browser", "Slack", "Gmail", "T3 Code", "Hubspot"…
    source: String,
    name: String,
    /// The address it was downloaded from.
    url: String,
    /// When it started (ms since 1970).
    at: u64,
    state: String,
    /// Bytes, once it's done.
    #[serde(default)]
    size: Option<u64>,
    /// Where it's saved (or going). Never sent to the page.
    path: Option<PathBuf>,
}

/// A download as the page sees it: no path.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Download {
    id: u64,
    source: String,
    name: String,
    url: String,
    at: u64,
    state: String,
    size: Option<u64>,
    /// The file is still where it was saved (false: deleted or moved since).
    exists: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    id: u64,
    source: String,
    name: String,
    /// started | done | failed
    state: String,
    /// The browser tab it was downloaded in (its id), for the toolbar's popout.
    tab: Option<String>,
    download: Download,
}

static LIST: Mutex<Option<Vec<Record>>> = Mutex::new(None);

fn file_of(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join(FILE))
}

/// The list, read from disk the first time. Downloads that were still going when Forgor quit failed.
fn with_list<T>(app: &AppHandle, f: impl FnOnce(&mut Vec<Record>) -> T) -> T {
    let mut guard = LIST.lock().unwrap_or_else(|e| e.into_inner());
    let list = guard.get_or_insert_with(|| {
        let mut list: Vec<Record> = file_of(app).and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        for r in list.iter_mut().filter(|r| r.state == "started") {
            r.state = "failed".into();
        }
        list
    });
    f(list)
}

fn save(app: &AppHandle) {
    let Some(path) = file_of(app) else { return };
    let json = with_list(app, |list| serde_json::to_vec(list).ok());
    if let Some(json) = json {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(path, json);
    }
}

fn file_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn shown(r: &Record) -> Download {
    let exists = r.state == "done" && r.path.as_ref().is_some_and(|p| p.exists());
    Download { id: r.id, source: r.source.clone(), name: r.name.clone(), url: r.url.clone(), at: r.at, state: r.state.clone(), size: r.size, exists }
}

/// The webview builder's `on_download` for a child webview.
pub fn handler(app: AppHandle, source: &'static str) -> impl Fn(Webview, DownloadEvent) -> bool + Send + Sync + 'static {
    move |webview, event| {
        // A browser tab's webview is `browser-<tab id>`.
        let tab = webview.label().strip_prefix("browser-").map(str::to_string);
        let emit = |r: &Record| {
            let _ = app.emit_to("main", "download://event", Event { id: r.id, source: r.source.clone(), name: r.name.clone(), state: r.state.clone(), tab: tab.clone(), download: shown(r) });
        };
        match event {
            DownloadEvent::Requested { url, destination } => {
                let record = with_list(&app, |list| {
                    let id = list.iter().map(|r| r.id).max().unwrap_or(0) + 1;
                    let r = Record { id, source: source.into(), name: file_name(destination), url: url.to_string(), at: now_ms(), state: "started".into(), size: None, path: Some(destination.clone()) };
                    list.push(r.clone());
                    let over = list.len().saturating_sub(KEEP);
                    list.drain(..over);
                    r
                });
                save(&app);
                emit(&record);
            }
            DownloadEvent::Finished { url, path, success } => {
                let record = with_list(&app, |list| {
                    // The newest one still going from that address (the finished event only gives the address back;
                    // on macOS it has no path either).
                    let i = list.iter().rposition(|r| r.state == "started" && r.url == url.as_str());
                    let r = match i {
                        Some(i) => &mut list[i],
                        None => {
                            let id = list.iter().map(|r| r.id).max().unwrap_or(0) + 1;
                            list.push(Record { id, source: source.into(), name: String::new(), url: url.to_string(), at: now_ms(), state: "started".into(), size: None, path: None });
                            list.last_mut().expect("just pushed")
                        }
                    };
                    if let Some(p) = path {
                        r.name = file_name(&p);
                        r.path = Some(p);
                    }
                    r.state = if success { "done" } else { "failed" }.into();
                    r.size = if success { r.path.as_ref().and_then(|p| std::fs::metadata(p).ok()).map(|m| m.len()) } else { None };
                    r.clone()
                });
                save(&app);
                emit(&record);
            }
            _ => {}
        }
        true
    }
}

/// A file a page hands over whole (WebKit's PDF viewer's download button): saved in Downloads
/// under a free name, then listed like any other download. `tab` = a browser tab's id.
pub fn save_data(app: &AppHandle, source: &str, tab: Option<String>, suggested: &str, url: &str, data: Vec<u8>) {
    let app = app.clone();
    let (source, suggested, url) = (source.to_string(), suggested.to_string(), url.to_string());
    std::thread::spawn(move || {
        let emit = |r: &Record| {
            let _ = app.emit_to("main", "download://event", Event { id: r.id, source: r.source.clone(), name: r.name.clone(), state: r.state.clone(), tab: tab.clone(), download: shown(r) });
        };
        let path = app.path().download_dir().ok().map(|dir| free_path(&dir, &safe_name(&suggested)));
        let record = with_list(&app, |list| {
            let id = list.iter().map(|r| r.id).max().unwrap_or(0) + 1;
            let name = path.as_deref().map(file_name).unwrap_or_else(|| safe_name(&suggested));
            let r = Record { id, source: source.clone(), name, url: url.clone(), at: now_ms(), state: "started".into(), size: None, path: path.clone() };
            list.push(r.clone());
            let over = list.len().saturating_sub(KEEP);
            list.drain(..over);
            r
        });
        emit(&record);
        let ok = path.as_ref().is_some_and(|p| std::fs::write(p, &data).is_ok());
        let record = with_list(&app, |list| {
            let r = list.iter_mut().find(|r| r.id == record.id)?;
            r.state = if ok { "done" } else { "failed" }.into();
            r.size = ok.then_some(data.len() as u64);
            Some(r.clone())
        });
        save(&app);
        if let Some(r) = record {
            emit(&r);
        }
    });
}

/// A page's suggested file name, made safe to save: no folders, no hidden files.
fn safe_name(suggested: &str) -> String {
    let name: String = suggested.rsplit(['/', '\\']).next().unwrap_or("").chars().map(|c| if c == ':' || c.is_control() { '-' } else { c }).collect();
    let name = name.trim().trim_start_matches('.').trim().to_string();
    if name.is_empty() { "download".into() } else { name.chars().take(200).collect() }
}

/// `dir/name`, or `name (1)`, `name (2)`… when that's taken.
fn free_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (name.to_string(), String::new()),
    };
    (1..1000).map(|n| dir.join(format!("{stem} ({n}){ext}"))).find(|p| !p.exists()).unwrap_or(first)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_made_safe() {
        assert_eq!(safe_name("report.pdf"), "report.pdf");
        assert_eq!(safe_name("../../etc/passwd"), "passwd");
        assert_eq!(safe_name(".hidden"), "hidden");
        assert_eq!(safe_name("a:b.pdf"), "a-b.pdf");
        assert_eq!(safe_name(""), "download");
        assert_eq!(safe_name("dir/"), "download");
    }

    #[test]
    fn only_some_kinds_show_in_a_tab() {
        for ok in ["a.pdf", "b.PNG", "c.mp4", "d.txt"] {
            assert!(viewable_kind(Path::new(ok)), "{ok}");
        }
        for bad in ["a.html", "b.svg", "c.xml", "d.app", "e", "f.command"] {
            assert!(!viewable_kind(Path::new(bad)), "{bad}");
        }
    }

    #[test]
    fn taken_names_get_a_number() {
        let dir = std::env::temp_dir().join(format!("forgor-dl-{}", now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(free_path(&dir, "a.pdf"), dir.join("a.pdf"));
        std::fs::write(dir.join("a.pdf"), b"x").unwrap();
        assert_eq!(free_path(&dir, "a.pdf"), dir.join("a (1).pdf"));
        std::fs::write(dir.join("a (1).pdf"), b"x").unwrap();
        assert_eq!(free_path(&dir, "a.pdf"), dir.join("a (2).pdf"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// Kinds a browser tab shows itself (Chrome opens these in a tab): never HTML, SVG or XML,
/// which would run as a page with the right to read files next to them.
const VIEWABLE: &[&str] = &["pdf", "png", "jpg", "jpeg", "gif", "webp", "avif", "heic", "txt", "mp4", "m4v", "mov", "webm", "mp3", "m4a", "wav", "ogg"];

fn viewable_kind(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| VIEWABLE.contains(&e.to_ascii_lowercase().as_str()))
}

/// A file a browser tab may load: a finished download from the list that is still there and
/// a kind it can show. Every other `file:` address is refused (pages and plugins can't name one).
pub fn viewable(app: &AppHandle, path: &Path) -> bool {
    viewable_kind(path) && path.is_file() && with_list(app, |list| list.iter().any(|r| r.state == "done" && r.path.as_deref() == Some(path)))
}

fn main_only(webview: &Webview) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("Not allowed from this page.".into());
    }
    Ok(())
}

fn path_of(app: &AppHandle, id: u64) -> Result<PathBuf, String> {
    with_list(app, |list| list.iter().find(|r| r.id == id).and_then(|r| r.path.clone())).ok_or_else(|| "That download isn't known any more.".to_string())
}

/// Every download in the list, newest first.
#[tauri::command]
pub fn downloads_list(app: AppHandle, webview: Webview) -> Result<Vec<Download>, String> {
    main_only(&webview)?;
    Ok(with_list(&app, |list| list.iter().rev().map(shown).collect()))
}

/// Shows a finished download in Finder / Explorer.
#[tauri::command]
pub fn download_reveal(app: AppHandle, webview: Webview, id: u64) -> Result<(), String> {
    main_only(&webview)?;
    let path = path_of(&app, id)?;
    if path.exists() {
        return app.opener().reveal_item_in_dir(path).map_err(|e| e.to_string());
    }
    // Saved under another name (" (1)") or moved since: show its folder.
    let dir = path.parent().ok_or("That download isn't there any more.")?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// Opens a finished download with its default app. Never a program or script (plugins share the page
/// and could otherwise run anything a page got downloaded): those are shown in Finder instead.
#[tauri::command]
pub fn download_open(app: AppHandle, webview: Webview, id: u64) -> Result<(), String> {
    main_only(&webview)?;
    let path = path_of(&app, id)?;
    let meta = std::fs::metadata(&path).map_err(|_| "That file isn't there any more (deleted or moved).".to_string())?;
    if meta.is_dir() || crate::access::is_program(&path) {
        return app.opener().reveal_item_in_dir(path).map_err(|e| e.to_string());
    }
    app.opener().open_path(path.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// The `file:` address of a finished download a browser tab can show (a PDF, a picture…), else None
/// (it opens in its own app).
#[tauri::command]
pub fn download_file_url(app: AppHandle, webview: Webview, id: u64) -> Result<Option<String>, String> {
    main_only(&webview)?;
    let path = path_of(&app, id)?;
    if !viewable(&app, &path) {
        return Ok(None);
    }
    Ok(url::Url::from_file_path(&path).ok().map(|u| u.to_string()))
}

/// Takes downloads off the list (the files stay): `ids`, or all finished ones when None.
#[tauri::command]
pub fn downloads_forget(app: AppHandle, webview: Webview, ids: Option<Vec<u64>>) -> Result<(), String> {
    main_only(&webview)?;
    with_list(&app, |list| match &ids {
        Some(ids) => list.retain(|r| !ids.contains(&r.id)),
        None => list.retain(|r| r.state == "started"),
    });
    save(&app);
    Ok(())
}
