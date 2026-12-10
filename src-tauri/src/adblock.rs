//! The Browser's ad and tracker blocker (macOS), built from AdGuard's own work (GPL-3.0):
//!
//! - AdGuard's filter lists (filters.adtidy.org, the Safari builds), downloaded once a day.
//! - AdGuard's SafariConverterLib, in the Swift helper `src-tauri/adblock` (run as a separate
//!   process): it converts each list for WebKit's content blocker (requests and hidden elements,
//!   applied by WebKit itself) and keeps AdGuard's engine for the "advanced" rules: the
//!   scriptlets, scripts and CSS that are looked up per page and frame (YouTube's video ads are
//!   removed by scriptlets).
//! - Those are added to the page as a user script while WebKit decides on the navigation
//!   (`before_navigation`, from browser_page.rs's delegate), so they run before the page's own
//!   scripts and no Content-Security-Policy stops them. AdGuard's Safari extension can only add
//!   them as <script> tags, which a strict page refuses.
//!
//! The page never talks to any of this. Settings come from Forgor's main page
//! (`browser_adblock_set`): on/off, which lists, sites where it's off.

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::sync::Mutex;
use tauri::{AppHandle, Webview};

/// AdGuard's lists Forgor offers: (filter id, name).
pub const LISTS: &[(u32, &str)] = &[(2, "AdGuard Base"), (3, "AdGuard Tracking Protection"), (8, "AdGuard Dutch"), (18, "AdGuard Cookie Notices"), (14, "AdGuard Annoyances")];

/// How old a list may get before it's downloaded again.
const MAX_AGE: std::time::Duration = std::time::Duration::from_secs(24 * 60 * 60);

#[derive(Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub on: bool,
    pub lists: Vec<u32>,
    /// Sites (host names) where blocking is off.
    pub allowed: Vec<String>,
}

#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// Whether this computer can block at all (macOS).
    pub supported: bool,
    /// "off" | "updating" | "ready" | "error"
    pub state: String,
    /// When the lists were last downloaded (ms since 1970).
    pub updated_at: Option<f64>,
    /// Rules WebKit applies, and rules looked up per page.
    pub rules: u64,
    pub advanced: u64,
    pub error: Option<String>,
}

static SETTINGS: Mutex<Option<Settings>> = Mutex::new(None);
static STATUS: Mutex<Option<Status>> = Mutex::new(None);
/// Requests blocked on the page each tab shows now.
static BLOCKED: Mutex<std::collections::BTreeMap<String, u32>> = Mutex::new(std::collections::BTreeMap::new());

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn settings() -> Settings {
    lock(&SETTINGS).clone().unwrap_or_default()
}

fn status() -> Status {
    lock(&STATUS).clone().unwrap_or_else(|| Status { supported: cfg!(target_os = "macos"), state: "off".into(), ..Status::default() })
}

fn set_status(app: &AppHandle, change: impl FnOnce(&mut Status)) {
    let now = {
        let mut guard = lock(&STATUS);
        let mut s = guard.clone().unwrap_or_else(|| Status { supported: cfg!(target_os = "macos"), state: "off".into(), ..Status::default() });
        change(&mut s);
        *guard = Some(s.clone());
        s
    };
    use tauri::Emitter;
    let _ = app.emit_to("main", "browser-adblock://status", now);
}

/// A host as the allow list keeps it: lower case, without "www.".
pub fn site_of(host: &str) -> String {
    let host = host.trim().trim_end_matches('.').to_ascii_lowercase();
    host.strip_prefix("www.").unwrap_or(&host).to_string()
}

fn valid_site(host: &str) -> bool {
    !host.is_empty() && host.len() <= 253 && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == ':' || c == '[' || c == ']')
}

/// The settings as Forgor keeps them, checked: known lists only, sane host names.
fn clean(mut s: Settings) -> Settings {
    s.lists.retain(|id| LISTS.iter().any(|(l, _)| l == id));
    s.lists.sort_unstable();
    s.lists.dedup();
    let allowed: BTreeSet<String> = s.allowed.iter().map(|h| site_of(h)).filter(|h| valid_site(h)).take(2000).collect();
    s.allowed = allowed.into_iter().collect();
    s
}

/// Whether blocking is off on that page (the tab's top page's host).
fn allowed_on(s: &Settings, host: &str) -> bool {
    let site = site_of(host);
    s.allowed.iter().any(|a| *a == site)
}

/// Requests blocked on the page a tab shows (browser_view.rs sends it with the tab's state).
pub(crate) fn blocked(tab: &str) -> u32 {
    lock(&BLOCKED).get(tab).copied().unwrap_or(0)
}

pub(crate) fn forget_tab(tab: &str) {
    lock(&BLOCKED).remove(tab);
    #[cfg(target_os = "macos")]
    mac::forget_tab(tab);
}

fn count_blocked(tab: &str) {
    *lock(&BLOCKED).entry(tab.to_string()).or_insert(0) += 1;
}

fn reset_blocked(tab: &str) {
    lock(&BLOCKED).insert(tab.to_string(), 0);
}

// ------------------------------------------------------------------ commands

fn main_only(webview: &Webview) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("Not allowed from this page.".into());
    }
    Ok(())
}

