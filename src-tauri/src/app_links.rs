//! Links a page in a child webview hands to another app: Zoom's "Launch meeting" (`zoommtg:`),
//! Teams (`msteams:`), Spotify, Figma, an editor's `vscode:`… WebKit loads none of them itself,
//! and `outside::open_outside` only opens web and mail links, so up to Dec 2026 those buttons did
//! nothing anywhere in Forgor.
//!
//! Now the page is asked first, like Chrome does: Rust keeps each request (the webview, the
//! address, the site that asked, the app) under an id it made, and tells Forgor's page only the
//! site, the scheme and the app's name. The page answers with that id (`app_link_answer`), never
//! with an address: plugins share the main webview, so it must never be able to make Rust open
//! something of its own. Requests expire after `EXPIRE`, a webview has one at a time (a newer one
//! replaces it), at most `ASK_LIMIT` per `ASK_WINDOW` per webview (the rest are dropped), and
//! opening has its own small limit. Whether a site may open an app without asking is the page's
//! to remember (the Browser plugin per site, the rest in `settings.appLinksAllowed`): it then
//! answers at once.
//!
//! Schemes that are never handed on: `NEVER` and our own `forgor…`. Web links go to
//! `open_outside` as before; mail links too.

use std::collections::{BTreeMap, VecDeque};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use url::Url;

const EXPIRE: Duration = Duration::from_secs(120);
const ASK_LIMIT: usize = 3;
const ASK_WINDOW: Duration = Duration::from_secs(10);
const OPEN_LIMIT: usize = 3;
const OPEN_WINDOW: Duration = Duration::from_secs(10);
/// "No app opens these" is said once per webview and scheme in this time.
const MISSING_AGAIN: Duration = Duration::from_secs(600);
/// Longer addresses are dropped (an app link is short; nothing to show the person anyway).
const MAX_URL: usize = 4096;
const EVENT: &str = "app-link://event";

/// Schemes that are never handed to another app (pages, files, scripts, Forgor's own insides).
const NEVER: &[&str] = &["file", "javascript", "data", "about", "blob", "vbscript", "filesystem", "view-source", "tauri", "asset", "ipc", "http", "https"];

#[derive(Debug, PartialEq)]
pub(crate) enum Kind {
    /// http / https: the default browser (`open_outside`).
    Web,
    /// mailto: the mail app (`open_outside`), as before.
    Mail,
    /// Never opened.
    Never,
    /// Another app's link: asked first.
    App(String),
}

pub(crate) fn classify(url: &Url) -> Kind {
    let scheme = url.scheme().to_ascii_lowercase();
    match scheme.as_str() {
        "http" | "https" => Kind::Web,
        "mailto" => Kind::Mail,
        s if NEVER.contains(&s) || s.starts_with("forgor") => Kind::Never,
        _ if url.as_str().len() > MAX_URL => Kind::Never,
        _ => Kind::App(scheme),
    }
}

/// A site as the Browser plugin names it: the host, with the port when it has one.
pub(crate) fn site_of(url: &Url) -> String {
    match (url.host_str(), url.port()) {
        (Some(host), Some(port)) => format!("{host}:{port}"),
        (Some(host), None) => host.to_string(),
        _ => String::new(),
    }
}

/// What Forgor's page is told (never the address).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Ask {
    pub id: u64,
    /// The webview that asked (`slack`, `gmail`, `browser-<tab>`, a pop-up's label…).
    pub from: String,
    /// A browser tab's id: the Browser plugin asks in that tab's bar.
    pub tab: Option<String>,
    /// The page's site ("" when it has none, like a blank pop-up).
    pub site: String,
    pub scheme: String,
    /// The app's name (the scheme when it isn't known).
    pub app: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Event {
    Ask { ask: Ask },
    /// No app on this computer opens `scheme` links.
    Missing { from: String, tab: Option<String>, site: String, scheme: String },
}

struct Pending {
    ask: Ask,
    url: Url,
    at: Instant,
}

#[derive(Default)]
struct Store {
    next: u64,
    pending: BTreeMap<u64, Pending>,
    /// When each webview (or tab) last asked.
    asked: BTreeMap<String, VecDeque<Instant>>,
    missing: BTreeMap<(String, String), Instant>,
    opened: VecDeque<Instant>,
}

