//! The Browser plugin's import: favourites and history from Chrome, Safari and
//! Zen on this computer.
//!
//! Only places found here can be read (`browser_import_sources` lists them, and
//! `browser_import` takes one of those ids, never a path), and every import is
//! confirmed in a native dialog first: community plugins share the main page,
//! and without that one could read the user's other browsers' history.
//! Passwords and cookies are never read (they're locked in each browser's own
//! keychain item anyway).

use serde::Serialize;
use std::path::{Component, Path, PathBuf};
use tauri::AppHandle;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

/// How far back history is imported.
const HISTORY_DAYS: i64 = 365;
/// At most this many visits per import (newest first).
const MAX_VISITS: i64 = 30_000;
const MAX_URL: usize = 8192;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ImportSource {
    id: String,
    browser: &'static str,
    /// The profile's name ("" when the browser has one profile).
    profile: String,
    /// macOS keeps Safari's files from apps without Full Disk Access.
    needs_access: bool,
    #[serde(skip)]
    dir: PathBuf,
}

#[derive(Serialize, Default)]
pub struct Node {
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    children: Option<Vec<Node>>,
}

#[derive(Serialize)]
pub struct Favourites {
    bar: Vec<Node>,
    other: Vec<Node>,
}

#[derive(Serialize)]
pub struct Visit {
    url: String,
    title: String,
    /// ms since 1970.
    at: i64,
}

#[derive(Serialize)]
pub struct Imported {
    favourites: Option<Favourites>,
    visits: Vec<Visit>,
    /// What couldn't be read (the other part may still have worked).
    problems: Vec<String>,
}

fn home() -> PathBuf {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from).unwrap_or_default()
}

fn env_dir(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).map(PathBuf::from)
}

fn chrome_dir() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        Some(home().join("Library/Application Support/Google/Chrome"))
    } else if cfg!(windows) {
        env_dir("LOCALAPPDATA").map(|d| d.join("Google").join("Chrome").join("User Data"))
    } else {
        Some(home().join(".config/google-chrome"))
    }
}

fn zen_dir() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        Some(home().join("Library/Application Support/zen"))
    } else if cfg!(windows) {
        env_dir("APPDATA").map(|d| d.join("zen"))
    } else {
        Some(home().join(".zen"))
    }
}

/// A path inside `base` from a name read in the browser's own files (no "..", not absolute).
fn inside(base: &Path, rel: &str) -> Option<PathBuf> {
    let rel = Path::new(rel);
    if rel.components().any(|c| !matches!(c, Component::Normal(_))) {
        return None;
    }
    Some(base.join(rel))
}

fn chrome_sources(out: &mut Vec<ImportSource>) {
    let Some(base) = chrome_dir() else { return };
    let mut names: Vec<(String, String)> = Vec::new();
    if let Ok(text) = std::fs::read_to_string(base.join("Local State")) {
        if let Ok(state) = serde_json::from_str::<serde_json::Value>(&text) {
            if let Some(cache) = state.pointer("/profile/info_cache").and_then(|c| c.as_object()) {
                for (dir, info) in cache {
                    names.push((dir.clone(), info.get("name").and_then(|n| n.as_str()).unwrap_or(dir).to_string()));
                }
            }
        }
    }
    if names.is_empty() {
        names.push(("Default".into(), "Default".into()));
    }
    names.sort();
    let found: Vec<(PathBuf, String, String)> = names
        .into_iter()
        .filter_map(|(dir, name)| inside(&base, &dir).map(|p| (p, dir, name)))
        .filter(|(p, _, _)| p.join("Bookmarks").is_file() || p.join("History").is_file())
        .collect();
    let single = found.len() == 1;
    for (dir, id, name) in found {
        out.push(ImportSource { id: format!("chrome:{id}"), browser: "Chrome", profile: if single { String::new() } else { name }, needs_access: false, dir });
    }
}