/// Forgor's page hands over the settings (at start and on every change).
#[tauri::command]
pub async fn browser_adblock_set(app: AppHandle, webview: Webview, settings: Settings) -> Result<Status, String> {
    main_only(&webview)?;
    let settings = clean(settings);
    let before = lock(&SETTINGS).replace(settings.clone());
    #[cfg(target_os = "macos")]
    {
        let lists_changed = before.as_ref().map(|b| b.lists != settings.lists || !b.on) != Some(false);
        if settings.on && lists_changed {
            mac::refresh(&app, false);
        } else if !settings.on {
            mac::switch_off(&app);
            set_status(&app, |s| s.state = "off".into());
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (&app, before);
    Ok(status())
}

/// Download the lists again now ("Update now").
#[tauri::command]
pub async fn browser_adblock_update(app: AppHandle, webview: Webview) -> Result<Status, String> {
    main_only(&webview)?;
    if !settings().on {
        return Err("The blocker is off.".into());
    }
    #[cfg(target_os = "macos")]
    mac::refresh(&app, true);
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    Ok(status())
}

#[tauri::command]
pub async fn browser_adblock_status(webview: Webview) -> Result<Status, String> {
    main_only(&webview)?;
    Ok(status())
}

// ------------------------------------------------------------------ the page script

/// The user script for one frame: AdGuard's scriptlet code and scripts as they are, its CSS
/// through `page.js` (AdGuard's ExtendedCss). It runs only in a frame of that host (and only in
/// the top frame or only in sub-frames), and once.
pub(crate) fn page_script(host: &str, top: bool, scriptlets: &[String], js: &[String], css: &[String], extended: &[String], page_bundle: &str) -> Option<String> {
    if scriptlets.is_empty() && js.is_empty() && css.is_empty() && extended.is_empty() {
        return None;
    }
    let host_json = serde_json::to_string(host).ok()?;
    let mut out = String::with_capacity(4096 + scriptlets.iter().map(String::len).sum::<usize>());
    out.push_str("(()=>{try{");
    out.push_str(&format!("if(location.hostname!=={host_json}||(window.top===window)!=={top})return;"));
    // Once per frame: the same frame can be asked for twice (a redirect to the same host).
    let key = format!("__forgorAG{:x}", short_hash(&(host.to_string() + if top { "1" } else { "0" })));
    out.push_str(&format!("if(window.{key})return;Object.defineProperty(window,'{key}',{{value:1}});"));
    out.push_str("}catch(e){return}\n");
    for code in scriptlets {
        out.push_str(code);
        out.push_str(";\n");
    }
    for code in js {
        out.push_str("try{");
        out.push_str(code);
        out.push_str("\n}catch(e){}\n");
    }
    if !css.is_empty() || !extended.is_empty() {
        let css = serde_json::to_string(css).ok()?;
        let extended = serde_json::to_string(extended).ok()?;
        out.push_str("try{");
        out.push_str(page_bundle);
        out.push_str(&format!(";forgorAdguardPage.apply({css},{extended})}}catch(e){{}}\n"));
    }
    out.push_str("})();");
    Some(out)
}

fn short_hash(text: &str) -> u64 {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(text.as_bytes());
    u64::from_be_bytes(digest[..8].try_into().unwrap_or([0; 8]))
}

/// A list file as downloaded: AdGuard's lists start with a "! Title:" header.
fn looks_like_list(text: &str) -> bool {
    text.len() > 100 && text.lines().take(20).any(|l| l.starts_with("! Title:"))
}

// ------------------------------------------------------------------ macOS

#[cfg(target_os = "macos")]
pub(crate) use mac::{attach, before_navigation, performed_action, waiting};

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Bool};
    use objc2::{class, msg_send, sel};
    use objc2_foundation::{NSArray, NSString};
    use serde_json::{json, Value};
    use std::cell::RefCell;
    use std::collections::BTreeMap;
    use std::io::{BufRead, BufReader, Write};
    use std::path::{Path, PathBuf};
    use std::process::{Child, ChildStdin, Command, Stdio};
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::sync::{mpsc, Arc};
    use tauri::Manager;

    const SCRIPTLETS_JS: &str = include_str!("../adblock/gen/scriptlets.js");
    const PAGE_JS: &str = include_str!("../adblock/gen/page.js");

    /// How long a page load may wait for AdGuard's rules (the helper answers in ~1 ms).
    const LOOKUP_WAIT: std::time::Duration = std::time::Duration::from_millis(150);

    fn dir(app: &AppHandle) -> Result<PathBuf, String> {
        use tauri::Manager;
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("adblock");
        std::fs::create_dir_all(dir.join("lists")).map_err(|e| e.to_string())?;
        Ok(dir)
    }

    /// The helper next to the app (bundled as a resource), or the one `scripts/adblock.mjs` built.
    fn helper_path(app: &AppHandle) -> Result<PathBuf, String> {
        if cfg!(debug_assertions) {
            let built = Path::new(env!("CARGO_MANIFEST_DIR")).join("adblock/out/ForgorAdblock");
            if built.exists() {
                return Ok(built);
            }
        }
        let bundled = app.path().resource_dir().map_err(|e| e.to_string())?.join("adblock/ForgorAdblock");
        if bundled.exists() {
            Ok(bundled)
        } else {
            Err("The ad blocker's helper is missing from this build.".into())
        }
    }

    // -------------------------------------------------------------- the helper process

    struct Helper {
        child: Child,
        stdin: ChildStdin,
        waiting: Arc<Mutex<BTreeMap<u64, mpsc::Sender<Value>>>>,
        alive: Arc<AtomicBool>,
    }

    impl Drop for Helper {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }

    static NEXT_ID: AtomicU64 = AtomicU64::new(1);
    /// The long-running helper for page lookups; conversions get one of their own each time
    /// (`worker`), so a page never waits behind a list being converted.
    static LOOKUP: Mutex<Option<Helper>> = Mutex::new(None);

    fn start_helper(app: &AppHandle) -> Result<Helper, String> {
        let dir = dir(app)?;
        let scriptlets = dir.join(format!("scriptlets-{:x}.js", short_hash(SCRIPTLETS_JS)));
        if !scriptlets.exists() {
            std::fs::write(&scriptlets, SCRIPTLETS_JS).map_err(|e| e.to_string())?;
        }
        let mut child = Command::new(helper_path(app)?)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .current_dir(&dir)
            .spawn()
            .map_err(|e| format!("Couldn't start the ad blocker: {e}"))?;
        let stdin = child.stdin.take().ok_or("no stdin")?;
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let waiting: Arc<Mutex<BTreeMap<u64, mpsc::Sender<Value>>>> = Arc::default();
        let alive = Arc::new(AtomicBool::new(true));
        {
            let (waiting, alive) = (waiting.clone(), alive.clone());
            std::thread::spawn(move || {
                for line in BufReader::new(stdout).lines() {
                    let Ok(line) = line else { break };
                    let Ok(value) = serde_json::from_str::<Value>(&line) else { continue };
                    let Some(id) = value.get("id").and_then(Value::as_u64) else { continue };
                    if let Some(tx) = lock(&waiting).remove(&id) {
                        let _ = tx.send(value);
                    }
                }
                alive.store(false, Ordering::SeqCst);
                lock(&waiting).clear();
            });
        }
        let mut helper = Helper { child, stdin, waiting, alive };
        let engine = dir.join("engine");
        let init = send(&mut helper, json!({ "cmd": "init", "dir": engine, "scriptlets": scriptlets }), std::time::Duration::from_secs(20))?;
        if let Some(e) = init.get("error").and_then(Value::as_str) {
            return Err(format!("Ad blocker: {e}"));
        }
        Ok(helper)
    }

    /// Sends one request and waits for its answer (registers before writing, waits after).
    fn send(helper: &mut Helper, mut request: Value, wait: std::time::Duration) -> Result<Value, String> {
        let rx = ask(helper, &mut request)?;
        rx.recv_timeout(wait).map_err(|_| "The ad blocker didn't answer.".to_string())
    }

    fn ask(helper: &mut Helper, request: &mut Value) -> Result<mpsc::Receiver<Value>, String> {
        if !helper.alive.load(Ordering::SeqCst) {
            return Err("The ad blocker stopped.".into());
        }
        let id = NEXT_ID.fetch_add(1, Ordering::SeqCst);
        request["id"] = json!(id);
        let (tx, rx) = mpsc::channel();
        lock(&helper.waiting).insert(id, tx);
        let mut line = request.to_string();
        line.push('\n');
        helper.stdin.write_all(line.as_bytes()).and_then(|_| helper.stdin.flush()).map_err(|e| e.to_string())?;
        Ok(rx)
    }

    /// AdGuard's rules for one page or frame, from the lookup helper (started when needed).
    fn lookup(app: &AppHandle, url: &str, top: Option<&str>) -> Option<Value> {
        let rx = {
            let mut guard = lock(&LOOKUP);
            if guard.as_ref().map(|h| !h.alive.load(Ordering::SeqCst)).unwrap_or(true) {
                *guard = None;
                if !ENGINE_READY.load(Ordering::SeqCst) {
                    return None;
                }
                // Started off the main thread; this page goes without, the next one has it.
                let app = app.clone();
                std::thread::spawn(move || {
                    if let Ok(helper) = start_helper(&app) {
                        let mut guard = lock(&LOOKUP);
                        if guard.is_none() {
                            *guard = Some(helper);
                        }
                    }
                });
                return None;
            }
            let helper = guard.as_mut()?;
            ask(helper, &mut json!({ "cmd": "lookup", "url": url, "top": top })).ok()?
        };
        // A page's first lookup makes its scriptlets' code (cached after); a frame's is quick.
        let answer = rx.recv_timeout(if top.is_none() { LOOKUP_WAIT * 4 } else { LOOKUP_WAIT }).ok()?;
        answer.get("error").is_none().then_some(answer)
    }

    // -------------------------------------------------------------- keeping the lists

    static ENGINE_READY: AtomicBool = AtomicBool::new(false);
    /// The first refresh since start is done (lists in WebKit, the lookup helper running, or it failed).
    static READY: AtomicBool = AtomicBool::new(false);

    /// Whether a page about to load should wait for the blocker: its settings haven't arrived yet
    /// (Forgor's page is still starting), or it's on and still getting ready.
    pub fn waiting() -> bool {
        match lock(&SETTINGS).as_ref() {
            None => true,
            Some(s) => s.on && !READY.load(Ordering::SeqCst),
        }
    }
    static REFRESHING: AtomicBool = AtomicBool::new(false);
    static AGAIN: AtomicBool = AtomicBool::new(false);

    #[derive(Serialize, Deserialize, Default, Clone)]
    struct ListMeta {
        fetched_at: f64,
        hash: String,
        rules: u64,
        advanced: u64,
    }

    #[derive(Serialize, Deserialize, Default)]
    struct Meta {
        lists: BTreeMap<u32, ListMeta>,
        engine_hash: String,
    }

    fn read_meta(dir: &Path) -> Meta {
        std::fs::read(dir.join("meta.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    fn now_ms() -> f64 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
    }

    /// Brings the lists up to date in the background (one run at a time; a request while one runs
    /// runs again after it), then hands them to every tab.
    pub fn refresh(app: &AppHandle, force: bool) {
        if REFRESHING.swap(true, Ordering::SeqCst) {
            AGAIN.store(true, Ordering::SeqCst);
            return;
        }
        start_daily(app);
        let app = app.clone();
        std::thread::spawn(move || {
            let mut force = force;
            loop {
                set_status(&app, |s| {
                    s.state = "updating".into();
                    s.error = None;
                });
                match update(&app, force) {
                    Ok((updated_at, rules, advanced)) => set_status(&app, |s| {
                        s.state = if settings().on { "ready".into() } else { "off".into() };
                        s.updated_at = Some(updated_at);
                        s.rules = rules;
                        s.advanced = advanced;
                    }),
                    Err(e) => set_status(&app, |s| {
                        s.state = "error".into();
                        s.error = Some(e);
                    }),
                }
                // The lookup helper runs before any page needs it (a page waits until then).
                if ENGINE_READY.load(Ordering::SeqCst) {
                    let mut guard = lock(&LOOKUP);
                    if guard.as_ref().map(|h| !h.alive.load(Ordering::SeqCst)).unwrap_or(true) {
                        *guard = start_helper(&app).ok();
                    }
                }
                READY.store(true, Ordering::SeqCst);
                if !AGAIN.swap(false, Ordering::SeqCst) {
                    break;
                }
                force = false;
            }
            REFRESHING.store(false, Ordering::SeqCst);
        });
    }

    /// Looks every hour whether a list is due (lists are a day old at most).
    fn start_daily(app: &AppHandle) {
        static STARTED: std::sync::Once = std::sync::Once::new();
        let app = app.clone();
        STARTED.call_once(move || {
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(60 * 60));
                if settings().on {
                    refresh(&app, false);
                }
            });
        });
    }

    fn download(id: u32) -> Result<String, String> {
        let url = format!("https://filters.adtidy.org/extension/safari/filters/{id}.txt");
        tauri::async_runtime::block_on(async move {
            let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(60)).build().map_err(|e| e.to_string())?;
            let res = client.get(&url).send().await.map_err(|e| format!("Couldn't download the filter lists: {e}"))?;
            if !res.status().is_success() {
                return Err(format!("Couldn't download the filter lists ({}).", res.status()));
            }
            let bytes = res.bytes().await.map_err(|e| e.to_string())?;
            if bytes.len() > 30 * 1024 * 1024 {
                return Err("A filter list was too big.".into());
            }
            let text = String::from_utf8_lossy(&bytes).into_owned();
            if !looks_like_list(&text) {
                return Err("A filter list didn't look like one.".into());
            }
            Ok(text)
        })
    }

    /// Downloads what's due, converts what changed, rebuilds the engine when its rules changed,
    /// compiles WebKit's lists and gives them to the tabs. (updated at, rules, advanced rules)
    fn update(app: &AppHandle, force: bool) -> Result<(f64, u64, u64), String> {
        let dir = dir(app)?;
        let wanted = settings().lists;
        let mut meta = read_meta(&dir);
        let mut worker: Option<Helper> = None;
        let mut first_error: Option<String> = None;
        for &id in &wanted {
            let txt = dir.join(format!("lists/{id}.txt"));
            let entry = meta.lists.get(&id).cloned().unwrap_or_default();
            let due = force || !txt.exists() || now_ms() - entry.fetched_at > MAX_AGE.as_millis() as f64;
            if due {
                match download(id) {
                    Ok(text) => {
                        std::fs::write(&txt, &text).map_err(|e| e.to_string())?;
                        meta.lists.entry(id).or_default().fetched_at = now_ms();
                    }
                    // An old copy keeps working; no copy at all is an error.
                    Err(e) if txt.exists() => {
                        first_error.get_or_insert(e);
                    }
                    Err(e) => return Err(e),
                }
            }
            let text = std::fs::read_to_string(&txt).map_err(|e| e.to_string())?;
            let hash = format!("{:016x}", short_hash(&text));
            let json_path = dir.join(format!("lists/{id}.json"));
            let adv_path = dir.join(format!("lists/{id}.adv.txt"));
            let entry = meta.lists.entry(id).or_default();
            if entry.hash != hash || !json_path.exists() || !adv_path.exists() {
                if worker.is_none() {
                    worker = Some(start_helper(app)?);
                }
                let helper = worker.as_mut().ok_or("no helper")?;
                let answer = send(helper, json!({ "cmd": "convert", "input": txt, "json": json_path, "advanced": adv_path }), std::time::Duration::from_secs(120))?;
                if let Some(e) = answer.get("error").and_then(Value::as_str) {
                    return Err(format!("Ad blocker: {e}"));
                }
                entry.hash = hash;
                entry.rules = answer.get("rules").and_then(Value::as_u64).unwrap_or(0);
                entry.advanced = answer.get("advanced").and_then(Value::as_u64).unwrap_or(0);
            }
        }
        // AdGuard's engine for the advanced rules of every list that's on.
        let mut advanced = String::new();
        for &id in &wanted {
            advanced.push_str(&std::fs::read_to_string(dir.join(format!("lists/{id}.adv.txt"))).unwrap_or_default());
            advanced.push('\n');
        }
        let engine_hash = format!("{:016x}", short_hash(&advanced));
        let engine_meta = dir.join("engine/ag-filter-engine/meta.bin");
        if meta.engine_hash != engine_hash || !dir.join("engine").exists() {
            let adv_file = dir.join("advanced.txt");
            std::fs::write(&adv_file, &advanced).map_err(|e| e.to_string())?;
            if worker.is_none() {
                worker = Some(start_helper(app)?);
            }
            let helper = worker.as_mut().ok_or("no helper")?;
            let answer = send(helper, json!({ "cmd": "engine", "advanced": adv_file }), std::time::Duration::from_secs(120))?;
            if let Some(e) = answer.get("error").and_then(Value::as_str) {
                return Err(format!("Ad blocker: {e}"));
            }
            meta.engine_hash = engine_hash;
        }
        let _ = engine_meta;
        drop(worker);
        meta.lists.retain(|id, _| wanted.contains(id));
        std::fs::write(dir.join("meta.json"), serde_json::to_vec(&meta).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        ENGINE_READY.store(true, Ordering::SeqCst);

        // WebKit's compiled lists, one per AdGuard list (WebKit takes 150,000 rules per list).
        let lists: Vec<(String, PathBuf)> = wanted.iter().filter_map(|id| meta.lists.get(id).map(|m| (format!("forgor-{id}-{}", m.hash), dir.join(format!("lists/{id}.json"))))).collect();
        compile_all(app, &dir, lists)?;
        if let Some(e) = first_error {
            eprintln!("ad blocker: kept an older list: {e}");
        }
        let updated = wanted.iter().filter_map(|id| meta.lists.get(id)).map(|m| m.fetched_at).fold(f64::INFINITY, f64::min);
        let rules = wanted.iter().filter_map(|id| meta.lists.get(id)).map(|m| m.rules).sum();
        let advanced = wanted.iter().filter_map(|id| meta.lists.get(id)).map(|m| m.advanced).sum();
        Ok((if updated.is_finite() { updated } else { now_ms() }, rules, advanced))
    }

    // -------------------------------------------------------------- WebKit's content rule lists

    thread_local! {
        /// Main thread: the compiled lists the tabs get (identifier, list), and the store
        /// (kept alive: WebKit drops a call whose store went away, like clearing data did).
        static ACTIVE: RefCell<Vec<(String, Retained<AnyObject>)>> = const { RefCell::new(Vec::new()) };
        static STORE: RefCell<Option<Retained<AnyObject>>> = const { RefCell::new(None) };
        /// Per tab: our user scripts on its page, which frames have one, whether the lists are on.
        static TABS: RefCell<BTreeMap<String, TabBlock>> = const { RefCell::new(BTreeMap::new()) };
    }

    #[derive(Default)]
    struct TabBlock {
        scripts: Vec<Retained<AnyObject>>,
        frames: BTreeSet<String>,
        lists_on: bool,
        controller: Option<objc2::rc::Weak<AnyObject>>,
    }

    fn store(dir: &Path) -> Retained<AnyObject> {
        STORE.with(|s| {
            if let Some(store) = s.borrow().as_ref() {
                return store.clone();
            }
            let path = NSString::from_str(&dir.join("compiled").to_string_lossy());
            // SAFETY: NSURL / WKContentRuleListStore's public class methods.
            let store: Retained<AnyObject> = unsafe {
                let url: Retained<AnyObject> = msg_send![class!(NSURL), fileURLWithPath: &*path, isDirectory: true];
                msg_send![class!(WKContentRuleListStore), storeWithURL: &*url]
            };
            *s.borrow_mut() = Some(store.clone());
            store
        })
    }

    /// Runs `f` on the main thread and waits for what it hands to `done` (WebKit's completions).
    fn on_main<T: Send + 'static>(app: &AppHandle, wait: std::time::Duration, f: impl FnOnce(Box<dyn FnOnce(T) + Send>) + Send + 'static) -> Result<T, String> {
        let (tx, rx) = mpsc::channel();
        app.run_on_main_thread(move || {
            f(Box::new(move |v| {
                let _ = tx.send(v);
            }))
        })
        .map_err(|e| e.to_string())?;
        rx.recv_timeout(wait).map_err(|_| "WebKit didn't answer.".to_string())
    }

    type Done = Box<dyn FnOnce(Result<(), String>) + Send>;
    type Slot = Arc<Mutex<Option<Done>>>;

    fn finish(slot: &Slot, result: Result<(), String>) {
        if let Some(done) = lock(slot).take() {
            done(result);
        }
    }

    fn error_text(error: *mut AnyObject) -> String {
        // SAFETY: an NSError (or nil) WebKit handed over, and its public localizedDescription.
        unsafe { error.as_ref() }
            .map(|e| {
                let d: Retained<NSString> = unsafe { msg_send![e, localizedDescription] };
                d.to_string()
            })
            .unwrap_or_default()
    }

    /// One list (main thread): looked up when WebKit compiled it before (its identifier carries
    /// the list's hash), else compiled from its JSON now.
    fn load_list(store: Retained<AnyObject>, ident: String, json: PathBuf, slot: Slot) {
        let name = NSString::from_str(&ident);
        let store_kept = store.clone();
        let looked = RcBlock::new(move |list: *mut AnyObject, _error: *mut AnyObject| {
            // SAFETY: WebKit hands a WKContentRuleList (or nil) for the length of the call.
            if let Some(list) = unsafe { list.as_ref() } {
                keep(&ident, list);
                return finish(&slot, Ok(()));
            }
            let text = match std::fs::read_to_string(&json) {
                Ok(text) => text,
                Err(e) => return finish(&slot, Err(e.to_string())),
            };
            let encoded = NSString::from_str(&text);
            let name = NSString::from_str(&ident);
            let (ident, slot, store_alive) = (ident.clone(), slot.clone(), store_kept.clone());
            let compiled = RcBlock::new(move |list: *mut AnyObject, error: *mut AnyObject| {
                let _ = &store_alive;
                // SAFETY: as above.
                match unsafe { list.as_ref() } {
                    Some(list) => {
                        keep(&ident, list);
                        finish(&slot, Ok(()));
                    }
                    None => finish(&slot, Err(format!("WebKit couldn't read a filter list: {}", error_text(error)))),
                }
            });
            // SAFETY: WKContentRuleListStore's public compile method.
            unsafe {
                let () = msg_send![&*store_kept, compileContentRuleListForIdentifier: &*name, encodedContentRuleList: &*encoded, completionHandler: &*compiled];
            }
        });
        // SAFETY: WKContentRuleListStore's public lookup method.
        unsafe {
            let () = msg_send![&*store, lookUpContentRuleListForIdentifier: &*name, completionHandler: &*looked];
        }
    }

    /// Every list that's on, then the tabs get them and earlier versions leave the store.
    fn compile_all(app: &AppHandle, dir: &Path, lists: Vec<(String, PathBuf)>) -> Result<(), String> {
        for (ident, json) in &lists {
            let (ident, json, dir) = (ident.clone(), json.clone(), dir.to_path_buf());
            let result: Result<(), String> = on_main(app, std::time::Duration::from_secs(180), move |done| {
                let slot: Slot = Arc::new(Mutex::new(Some(done)));
                load_list(store(&dir), ident, json, slot);
            })?;
            result?;
        }
        let keep_idents: Vec<String> = lists.iter().map(|(i, _)| i.clone()).collect();
        let dir = dir.to_path_buf();
        on_main(app, std::time::Duration::from_secs(10), move |done: Box<dyn FnOnce(()) + Send>| {
            ACTIVE.with(|a| {
                let mut a = a.borrow_mut();
                a.retain(|(i, _)| keep_idents.contains(i));
                a.sort_by_key(|(i, _)| keep_idents.iter().position(|k| k == i));
            });
            reattach_all();
            let store = store(&dir);
            let store_alive = store.clone();
            let listed = RcBlock::new(move |names: *mut NSArray<NSString>| {
                // SAFETY: WebKit hands an array of identifiers (or nil) for the length of the call.
                let Some(names) = (unsafe { names.as_ref() }) else { return };
                for name in names.iter() {
                    let text = name.to_string();
                    if text.starts_with("forgor-") && !keep_idents.contains(&text) {
                        let ignore = RcBlock::new(|_e: *mut AnyObject| {});
                        // SAFETY: WKContentRuleListStore's public remove method.
                        unsafe {
                            let () = msg_send![&*store_alive, removeContentRuleListForIdentifier: &*name, completionHandler: &*ignore];
                        }
                    }
                }
            });
            // SAFETY: WKContentRuleListStore's public method.
            unsafe {
                let () = msg_send![&*store, getAvailableContentRuleListIdentifiers: &*listed];
            }
            done(());
        })?;
        Ok(())
    }

    fn keep(ident: &str, list: &AnyObject) {
        // SAFETY: retaining the WKContentRuleList WebKit handed over.
        let list = unsafe { Retained::retain(list as *const AnyObject as *mut AnyObject) };
        let Some(list) = list else { return };
        ACTIVE.with(|a| {
            let mut a = a.borrow_mut();
            a.retain(|(i, _)| i != ident);
            a.push((ident.to_string(), list));
        });
    }

    fn controller_of(web: &AnyObject) -> Option<Retained<AnyObject>> {
        // SAFETY: WKWebView's configuration and its userContentController (public).
        unsafe {
            let config: Option<Retained<AnyObject>> = msg_send![web, configuration];
            let config = config?;
            msg_send![&*config, userContentController]
        }
    }

    fn set_lists(controller: &AnyObject, on: bool) {
        // SAFETY: WKUserContentController's public content rule list methods.
        unsafe {
            let () = msg_send![controller, removeAllContentRuleLists];
            if on {
                ACTIVE.with(|a| {
                    for (_, list) in a.borrow().iter() {
                        let () = msg_send![controller, addContentRuleList: &**list];
                    }
                });
            }
        }
    }

    /// A tab's webview was made (browser_page.rs installs its delegates): it gets the lists.
    pub fn attach(web: &AnyObject, tab: &str) {
        let Some(controller) = controller_of(web) else { return };
        let on = settings().on;
        set_lists(&controller, on);
        TABS.with(|t| {
            let mut t = t.borrow_mut();
            let entry = t.entry(tab.to_string()).or_default();
            entry.lists_on = on;
            entry.controller = Some(objc2::rc::Weak::from(&*controller));
        });
    }

    /// New or changed lists: every tab that blocks gets them (main thread).
    fn reattach_all() {
        TABS.with(|t| {
            for block in t.borrow_mut().values_mut() {
                if let Some(c) = block.controller.as_ref().and_then(|w| w.load()) {
                    if block.lists_on {
                        set_lists(&c, true);
                    }
                }
            }
        });
    }

    pub fn switch_off(app: &AppHandle) {
        let _ = app.run_on_main_thread(|| {
            TABS.with(|t| {
                for block in t.borrow_mut().values_mut() {
                    if let Some(c) = block.controller.as_ref().and_then(|w| w.load()) {
                        set_lists(&c, false);
                        remove_scripts(&c, block);
                    }
                    block.lists_on = false;
                }
            });
        });
    }

    pub fn forget_tab(tab: &str) {
        let tab = tab.to_string();
        let run = move || {
            TABS.with(|t| t.borrow_mut().remove(&tab));
        };
        if objc2::MainThreadMarker::new().is_some() {
            run();
        } else if let Some(app) = super::APP.get() {
            let _ = app.run_on_main_thread(run);
        }
    }

    fn remove_scripts(controller: &AnyObject, block: &mut TabBlock) {
        // SAFETY: WebKit's own private `_removeUserScript:` (checked first); without it, all user
        // scripts go and the others are put back.
        unsafe {
            let can: Bool = msg_send![controller, respondsToSelector: sel!(_removeUserScript:)];
            if can.as_bool() {
                for script in block.scripts.drain(..) {
                    let () = msg_send![controller, _removeUserScript: &*script];
                }
            } else if !block.scripts.is_empty() {
                // The list is live: copy it before removing everything.
                let all: Retained<NSArray<AnyObject>> = msg_send![controller, userScripts];
                let all: Vec<Retained<AnyObject>> = all.iter().collect();
                let ours: Vec<*const AnyObject> = block.scripts.iter().map(|s| Retained::as_ptr(s)).collect();
                let () = msg_send![controller, removeAllUserScripts];
                for script in all {
                    if !ours.contains(&Retained::as_ptr(&script)) {
                        let () = msg_send![controller, addUserScript: &*script];
                    }
                }
                block.scripts.clear();
            }
        }
        block.frames.clear();
    }

    fn string_of(obj: &AnyObject, sel_name: &str) -> String {
        // SAFETY: an NSString-returning property named by `sel_name` (absoluteString, host).
        unsafe {
            let value: Option<Retained<NSString>> = match sel_name {
                "absoluteString" => msg_send![obj, absoluteString],
                _ => msg_send![obj, host],
            };
            value.map(|v| v.to_string()).unwrap_or_default()
        }
    }

    /// WebKit is deciding on a navigation in a browser tab (main thread, before the page or frame
    /// exists): AdGuard's rules for it go in as a user script, and the tab's lists are switched
    /// off or on for the site.
    pub fn before_navigation(web: &AnyObject, tab: &str, action: &AnyObject) {
        // SAFETY: WKNavigationAction's public request / targetFrame and their public properties.
        let (url, host, main) = unsafe {
            let request: Option<Retained<AnyObject>> = msg_send![action, request];
            let Some(request) = request else { return };
            let address: Option<Retained<AnyObject>> = msg_send![&*request, URL];
            let Some(address) = address else { return };
            let frame: Option<Retained<AnyObject>> = msg_send![action, targetFrame];
            let Some(frame) = frame else { return };
            let main: bool = msg_send![&*frame, isMainFrame];
            (string_of(&address, "absoluteString"), string_of(&address, "host"), main)
        };
        if !(url.starts_with("http://") || url.starts_with("https://")) || host.is_empty() {
            return;
        }
        let Some(controller) = controller_of(web) else { return };
        let s = settings();
        // The page the frame is on: the new address for the top frame, else the tab's page now.
        let top_url = if main {
            url.clone()
        } else {
            // SAFETY: WKWebView's public URL.
            unsafe {
                let current: Option<Retained<AnyObject>> = msg_send![web, URL];
                current.map(|c| string_of(&c, "absoluteString")).unwrap_or_default()
            }
        };
        let top_host = reqwest::Url::parse(&top_url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default();
        let blocking = s.on && !allowed_on(&s, &top_host);
        TABS.with(|t| {
            let mut t = t.borrow_mut();
            let block = t.entry(tab.to_string()).or_default();
            if main {
                reset_blocked(tab);
                remove_scripts(&controller, block);
                if block.lists_on != blocking {
                    set_lists(&controller, blocking);
                    block.lists_on = blocking;
                }
                block.controller = Some(objc2::rc::Weak::from(&*controller));
            }
        });
        if !blocking {
            return;
        }
        let frame_key = format!("{}|{host}", if main { "top" } else { "sub" });
        if TABS.with(|t| t.borrow().get(tab).is_some_and(|b| b.frames.contains(&frame_key))) {
            return;
        }
        let Some(app) = super::APP.get() else { return };
        let Some(rules) = lookup(app, &url, (!main).then_some(top_url.as_str())) else { return };
        let list = |key: &str| -> Vec<String> { rules.get(key).and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()).unwrap_or_default() };
        let Some(source) = page_script(&host, main, &list("scriptlets"), &list("js"), &list("css"), &list("extendedCss"), PAGE_JS) else { return };
        let source = NSString::from_str(&source);
        // SAFETY: WKUserScript's public initializer (0 = at document start) and the controller's addUserScript:.
        let script: Retained<AnyObject> = unsafe {
            let script: objc2::rc::Allocated<AnyObject> = msg_send![class!(WKUserScript), alloc];
            let script: Retained<AnyObject> = msg_send![script, initWithSource: &*source, injectionTime: 0isize, forMainFrameOnly: main];
            let () = msg_send![&*controller, addUserScript: &*script];
            script
        };
        TABS.with(|t| {
            let mut t = t.borrow_mut();
            let block = t.entry(tab.to_string()).or_default();
            block.scripts.push(script);
            block.frames.insert(frame_key);
        });
    }

    /// WebKit applied one of our lists to a request (private `_WKContentRuleListAction`).
    pub fn performed_action(tab: &str, identifier: &str, action: &AnyObject) {
        if !identifier.starts_with("forgor-") {
            return;
        }
        // SAFETY: `_WKContentRuleListAction`'s `blockedLoad`, checked first.
        let blocked = unsafe {
            let can: Bool = msg_send![action, respondsToSelector: sel!(blockedLoad)];
            can.as_bool() && {
                let b: Bool = msg_send![action, blockedLoad];
                b.as_bool()
            }
        };
        if blocked {
            count_blocked(tab);
        }
    }
}