/// The key one webview's requests count under: its tab, else its label.
fn source(ask: &Ask) -> String {
    ask.tab.as_ref().map(|t| format!("tab:{t}")).unwrap_or_else(|| ask.from.clone())
}

impl Store {
    fn expire(&mut self, now: Instant) {
        self.pending.retain(|_, p| now.duration_since(p.at) < EXPIRE);
        for times in self.asked.values_mut() {
            while times.front().is_some_and(|t| now.duration_since(*t) >= ASK_WINDOW) {
                times.pop_front();
            }
        }
        self.asked.retain(|_, t| !t.is_empty());
        self.missing.retain(|_, t| now.duration_since(*t) < MISSING_AGAIN);
    }

    /// Counts a request from `key`; false when it asked too often just now.
    fn count(&mut self, key: &str, now: Instant) -> bool {
        self.expire(now);
        let times = self.asked.entry(key.to_string()).or_default();
        if times.len() >= ASK_LIMIT {
            return false;
        }
        times.push_back(now);
        true
    }

    /// Keeps a request; its id, or None when its webview asked too often just now.
    /// An older request of the same webview is dropped (one at a time).
    fn issue(&mut self, mut ask: Ask, url: Url, now: Instant) -> Option<Ask> {
        let key = source(&ask);
        if !self.count(&key, now) {
            return None;
        }
        self.pending.retain(|_, p| source(&p.ask) != key);
        self.next += 1;
        ask.id = self.next;
        self.pending.insert(ask.id, Pending { ask: ask.clone(), url, at: now });
        Some(ask)
    }

    /// The request's address, once (None: unknown, answered, replaced or expired).
    fn take(&mut self, id: u64, now: Instant) -> Option<Url> {
        self.expire(now);
        self.pending.remove(&id).map(|p| p.url)
    }

    fn list(&mut self, now: Instant) -> Vec<Ask> {
        self.expire(now);
        self.pending.values().map(|p| p.ask.clone()).collect()
    }

    /// Whether "no app opens these" should be said (once per webview and scheme for a while).
    fn say_missing(&mut self, key: &str, scheme: &str, now: Instant) -> bool {
        self.expire(now);
        if !self.count(key, now) {
            return false;
        }
        let k = (key.to_string(), scheme.to_string());
        if self.missing.contains_key(&k) {
            return false;
        }
        self.missing.insert(k, now);
        true
    }

    fn may_open(&mut self, now: Instant) -> bool {
        while self.opened.front().is_some_and(|t| now.duration_since(*t) >= OPEN_WINDOW) {
            self.opened.pop_front();
        }
        if self.opened.len() >= OPEN_LIMIT {
            return false;
        }
        self.opened.push_back(now);
        true
    }

    /// A closed tab's or webview's request goes with it.
    fn forget(&mut self, key: &str) {
        self.pending.retain(|_, p| source(&p.ask) != key);
    }
}

static STORE: Mutex<Option<Store>> = Mutex::new(None);

fn with_store<T>(f: impl FnOnce(&mut Store) -> T) -> T {
    let mut store = STORE.lock().unwrap_or_else(|e| e.into_inner());
    f(store.get_or_insert_with(Store::default))
}

/// What a child webview does with an address it won't load itself: web and mail links go to
/// the default browser / mail app as before (`open_outside`), another app's link is asked about
/// first, anything else is dropped. `from` is the asking webview's label, `tab` a browser tab's id.
pub(crate) fn elsewhere(app: &AppHandle, from: &str, tab: Option<&str>, url: &Url) {
    match classify(url) {
        Kind::Web | Kind::Mail => crate::outside::open_outside(app, url),
        Kind::Never => {}
        Kind::App(scheme) => {
            let (app, from, tab, url) = (app.clone(), from.to_string(), tab.map(String::from), url.clone());
            // Off the thread that runs the navigation callbacks: reading the page's address waits for it.
            std::thread::spawn(move || ask(&app, from, tab, url, scheme));
        }
    }
}