fn zen_sources(out: &mut Vec<ImportSource>) {
    let Some(base) = zen_dir() else { return };
    let Ok(ini) = std::fs::read_to_string(base.join("profiles.ini")) else { return };
    let mut found: Vec<(PathBuf, String, String)> = Vec::new();
    let mut name = String::new();
    let mut path = String::new();
    let mut relative = true;
    let mut flush = |name: &mut String, path: &mut String, relative: &mut bool| {
        if !path.is_empty() && *relative {
            if let Some(dir) = inside(&base, path) {
                if dir.join("places.sqlite").is_file() {
                    found.push((dir, path.clone(), if name.is_empty() { path.clone() } else { name.clone() }));
                }
            }
        }
        name.clear();
        path.clear();
        *relative = true;
    };
    for line in ini.lines().map(str::trim) {
        if line.starts_with('[') {
            flush(&mut name, &mut path, &mut relative);
        } else if let Some(v) = line.strip_prefix("Name=") {
            name = v.to_string();
        } else if let Some(v) = line.strip_prefix("Path=") {
            path = v.replace('\\', "/");
        } else if let Some(v) = line.strip_prefix("IsRelative=") {
            relative = v == "1";
        }
    }
    flush(&mut name, &mut path, &mut relative);
    found.sort_by(|a, b| a.1.cmp(&b.1));
    found.dedup_by(|a, b| a.0 == b.0);
    let single = found.len() == 1;
    for (dir, id, name) in found {
        out.push(ImportSource { id: format!("zen:{id}"), browser: "Zen", profile: if single { String::new() } else { name }, needs_access: false, dir });
    }
}

fn safari_sources(out: &mut Vec<ImportSource>) {
    if !cfg!(target_os = "macos") {
        return;
    }
    let dir = home().join("Library/Safari");
    let bookmarks = dir.join("Bookmarks.plist");
    let needs_access = match std::fs::File::open(&bookmarks) {
        Ok(_) => false,
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => true,
        // macOS answers "operation not permitted" (EPERM) for protected folders.
        Err(e) if e.raw_os_error() == Some(1) => true,
        Err(_) => return,
    };
    out.push(ImportSource { id: "safari".into(), browser: "Safari", profile: String::new(), needs_access, dir });
}

fn sources() -> Vec<ImportSource> {
    let mut out = Vec::new();
    chrome_sources(&mut out);
    safari_sources(&mut out);
    zen_sources(&mut out);
    out
}

/// The browsers (and their profiles) Forgor can import from on this computer.
#[tauri::command]
pub async fn browser_import_sources() -> Vec<ImportSource> {
    tauri::async_runtime::spawn_blocking(sources).await.unwrap_or_default()
}

/// Opens macOS's Full Disk Access settings (Safari's files need it).
#[tauri::command]
pub fn browser_import_open_access() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles").spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Reads one source's favourites and/or history, after the user said yes in a native dialog.
#[tauri::command]
pub async fn browser_import(app: AppHandle, id: String, favourites: bool, history: bool) -> Result<Imported, String> {
    let source = sources().into_iter().find(|s| s.id == id).ok_or("That browser isn't on this computer (anymore).")?;
    if !favourites && !history {
        return Err("Nothing to import.".into());
    }
    let what = match (favourites, history) {
        (true, true) => "favourites and history",
        (true, false) => "favourites",
        _ => "history",
    };
    let from = if source.profile.is_empty() { source.browser.to_string() } else { format!("{} ({})", source.browser, source.profile) };
    let message = format!("Forgor's browser will read your {what} from {from}. Passwords and cookies aren't imported.");
    let dialog = app.dialog().message(message).title(format!("Import from {from}?")).buttons(MessageDialogButtons::OkCancelCustom("Import".into(), "Cancel".into()));
    let yes = tauri::async_runtime::spawn_blocking(move || dialog.blocking_show()).await.map_err(|e| e.to_string())?;
    if !yes {
        return Err("cancelled".into());
    }
    tauri::async_runtime::spawn_blocking(move || read_source(&source, favourites, history)).await.map_err(|e| e.to_string())
}

fn read_source(source: &ImportSource, favourites: bool, history: bool) -> Imported {
    let mut problems = Vec::new();
    let favs = if favourites {
        let read = match source.browser {
            "Chrome" => chrome_favourites(&source.dir),
            "Safari" => safari_favourites(&source.dir),
            _ => zen_favourites(&source.dir),
        };
        read.map_err(|e| problems.push(format!("Favourites: {e}"))).ok()
    } else {
        None
    };
    let visits = if history {
        let read = match source.browser {
            "Chrome" => chrome_history(&source.dir),
            "Safari" => safari_history(&source.dir),
            _ => zen_history(&source.dir),
        };
        read.unwrap_or_else(|e| {
            problems.push(format!("History: {e}"));
            Vec::new()
        })
    } else {
        Vec::new()
    };
    Imported { favourites: favs, visits, problems }
}