/// The app, for code that runs on WebKit's callbacks.
static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

pub(crate) fn set_app(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_keep_only_known_lists_and_sane_sites() {
        let s = clean(Settings { on: true, lists: vec![3, 2, 99, 2], allowed: vec!["WWW.Example.com".into(), "bad host!".into(), "news.ycombinator.com".into()] });
        assert_eq!(s.lists, vec![2, 3]);
        assert_eq!(s.allowed, vec!["example.com".to_string(), "news.ycombinator.com".to_string()]);
    }

    #[test]
    fn sites_match_with_or_without_www() {
        let s = clean(Settings { on: true, lists: vec![2], allowed: vec!["example.com".into()] });
        assert!(allowed_on(&s, "www.example.com"));
        assert!(allowed_on(&s, "example.com"));
        assert!(!allowed_on(&s, "sub.example.com"));
        assert!(!allowed_on(&s, "example.org"));
    }

    #[test]
    fn a_page_script_runs_only_in_its_frame_and_once() {
        let script = page_script("www.youtube.com", true, &["console.log(1)".into()], &["window.x=1".into()], &[], &[], "var forgorAdguardPage={apply(){}}").unwrap();
        assert!(script.contains(r#"location.hostname!=="www.youtube.com""#));
        assert!(script.contains("(window.top===window)!==true"));
        assert!(script.contains("console.log(1)"));
        assert!(script.contains("try{window.x=1"));
        assert!(!script.contains("forgorAdguardPage"), "no CSS, no CSS bundle");
        let with_css = page_script("a.com", false, &[], &[], &[".ad".into()], &[], "var forgorAdguardPage={apply(){}}").unwrap();
        assert!(with_css.contains(r#"forgorAdguardPage.apply([".ad"],[])"#));
        assert!(page_script("a.com", true, &[], &[], &[], &[], "").is_none());
    }

    #[test]
    fn a_host_cannot_break_out_of_the_script() {
        let script = page_script("a.com\";alert(1);//", true, &["x".into()], &[], &[], &[], "").unwrap();
        assert!(script.contains(r#""a.com\";alert(1);//""#));
    }

    #[test]
    fn only_real_lists_are_kept() {
        assert!(looks_like_list(&format!("! Title: AdGuard Base filter\n! Version: 1\n{}", "||ads.example^\n".repeat(20))));
        assert!(!looks_like_list("<html>Service unavailable</html>"));
    }
}