fn ask(app: &AppHandle, from: String, tab: Option<String>, url: Url, scheme: String) {
    let site = app.get_webview(&from).and_then(|view| crate::windows::url_of(&view)).map(|u| site_of(&u)).unwrap_or_default();
    let now = Instant::now();
    let Some(name) = handler::app_name(&url) else {
        let key = tab.as_ref().map(|t| format!("tab:{t}")).unwrap_or_else(|| from.clone());
        if with_store(|s| s.say_missing(&key, &scheme, now)) {
            eprintln!("[app links] no app opens {scheme}: links");
            let _ = app.emit_to("main", EVENT, Event::Missing { from, tab, site, scheme });
        }
        return;
    };
    let ask = Ask { id: 0, from, tab, site, scheme, app: name };
    match with_store(|s| s.issue(ask, url, now)) {
        Some(ask) => {
            let _ = app.emit_to("main", EVENT, Event::Ask { ask });
        }
        None => eprintln!("[app links] a page asked to open apps too often: dropped"),
    }
}

/// A browser tab closed: its question goes too.
pub(crate) fn forget_tab(tab: &str) {
    with_store(|s| s.forget(&format!("tab:{tab}")));
}

fn main_only(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() == "main" { Ok(()) } else { Err("Not allowed here.".into()) }
}