fn explain(e: std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(1) {
        "macOS didn't allow reading it (Full Disk Access).".into()
    } else {
        e.to_string()
    }
}

fn web(url: &str) -> bool {
    (url.starts_with("https://") || url.starts_with("http://")) && url.len() <= MAX_URL
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn since_ms() -> i64 {
    now_ms() - HISTORY_DAYS * 86_400_000
}

/// A copy of a browser's database (with its journal files) to read while the browser has it open.
struct DbCopy {
    dir: PathBuf,
    conn: rusqlite::Connection,
}

impl Drop for DbCopy {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn open_copy(file: &Path) -> Result<DbCopy, String> {
    use std::sync::atomic::{AtomicU32, Ordering};
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = std::env::temp_dir().join(format!("forgor-import-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = file.file_name().ok_or("no file name")?.to_string_lossy().into_owned();
    let main = dir.join(&name);
    if let Err(e) = std::fs::copy(file, &main) {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(explain(e));
    }
    for ext in ["-wal", "-shm", "-journal"] {
        let side = file.with_file_name(format!("{name}{ext}"));
        if side.is_file() {
            let _ = std::fs::copy(&side, dir.join(format!("{name}{ext}")));
        }
    }
    let conn = rusqlite::Connection::open(&main).map_err(|e| {
        let _ = std::fs::remove_dir_all(&dir);
        e.to_string()
    })?;
    Ok(DbCopy { dir, conn })
}

// ------------------------------------------------------------------ Chrome

fn chrome_nodes(v: &serde_json::Value, depth: usize) -> Vec<Node> {
    let Some(children) = v.get("children").and_then(|c| c.as_array()) else { return Vec::new() };
    children
        .iter()
        .filter_map(|c| {
            let title = c.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string();
            match c.get("type").and_then(|t| t.as_str()) {
                Some("url") => c.get("url").and_then(|u| u.as_str()).filter(|u| web(u)).map(|u| Node { title, url: Some(u.to_string()), children: None }),
                Some("folder") if depth < 20 => Some(Node { title, url: None, children: Some(chrome_nodes(c, depth + 1)) }),
                _ => None,
            }
        })
        .collect()
}

fn chrome_favourites(dir: &Path) -> Result<Favourites, String> {
    let text = std::fs::read_to_string(dir.join("Bookmarks")).map_err(explain)?;
    let json: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let roots = json.get("roots").ok_or("no favourites found")?;
    let bar = roots.get("bookmark_bar").map(|r| chrome_nodes(r, 0)).unwrap_or_default();
    let mut other = roots.get("other").map(|r| chrome_nodes(r, 0)).unwrap_or_default();
    if let Some(synced) = roots.get("synced") {
        let nodes = chrome_nodes(synced, 0);
        if !nodes.is_empty() {
            other.push(Node { title: "Mobile".into(), url: None, children: Some(nodes) });
        }
    }
    Ok(Favourites { bar, other })
}

/// Chrome counts µs from 1601.
const CHROME_EPOCH_MS: i64 = 11_644_473_600_000;

fn chrome_history(dir: &Path) -> Result<Vec<Visit>, String> {
    let db = open_copy(&dir.join("History"))?;
    let since = (since_ms() + CHROME_EPOCH_MS) * 1000;
    let mut stmt = db
        .conn
        .prepare("SELECT u.url, COALESCE(u.title, ''), v.visit_time FROM visits v JOIN urls u ON u.id = v.url WHERE v.visit_time > ?1 ORDER BY v.visit_time DESC LIMIT ?2")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params![since, MAX_VISITS], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().filter(|(u, _, _)| web(u)).map(|(url, title, t)| Visit { url, title, at: t / 1000 - CHROME_EPOCH_MS }).collect())
}

// ------------------------------------------------------------------ Zen (Firefox's format)

fn zen_favourites(dir: &Path) -> Result<Favourites, String> {
    let db = open_copy(&dir.join("places.sqlite"))?;
    let mut stmt = db
        .conn
        .prepare("SELECT b.id, b.type, b.parent, COALESCE(b.title, ''), COALESCE(p.url, ''), b.guid FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk ORDER BY b.parent, b.position")
        .map_err(|e| e.to_string())?;
    let rows: Vec<(i64, i64, i64, String, String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
        .map_err(|e| e.to_string())?
        .flatten()
        .collect();
    fn build(rows: &[(i64, i64, i64, String, String, String)], parent: i64, depth: usize) -> Vec<Node> {
        rows.iter()
            .filter(|r| r.2 == parent && r.0 != parent)
            .filter_map(|(id, kind, _, title, url, _)| match kind {
                1 if web(url) => Some(Node { title: title.clone(), url: Some(url.clone()), children: None }),
                2 if depth < 20 => Some(Node { title: title.clone(), url: None, children: Some(build(rows, *id, depth + 1)) }),
                _ => None,
            })
            .collect()
    }
    let root = |guid: &str| rows.iter().find(|r| r.5 == guid).map(|r| r.0);
    let bar = root("toolbar_____").map(|id| build(&rows, id, 0)).unwrap_or_default();
    let mut other = Vec::new();
    for guid in ["menu________", "unfiled_____", "mobile______"] {
        if let Some(id) = root(guid) {
            other.extend(build(&rows, id, 0));
        }
    }
    Ok(Favourites { bar, other })
}

fn zen_history(dir: &Path) -> Result<Vec<Visit>, String> {
    let db = open_copy(&dir.join("places.sqlite"))?;
    let mut stmt = db
        .conn
        .prepare("SELECT p.url, COALESCE(p.title, ''), v.visit_date FROM moz_historyvisits v JOIN moz_places p ON p.id = v.place_id WHERE v.visit_date > ?1 ORDER BY v.visit_date DESC LIMIT ?2")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params![since_ms() * 1000, MAX_VISITS], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().filter(|(u, _, _)| web(u)).map(|(url, title, t)| Visit { url, title, at: t / 1000 }).collect())
}

// ------------------------------------------------------------------ Safari

#[cfg(target_os = "macos")]
fn safari_nodes(v: &plist::Value, depth: usize) -> Vec<Node> {
    let Some(children) = v.as_dictionary().and_then(|d| d.get("Children")).and_then(|c| c.as_array()) else { return Vec::new() };
    children
        .iter()
        .filter_map(|c| {
            let d = c.as_dictionary()?;
            match d.get("WebBookmarkType").and_then(|t| t.as_string())? {
                "WebBookmarkTypeLeaf" => {
                    let url = d.get("URLString").and_then(|u| u.as_string()).filter(|u| web(u))?;
                    let title = d.get("URIDictionary").and_then(|u| u.as_dictionary()).and_then(|u| u.get("title")).and_then(|t| t.as_string()).unwrap_or("");
                    Some(Node { title: title.to_string(), url: Some(url.to_string()), children: None })
                }
                "WebBookmarkTypeList" if depth < 20 => {
                    let title = d.get("Title").and_then(|t| t.as_string()).unwrap_or("").to_string();
                    Some(Node { title, url: None, children: Some(safari_nodes(c, depth + 1)) })
                }
                _ => None,
            }
        })
        .collect()
}

#[cfg(target_os = "macos")]
fn safari_favourites(dir: &Path) -> Result<Favourites, String> {
    let file = std::fs::File::open(dir.join("Bookmarks.plist")).map_err(explain)?;
    let root = plist::Value::from_reader(file).map_err(|e| e.to_string())?;
    let mut bar = Vec::new();
    let mut other = Vec::new();
    for top in safari_nodes(&root, 0) {
        match top.title.as_str() {
            "BookmarksBar" => bar = top.children.unwrap_or_default(),
            "BookmarksMenu" => other.extend(top.children.unwrap_or_default()),
            "com.apple.ReadingList" => {}
            _ => other.push(top),
        }
    }
    Ok(Favourites { bar, other })
}

#[cfg(not(target_os = "macos"))]
fn safari_favourites(_dir: &Path) -> Result<Favourites, String> {
    Err("Safari is only on macOS".into())
}

/// Safari counts seconds from 2001.
const SAFARI_EPOCH_S: f64 = 978_307_200.0;

fn safari_history(dir: &Path) -> Result<Vec<Visit>, String> {
    let db = open_copy(&dir.join("History.db"))?;
    let since = since_ms() as f64 / 1000.0 - SAFARI_EPOCH_S;
    let mut stmt = db
        .conn
        .prepare("SELECT i.url, COALESCE(v.title, ''), v.visit_time FROM history_visits v JOIN history_items i ON i.id = v.history_item WHERE v.visit_time > ?1 ORDER BY v.visit_time DESC LIMIT ?2")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params![since, MAX_VISITS], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, f64>(2)?)))
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().filter(|(u, _, _)| web(u)).map(|(url, title, t)| Visit { url, title, at: ((t + SAFARI_EPOCH_S) * 1000.0) as i64 }).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_from_a_browsers_files_stay_inside_its_folder() {
        let base = Path::new("/base");
        assert_eq!(inside(base, "Profiles/abc.default"), Some(PathBuf::from("/base/Profiles/abc.default")));
        assert_eq!(inside(base, "../etc"), None);
        assert_eq!(inside(base, "/etc"), None);
        assert_eq!(inside(base, "Profiles/../../x"), None);
    }

    #[test]
    fn chrome_favourites_keep_folders_and_only_web_pages() {
        let json: serde_json::Value = serde_json::json!({
            "children": [
                { "type": "url", "name": "GitHub", "url": "https://github.com/" },
                { "type": "url", "name": "Bad", "url": "javascript:alert(1)" },
                { "type": "folder", "name": "Work", "children": [{ "type": "url", "name": "Jira", "url": "https://x.atlassian.net/" }] }
            ]
        });
        let nodes = chrome_nodes(&json, 0);
        assert_eq!(nodes.len(), 2);
        assert_eq!(nodes[0].url.as_deref(), Some("https://github.com/"));
        assert_eq!(nodes[1].children.as_ref().unwrap()[0].title, "Jira");
    }

    #[test]
    fn reads_a_firefox_style_places_database() {
        let dir = std::env::temp_dir().join(format!("forgor-import-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("places.sqlite");
        let _ = std::fs::remove_file(&file);
        {
            let c = rusqlite::Connection::open(&file).unwrap();
            c.execute_batch(
                "CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url TEXT, title TEXT);
                 CREATE TABLE moz_bookmarks (id INTEGER PRIMARY KEY, type INTEGER, fk INTEGER, parent INTEGER, position INTEGER, title TEXT, guid TEXT);
                 CREATE TABLE moz_historyvisits (id INTEGER PRIMARY KEY, place_id INTEGER, visit_date INTEGER);
                 INSERT INTO moz_places VALUES (1, 'https://github.com/', 'GitHub'), (2, 'about:config', 'cfg');
                 INSERT INTO moz_bookmarks VALUES (1, 2, NULL, 0, 0, '', 'root________'), (2, 2, NULL, 1, 0, 'toolbar', 'toolbar_____'),
                   (3, 1, 1, 2, 0, 'GitHub', 'a'), (4, 1, 2, 2, 1, 'cfg', 'b'), (5, 2, NULL, 1, 1, 'menu', 'menu________');",
            )
            .unwrap();
            let now_us = now_ms() * 1000;
            c.execute("INSERT INTO moz_historyvisits (place_id, visit_date) VALUES (1, ?1), (2, ?1), (1, 1)", [now_us]).unwrap();
        }
        let favs = zen_favourites(&dir).unwrap();
        assert_eq!(favs.bar.len(), 1);
        assert_eq!(favs.bar[0].title, "GitHub");
        let visits = zen_history(&dir).unwrap();
        assert_eq!(visits.len(), 1, "about: pages and visits older than a year are left out");
        assert_eq!(visits[0].url, "https://github.com/");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// The browsers on this computer: `cargo test --lib browser_import::tests::real -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn real() {
        for s in sources() {
            let got = read_source(&s, true, true);
            let count = |nodes: &[Node]| -> usize {
                fn c(n: &[Node]) -> usize { n.iter().map(|x| if x.url.is_some() { 1 } else { c(x.children.as_deref().unwrap_or(&[])) }).sum() }
                c(nodes)
            };
            let favs = got.favourites.as_ref().map(|f| (count(&f.bar), count(&f.other)));
            println!("{} {:?} access={} favourites(bar, other)={:?} visits={} problems={:?}", s.id, s.profile, s.needs_access, favs, got.visits.len(), got.problems);
        }
    }
}