/// The person's answer to request `id` (Open or Cancel). "Always allow" is kept by the page,
/// which answers later requests from that site at once.
#[tauri::command]
pub fn app_link_answer(app: AppHandle, webview: tauri::Webview, id: u64, open: bool) -> Result<(), String> {
    main_only(&webview)?;
    let now = Instant::now();
    let url = with_store(|s| s.take(id, now)).ok_or("That request is no longer waiting.")?;
    if !open {
        return Ok(());
    }
    if !with_store(|s| s.may_open(now)) {
        return Err("Too many apps opened just now.".into());
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener().open_url(url.as_str(), None::<&str>).map_err(|e| e.to_string())
}

/// Requests still waiting (after Forgor's page loaded again).
#[tauri::command]
pub fn app_link_pending(webview: tauri::Webview) -> Result<Vec<Ask>, String> {
    main_only(&webview)?;
    Ok(with_store(|s| s.list(Instant::now())))
}

mod handler {
    use url::Url;

    /// The name of the app that opens `url` (None: none on this computer, or Forgor itself).
    #[cfg(target_os = "macos")]
    pub fn app_name(url: &Url) -> Option<String> {
        use objc2_app_kit::NSWorkspace;
        use objc2_foundation::{NSString, NSURL};
        let link = NSURL::URLWithString(&NSString::from_str(url.as_str()))?;
        let app = NSWorkspace::sharedWorkspace().URLForApplicationToOpenURL(&link)?;
        let path = std::path::PathBuf::from(app.path()?.to_string());
        if crate::default_browser::is_self_app(&path) {
            return None;
        }
        let name = path.file_stem()?.to_string_lossy().into_owned();
        Some(if name.is_empty() { url.scheme().to_string() } else { name })
    }

    /// Elsewhere there's no asking the system cheaply: the scheme stands for the app (untested).
    #[cfg(not(target_os = "macos"))]
    pub fn app_name(url: &Url) -> Option<String> {
        Some(url.scheme().to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    fn ask(from: &str, tab: Option<&str>) -> Ask {
        Ask { id: 0, from: from.into(), tab: tab.map(String::from), site: "zoom.us".into(), scheme: "zoommtg".into(), app: "zoom.us".into() }
    }

    #[test]
    fn schemes_are_classified() {
        assert_eq!(classify(&u("https://example.com/")), Kind::Web);
        assert_eq!(classify(&u("http://localhost:3000/")), Kind::Web);
        assert_eq!(classify(&u("mailto:a@b.c")), Kind::Mail);
        assert_eq!(classify(&u("zoommtg://zoom.us/join?confno=1")), Kind::App("zoommtg".into()));
        assert_eq!(classify(&u("msteams:/l/meetup-join/x")), Kind::App("msteams".into()));
        assert_eq!(classify(&u("spotify:track:1")), Kind::App("spotify".into()));
        assert_eq!(classify(&u("vscode://file/a")), Kind::App("vscode".into()));
        assert_eq!(classify(&u("Slack://open")), Kind::App("slack".into()));
        for never in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,x",
            "about:blank",
            "blob:https://a.b/1",
            "vbscript:x",
            "filesystem:https://a.b/x",
            "view-source:https://a.b",
            "forgor-browser://open?id=1",
            "forgor-link://open",
            "forgorsnap://localhost/x",
            "tauri://localhost",
            "asset://localhost/x",
            "ipc://localhost/x",
        ] {
            assert_eq!(classify(&u(never)), Kind::Never, "{never}");
        }
        let long = format!("zoommtg://x/{}", "a".repeat(MAX_URL));
        assert_eq!(classify(&u(&long)), Kind::Never);
    }

    #[test]
    fn sites_have_their_port() {
        assert_eq!(site_of(&u("https://zoom.us/j/1")), "zoom.us");
        assert_eq!(site_of(&u("http://localhost:3000/")), "localhost:3000");
        assert_eq!(site_of(&u("about:blank")), "");
    }

    #[test]
    fn a_request_is_answered_once() {
        let mut s = Store::default();
        let t = Instant::now();
        let a = s.issue(ask("browser-x", Some("x")), u("zoommtg://a"), t).unwrap();
        assert_eq!(s.list(t), vec![a.clone()]);
        assert_eq!(s.take(a.id, t), Some(u("zoommtg://a")));
        assert_eq!(s.take(a.id, t), None);
        assert_eq!(s.take(999, t), None);
    }

    #[test]
    fn requests_expire() {
        let mut s = Store::default();
        let t = Instant::now();
        let a = s.issue(ask("slack", None), u("zoommtg://a"), t).unwrap();
        assert_eq!(s.take(a.id, t + EXPIRE), None);
        assert!(s.list(t + EXPIRE).is_empty());
    }

    #[test]
    fn a_newer_request_replaces_the_older() {
        let mut s = Store::default();
        let t = Instant::now();
        let a = s.issue(ask("browser-x", Some("x")), u("zoommtg://a"), t).unwrap();
        let other = s.issue(ask("slack", None), u("zoommtg://c"), t).unwrap();
        let b = s.issue(ask("browser-x", Some("x")), u("zoommtg://b"), t).unwrap();
        assert_ne!(a.id, b.id);
        assert_eq!(s.take(a.id, t), None);
        assert_eq!(s.take(b.id, t), Some(u("zoommtg://b")));
        assert_eq!(s.take(other.id, t), Some(u("zoommtg://c")));
        // A pop-up of a tab counts as that tab.
        let c = s.issue(ask("browser-pop-up-1", Some("y")), u("zoommtg://c"), t).unwrap();
        s.issue(ask("browser-y", Some("y")), u("zoommtg://d"), t).unwrap();
        assert_eq!(s.take(c.id, t), None);
    }

    #[test]
    fn requests_are_rate_limited_per_webview() {
        let mut s = Store::default();
        let t = Instant::now();
        let n = (0..10u64).filter(|i| s.issue(ask("browser-x", Some("x")), u("zoommtg://a"), t + Duration::from_millis(*i)).is_some()).count();
        assert_eq!(n, ASK_LIMIT);
        // Another webview isn't held back by it.
        assert!(s.issue(ask("slack", None), u("zoommtg://a"), t).is_some());
        // Later it may ask again.
        assert!(s.issue(ask("browser-x", Some("x")), u("zoommtg://a"), t + ASK_WINDOW).is_some());
    }

    #[test]
    fn opening_is_rate_limited() {
        let mut s = Store::default();
        let t = Instant::now();
        let n = (0..10u64).filter(|i| s.may_open(t + Duration::from_millis(*i))).count();
        assert_eq!(n, OPEN_LIMIT);
        assert!(s.may_open(t + OPEN_WINDOW + Duration::from_millis(10)));
    }

    #[test]
    fn a_missing_app_is_said_once_in_a_while() {
        let mut s = Store::default();
        let t = Instant::now();
        assert!(s.say_missing("slack", "zoommtg", t));
        assert!(!s.say_missing("slack", "zoommtg", t + Duration::from_secs(20)));
        assert!(s.say_missing("slack", "msteams", t + Duration::from_secs(20)));
        assert!(s.say_missing("slack", "zoommtg", t + MISSING_AGAIN + Duration::from_secs(20)));
    }

    #[test]
    fn a_closed_tab_forgets_its_request() {
        let mut s = Store::default();
        let t = Instant::now();
        let a = s.issue(ask("browser-x", Some("x")), u("zoommtg://a"), t).unwrap();
        s.forget("tab:x");
        assert_eq!(s.take(a.id, t), None);
    }
}
