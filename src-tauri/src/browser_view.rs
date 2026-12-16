//! Browser (plugin `browser`): web pages in Forgor's tabs. Every browser tab is
//! a child webview of its own (`browser-<tab id>`), made when the tab is first
//! shown and closed with it; slack_view.rs explains the safety model (a remote
//! page with no capabilities, commands that only answer the main webview).
//!
//! Any site loads here, so the pages get **no** Tauri command at all. What a
//! page has to tell Forgor (a shortcut pressed there, ⌘F, a link to open in a
//! new tab) it says by trying to open a `forgor-browser:` address, which
//! `navigation_allowed` cancels and turns into an event for the main page
//! (like the HubSpot tab's find bar). Everything a page can ask that way is
//! harmless and on a fixed list. Site notifications come through a WebKit
//! message handler instead (browser_page.rs): a page notifies at any moment,
//! and a navigation started then would stop the page's own.
//!
//! The address, title, loading state and whether there's a page to go back to
//! are read by a watcher (`watch`) and sent to the main page when they change:
//! sites move with pushState without loading a page, and pages can't be trusted
//! to report them.
use std::collections::BTreeMap;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewBuilder, WebviewUrl};

use crate::slack_view::open_outside;

const PREFIX: &str = "browser-";
const EVENT: &str = "browser://event";
const SCHEME: &str = "forgor-browser";

fn only_main(caller: &Webview) -> Result<(), String> {
    if caller.label() == "main" { Ok(()) } else { Err("Not allowed from this page.".into()) }
}

/// Tab ids are the page's own (lowercase letters and digits).
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 32 && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

fn label_of(id: &str) -> Result<String, String> {
    if valid_id(id) { Ok(format!("{PREFIX}{id}")) } else { Err("Not a browser tab.".into()) }
}

/// Whether `label` is a browser tab's webview (snapshot.rs takes pictures of those too).
pub(crate) fn is_label(label: &str) -> bool {
    label.strip_prefix(PREFIX).is_some_and(valid_id)
}

/// Whether `label` is the webview of browser tab `id`.
pub(crate) fn is_label_of(label: &str, id: &str) -> bool {
    label.strip_prefix(PREFIX) == Some(id)
}

fn view_of(app: &AppHandle, id: &str) -> Result<Webview, String> {
    app.get_webview(&label_of(id)?).ok_or_else(|| "That tab isn't open.".into())
}

/// A web address (http/https), or an error to show.
fn web_address(url: &str) -> Result<Url, String> {
    let parsed: Url = url.trim().parse().map_err(|_| format!("“{url}” isn't an address."))?;
    if matches!(parsed.scheme(), "http" | "https") { Ok(parsed) } else { Err("Only web addresses open here.".into()) }
}

/// What a tab may load: a web address, or a downloaded file it can show (`downloads::viewable`).
fn tab_address(app: &AppHandle, url: &str) -> Result<Url, String> {
    if let Ok(parsed) = url.trim().parse::<Url>() {
        if parsed.scheme() == "file" {
            let ok = parsed.to_file_path().is_ok_and(|p| crate::downloads::viewable(app, &p));
            return if ok { Ok(parsed) } else { Err("Only downloaded files open here.".into()) };
        }
    }
    web_address(url)
}

/// Loads `url` in a tab's webview. A file gets WebKit's file load, reading only that file.
fn load(view: &Webview, url: Url) -> Result<(), String> {
    if url.scheme() != "file" {
        return view.navigate(url).map_err(|e| e.to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let address = url.to_string();
        view.with_webview(move |w| {
            use objc2::msg_send;
            use objc2::runtime::AnyObject;
            use objc2_foundation::{NSString, NSURL};
            // SAFETY: the tab's own WKWebView on the main thread; public WKWebView API.
            unsafe {
                let web = w.inner() as *mut AnyObject;
                let Some(file) = NSURL::URLWithString(&NSString::from_str(&address)) else { return };
                let _: *mut AnyObject = msg_send![web, loadFileURL: &*file, allowingReadAccessToURL: &*file];
            }
        })
        .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    view.navigate(url).map_err(|e| e.to_string())
}

/// Safari's user agent on macOS (the engine is Safari's): WKWebView's own has
/// no browser name, which Google's sign-in and others refuse. WebView2's
/// default (Edge) is fine.
#[cfg(target_os = "macos")]
fn user_agent() -> Option<String> {
    Some("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15".into())
}
#[cfg(not(target_os = "macos"))]
fn user_agent() -> Option<String> {
    None
}

/// Runs in every page (all frames). Keys: Forgor's tab keys and the browser's
/// own (⌘L, ⌘R, ⌘T, zoom) are taken before the page; find and quick open only
/// when the page didn't use the key itself (Google Docs has its own ⌘F).
/// ⌘-click and middle-click on a link ask for a new tab. Frames pass their
/// keys to the top page, which is the one that tells Forgor.
const PAGE_SCRIPT: &str = r#"
(() => {
  const top = window.top === window;
  const mac = /Mac/.test(navigator.platform);
  const go = (path) => { try { location.href = "forgor-browser://" + path; } catch (_) {} };
  const tell = (kind, id) => {
    if (top) go(kind + "?id=" + encodeURIComponent(id));
    else { try { window.top.postMessage({ forgorBrowser: { kind, id } }, "*"); } catch (_) {} }
  };
  const s = (id) => tell("shortcut", id);
  const d = (id) => tell("do", id);
  if (top) {
    window.addEventListener("message", (e) => {
      const m = e.data && e.data.forgorBrowser;
      if (!m || (m.kind !== "shortcut" && m.kind !== "do" && m.kind !== "open")) return;
      if (m.kind === "open") { if (typeof m.id === "string" && /^https?:\/\//i.test(m.id)) tell("open", m.id); }
      else if (typeof m.id === "string" && /^[a-z0-9-]{1,40}$/.test(m.id)) tell(m.kind, m.id);
    });
    // A pop-up WebKit blocked (no click; browser_page.rs): Forgor's address bar says so.
    const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.forgorBrowser;
    window.addEventListener("message", (e) => {
      const m = e.data && e.data.forgorPopup;
      if (typeof m === "string" && handler) { try { handler.postMessage(JSON.stringify({ kind: "popup-blocked", url: m.slice(0, 2048) })); } catch (_) {} }
    });
    // Pop-up windows close themselves with close(), which the webview ignores.
    try { window.close = () => go("close"); } catch (_) {}
  }
  try {
    const open = window.open;
    window.open = function (...args) {
      const w = open.apply(this, args);
      if (w == null && !(navigator.userActivation && navigator.userActivation.isActive)) {
        let url = "";
        try { url = args[0] ? new URL(String(args[0]), location.href).href : ""; } catch (_) {}
        try { window.top.postMessage({ forgorPopup: url }, "*"); } catch (_) {}
      }
      return w;
    };
  } catch (_) {}
  const taken = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  // Keys a browser keeps for itself: before the page sees them.
  window.addEventListener("keydown", (e) => {
    const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const plainMod = mod && !e.altKey && !e.shiftKey;
    const shiftMod = mod && !e.altKey && e.shiftKey;
    const moveMods = mac ? e.metaKey && e.ctrlKey && !e.altKey && !e.shiftKey : e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey;
    const tabMods = mac && e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey;
    const digitMods = mac ? e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey : e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
    if (plainMod && e.code === "KeyW") s("close-tab");
    else if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === "Tab") s(e.shiftKey ? "previous-tab" : "next-tab");
    else if (!mac && e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && (e.key === "PageDown" || e.key === "PageUp")) s(e.key === "PageDown" ? "next-tab" : "previous-tab");
    else if (tabMods && (e.key === "ArrowRight" || e.key === "ArrowLeft")) s(e.key === "ArrowRight" ? "next-tab" : "previous-tab");
    else if (moveMods && (e.key === "ArrowRight" || e.key === "ArrowLeft")) s(e.key === "ArrowRight" ? "move-tab-next-split" : "move-tab-previous-split");
    else if (digitMods && /^Digit[0-9]$/.test(e.code)) s("tab-" + e.code.slice(5));
    else if (plainMod && e.code === "Backslash") s("split-right");
    else if (shiftMod && e.code === "KeyF") s("search");
    else if (shiftMod && e.code === "KeyT") s("reopen-tab");
    else if (plainMod && e.code === "KeyT") d("new-tab");
    else if (plainMod && e.code === "KeyL") d("address");
    else if (mod && !e.altKey && e.code === "KeyR") d("reload");
    else if (mod && !e.altKey && (e.key === "+" || e.key === "=")) d("zoom-in");
    else if (plainMod && e.key === "-") d("zoom-out");
    else if (plainMod && e.key === "0") d("zoom-reset");
    else if (plainMod && e.code === "BracketLeft") { taken(e); history.back(); return; }
    else if (plainMod && e.code === "BracketRight") { taken(e); history.forward(); return; }
    else return;
    taken(e);
  }, true);
  // Keys the page may use first.
  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented) return;
    const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (!mod || e.altKey) return;
    if (e.code === "KeyF" && !e.shiftKey) d("find");
    else if (e.code === "KeyG") d(e.shiftKey ? "find-previous" : "find-next");
    else if (e.code === "KeyP" && !e.shiftKey) s("quick-open");
    else if (e.code === "KeyD" && !e.shiftKey) d("star");
    else if (e.code === "KeyB" && e.shiftKey) d("favourites-bar");
    else if (e.code === "KeyY" && !e.shiftKey) d("history");
    else if (e.code === "KeyP" && e.shiftKey) d("private-tab");
    else if (e.code === "Backspace" && e.shiftKey) d("clear-data");
    else return;
    e.preventDefault();
  });
  // ⌘-click (Ctrl-click elsewhere) and middle-click: the link in a new tab.
  const newTab = (e) => {
    const wanted = e.button === 1 || (e.button === 0 && (mac ? e.metaKey : e.ctrlKey));
    if (!wanted || e.defaultPrevented) return;
    const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a || !/^https?:$/.test(a.protocol)) return;
    e.preventDefault();
    e.stopPropagation();
    tell("open", a.href);
  };
  window.addEventListener("click", newTab, true);
  window.addEventListener("auxclick", newTab, true);
  if (!top) return;
  // The find bar (Forgor draws it; `browser_view_find` calls this).
  let index = 0;
  const wins = () => {
    const list = [window];
    for (const f of document.querySelectorAll("iframe")) {
      try { if (f.contentWindow && f.contentWindow.document) list.push(f.contentWindow); } catch (_) {}
    }
    return list;
  };
  const count = (text) => {
    const needle = text.toLowerCase();
    let n = 0;
    for (const w of wins()) {
      const hay = ((w.document.body && w.document.body.innerText) || "").toLowerCase();
      for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + needle.length)) n++;
    }
    return n;
  };
  window.__forgorFind = (text, back, fresh) => {
    if (!text) {
      for (const w of wins()) { try { w.getSelection().removeAllRanges(); } catch (_) {} }
      index = 0;
      return go("found?count=0&index=0");
    }
    if (fresh) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount) { back ? sel.collapseToEnd() : sel.collapseToStart(); }
    }
    let found = false;
    for (const w of wins()) {
      try { if (w.find(text, false, back, w === window, false, false, false)) { found = true; break; } } catch (_) {}
    }
    const total = found ? count(text) : 0;
    if (!found || !total) index = 0;
    else if (fresh || !index) index = 1;
    else index = back ? (index <= 1 ? total : index - 1) : (index >= total ? 1 : index + 1);
    go("found?count=" + total + "&index=" + Math.min(index, total));
  };
})();
"#;

/// Tauri's dialog plugin replaces `alert` and `confirm` in every webview's main frame
/// (with calls to its own commands, which browser tabs may not use: `confirm` then
/// returned a Promise and `alert` did nothing). They're own properties of `window`, so
/// the page's own come from a moment's same-origin iframe; WebKit then asks Forgor
/// (browser_page.rs). Main frame only: the plugin leaves frames alone.
const NATIVE_DIALOGS_SCRIPT: &str = r#"
(() => {
  if (window.top !== window) return;
  const native = (f) => typeof f === "function" && /\[native code\]/.test(Function.prototype.toString.call(f));
  if (native(window.alert) && native(window.confirm)) return;
  try {
    const root = document.documentElement || document.appendChild(document.createElement("html"));
    const frame = document.createElement("iframe");
    frame.style.display = "none";
    root.appendChild(frame);
    const own = { alert: frame.contentWindow.alert, confirm: frame.contentWindow.confirm };
    frame.remove();
    for (const name of ["alert", "confirm"]) {
      if (native(window[name]) || !native(own[name])) continue;
      const f = own[name];
      Object.defineProperty(window, name, { value: { [name](message) { return arguments.length ? f.call(window, message) : f.call(window); } }[name], writable: true, configurable: true, enumerable: true });
    }
  } catch (_) {}
})();
"#;

/// Outside macOS the webview hands every page the camera, microphone and screen
/// without asking (wry grants all capture requests), and Forgor doesn't ask there
/// yet (browser_page.rs is macOS only), so pages get none of them.
const NO_CAPTURE_SCRIPT: &str = r#"
(() => {
  const deny = () => Promise.reject(new DOMException("Forgor's browser doesn't share the camera, microphone or screen with websites yet.", "NotAllowedError"));
  try { MediaDevices.prototype.getUserMedia = deny; MediaDevices.prototype.getDisplayMedia = deny; } catch (_) {}
  try { if (navigator.mediaDevices) { navigator.mediaDevices.getUserMedia = deny; navigator.mediaDevices.getDisplayMedia = deny; } } catch (_) {}
})();
"#;

/// Forgor's own shortcuts a page may ask for (ids of `APP_SHORTCUTS`; app/shortcuts.test.ts checks).
const PASSED_SHORTCUTS: &[&str] = &[
    "search",
    "quick-open",
    "close-tab",
    "reopen-tab",
    "next-tab",
    "previous-tab",
    "move-tab-next-split",
    "move-tab-previous-split",
    "split-right",
    "tab-0",
    "tab-1",
    "tab-2",
    "tab-3",
    "tab-4",
    "tab-5",
    "tab-6",
    "tab-7",
    "tab-8",
    "tab-9",
];

/// The browser's own keys pressed in a page (the plugin runs them).
const COMMANDS: &[&str] = &["find", "find-next", "find-previous", "new-tab", "address", "reload", "zoom-in", "zoom-out", "zoom-reset", "star", "favourites-bar", "history", "private-tab", "clear-data"];

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum BrowserEvent {
    /// What the tab shows now (sent when something changed).
    #[serde(rename_all = "camelCase")]
    State { tab: String, url: String, title: String, loading: bool, progress: f64, can_back: bool, can_forward: bool, blocked: u32, audible: bool, muted: bool },
    /// One of Forgor's shortcuts, pressed in the page.
    Shortcut { tab: String, id: String },
    /// One of the browser's own keys (COMMANDS), pressed in the page.
    Command { tab: String, id: String },
    /// What the find bar found: `index` of `count` (0: none).
    Found { tab: String, count: u32, index: u32 },
    /// A link asking for a tab of its own (target=_blank, ⌘-click, middle-click).
    /// `background`: a middle- or ⌘-click (opened behind the tab); else the page's own new window.
    NewTab { tab: String, url: String, background: bool },
    /// The page didn't load (None: a new load started, the error is gone).
    Error { tab: String, error: Option<crate::browser_page::PageError> },
    /// The page asks the person something (a dialog, a sign-in, the camera…).
    Ask { ask: crate::browser_page::Ask },
    /// The page agreed to close (after `browser_view_try_close`).
    Closed { tab: String },
    /// A site the person allowed shows a notification (`host`: its site, with the port when it has one;
    /// `silent`: the site asked for no sound).
    Notify { tab: String, host: String, title: String, body: String, silent: bool },
    /// A pop-up the page opened without a click was blocked (`url`: "" when it had no web address).
    PopupBlocked { tab: String, host: String, url: String },
}

fn emit(app: &AppHandle, event: BrowserEvent) {
    let _ = app.emit_to("main", EVENT, event);
}

pub(crate) fn emit_error(app: &AppHandle, tab: &str, error: Option<crate::browser_page::PageError>) {
    emit(app, BrowserEvent::Error { tab: tab.into(), error });
}

pub(crate) fn emit_closed(app: &AppHandle, tab: &str) {
    emit(app, BrowserEvent::Closed { tab: tab.into() });
}

pub(crate) fn emit_ask(app: &AppHandle, ask: crate::browser_page::Ask) {
    emit(app, BrowserEvent::Ask { ask });
}

pub(crate) fn emit_notify(app: &AppHandle, tab: &str, host: &str, title: String, body: String, silent: bool) {
    emit(app, BrowserEvent::Notify { tab: tab.into(), host: host.into(), title, body, silent });
}

pub(crate) fn emit_popup(app: &AppHandle, tab: &str, host: &str, url: String) {
    emit(app, BrowserEvent::PopupBlocked { tab: tab.into(), host: host.into(), url });
}

// ------------------------------------------------------------------ what the tabs show

#[derive(Clone, PartialEq, Default)]
struct Shown {
    url: String,
    title: String,
    loading: bool,
    /// 0–100.
    progress: u8,
    can_back: bool,
    can_forward: bool,
    /// Requests the ad blocker stopped on this page.
    blocked: u32,
    /// Playing sound now, and muted (the tab's speaker icon).
    audible: bool,
    muted: bool,
}

/// Where the page last put a tab, so it can be put back after the inspector moved it.
#[derive(Clone)]
struct Placed {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    viewport: f64,
    window: Option<String>,
    area: Option<(f64, f64)>,
}

#[derive(Default)]
struct Tab {
    /// On screen now (watched more often).
    shown: bool,
    /// From the webview's callbacks (where there's no native way to ask).
    title: String,
    loading: bool,
    sent: Option<Shown>,
    placed: Option<Placed>,
    /// Times of the latest links that asked for a new tab (a page can't open them without end).
    opened: Vec<std::time::Instant>,
}

static TABS: Mutex<BTreeMap<String, Tab>> = Mutex::new(BTreeMap::new());

fn tabs() -> std::sync::MutexGuard<'static, BTreeMap<String, Tab>> {
    TABS.lock().unwrap_or_else(|e| e.into_inner())
}

/// What the webview itself says, where it can be asked (macOS).
struct Native {
    title: String,
    loading: bool,
    progress: f64,
    can_back: bool,
    can_forward: bool,
    audible: bool,
    muted: bool,
}

/// Sends the tab's state to the page when it differs from what was sent last.
fn report(app: &AppHandle, id: &str, url: String, native: Option<Native>) {
    let event = {
        let mut tabs = tabs();
        let Some(tab) = tabs.get_mut(id) else { return };
        let url = if url == "about:blank" { String::new() } else { url };
        let now = match native {
            Some(n) => Shown { url, title: n.title, loading: n.loading, progress: (n.progress.clamp(0.0, 1.0) * 100.0).round() as u8, can_back: n.can_back, can_forward: n.can_forward, blocked: crate::adblock::blocked(id), audible: n.audible, muted: n.muted },
            // No native answers: the callbacks' title and loading; back and forward are always offered.
            None => Shown { url, title: tab.title.clone(), loading: tab.loading, progress: if tab.loading { 30 } else { 100 }, can_back: true, can_forward: true, blocked: 0, audible: false, muted: false },
        };
        if tab.sent.as_ref() == Some(&now) {
            return;
        }
        tab.sent = Some(now.clone());
        BrowserEvent::State { tab: id.into(), url: now.url, title: now.title, loading: now.loading, progress: f64::from(now.progress) / 100.0, can_back: now.can_back, can_forward: now.can_forward, blocked: now.blocked, audible: now.audible, muted: now.muted }
    };
    emit(app, event);
}

/// Looks at one tab now (off the main thread: `url()` waits for it).
fn check(app: &AppHandle, id: &str) {
    let Some(view) = label_of(id).ok().and_then(|l| app.get_webview(&l)) else { return };
    read_native(app, &view, id);
}

#[cfg(target_os = "macos")]
fn read_native(app: &AppHandle, view: &Webview, id: &str) {
    let (app, id) = (app.clone(), id.to_string());
    let _ = view.with_webview(move |wv| {
        use objc2::rc::Retained;
        use objc2::runtime::AnyObject;
        use objc2_foundation::NSString;
        // SAFETY: on macOS `inner()` is the WKWebView, this runs on the main thread, and these
        // are its public properties.
        let native = unsafe {
            let web = &*(wv.inner() as *const AnyObject);
            // Read the URL here: wry's `url()` unwraps it and panics while a new webview has none yet.
            let address: Option<Retained<AnyObject>> = objc2::msg_send![web, URL];
            let url = match address {
                Some(a) => {
                    let text: Option<Retained<NSString>> = objc2::msg_send![&*a, absoluteString];
                    text.map(|t| t.to_string()).unwrap_or_default()
                }
                None => String::new(),
            };
            let title: Option<Retained<NSString>> = objc2::msg_send![web, title];
            let loading: bool = objc2::msg_send![web, isLoading];
            let progress: f64 = objc2::msg_send![web, estimatedProgress];
            let can_back: bool = objc2::msg_send![web, canGoBack];
            let can_forward: bool = objc2::msg_send![web, canGoForward];
            let (audible, muted) = audio_of(web);
            (url, Native { title: title.map(|t| t.to_string()).unwrap_or_default(), loading, progress, can_back, can_forward, audible, muted })
        };
        report(&app, &id, native.0, Some(native.1));
    });
}

/// WebKit's private `_isPlayingAudio` and `_mediaMutedState` (bit 0 = audio muted), each checked
/// with respondsToSelector: first; (false, false) where WebKit lacks them.
#[cfg(target_os = "macos")]
unsafe fn audio_of(web: &objc2::runtime::AnyObject) -> (bool, bool) {
    use objc2::runtime::Bool;
    use objc2::{msg_send, sel};
    let can_play: Bool = msg_send![web, respondsToSelector: sel!(_isPlayingAudio)];
    let audible = can_play.as_bool() && {
        let b: Bool = msg_send![web, _isPlayingAudio];
        b.as_bool()
    };
    let can_mute: Bool = msg_send![web, respondsToSelector: sel!(_mediaMutedState)];
    let muted = can_mute.as_bool() && {
        let state: usize = msg_send![web, _mediaMutedState];
        state & 1 != 0
    };
    (audible, muted)
}

#[cfg(not(target_os = "macos"))]
fn read_native(app: &AppHandle, view: &Webview, id: &str) {
    let url = view.url().map(|u| u.to_string()).unwrap_or_default();
    report(app, id, url, None);
}

/// One thread for all tabs: the one on screen is looked at five times a
/// second, the others every two seconds (a title can change in the background).
/// Debug builds: `$TMPDIR/forgor-dev-browser.js` (an expression) is evaluated in every browser
/// tab and its result printed to the log (pages can't report to Forgor themselves).
#[cfg(all(debug_assertions, target_os = "macos"))]
fn dev_probe(app: &AppHandle) {
    let path = std::env::temp_dir().join("forgor-dev-browser.js");
    let Ok(script) = std::fs::read_to_string(&path) else { return };
    let _ = std::fs::remove_file(&path);
    for (label, view) in app.webviews() {
        if !is_label(&label) {
            continue;
        }
        let script = script.clone();
        let _ = view.with_webview(move |wv| {
            use objc2::runtime::AnyObject;
            use objc2_foundation::NSString;
            let source = NSString::from_str(&format!("JSON.stringify((() => {{ try {{ return ({script}); }} catch (e) {{ return String(e); }} }})())"));
            let label = label.clone();
            let done = block2::RcBlock::new(move |result: *mut AnyObject, error: *mut AnyObject| {
                // SAFETY: WebKit hands an NSString (our JSON) or nil, and an NSError or nil.
                let text = unsafe { result.as_ref() }.map(|r| {
                    let d: objc2::rc::Retained<NSString> = unsafe { objc2::msg_send![r, description] };
                    d.to_string()
                });
                let err = unsafe { error.as_ref() }.map(|e| {
                    let d: objc2::rc::Retained<NSString> = unsafe { objc2::msg_send![e, description] };
                    d.to_string()
                });
                eprintln!("dev probe {label}: {} {}", text.unwrap_or_default(), err.unwrap_or_default());
            });
            // SAFETY: WKWebView's public evaluateJavaScript:completionHandler:, on the main thread.
            unsafe {
                let web = &*(wv.inner() as *const AnyObject);
                let () = objc2::msg_send![web, evaluateJavaScript: &*source, completionHandler: &*done];
            }
        });
    }
}

/// Checks (every 200 ms) a tab's webview must be left in WebKit's fullscreen window before it's put back.
const STRANDED_CHECKS: u32 = 5;

fn watch(app: &AppHandle) {
    static STARTED: std::sync::Once = std::sync::Once::new();
    let app = app.clone();
    STARTED.call_once(move || {
        std::thread::spawn(move || {
            let mut tick = 0u32;
            let mut stranded: std::collections::HashMap<String, u32> = std::collections::HashMap::new();
            loop {
                std::thread::sleep(std::time::Duration::from_millis(200));
                tick = tick.wrapping_add(1);
                #[cfg(all(debug_assertions, target_os = "macos"))]
                if tick % 5 == 0 {
                    dev_probe(&app);
                }
                let ids: Vec<(String, bool)> = tabs().iter().map(|(id, t)| (id.clone(), t.shown)).collect();
                for (id, shown) in ids {
                    if shown || tick % 10 == 0 {
                        check(&app, &id);
                    }
                    // Back from a page's fullscreen, WebKit can leave the webview in its hidden
                    // fullscreen window (windows.rs `Fullscreen::Stranded`): put it back in its tab.
                    // Only once it stays so (`STRANDED_CHECKS` in a row): going into fullscreen looks
                    // the same for a moment, and moving it then broke fullscreen.
                    if shown {
                        if let Some(view) = label_of(&id).ok().and_then(|l| app.get_webview(&l)) {
                            let left = crate::windows::fullscreen(&view) == crate::windows::Fullscreen::Stranded;
                            let n = stranded.entry(id.clone()).or_insert(0);
                            *n = if left { *n + 1 } else { 0 };
                            if *n >= STRANDED_CHECKS {
                                *n = 0;
                                #[cfg(debug_assertions)]
                                eprintln!("browser {id}: put back from WebKit's fullscreen window");
                                crate::windows::rescue(&view);
                                place_again(&app, &id);
                            }
                        }
                    }
                }
            }
        });
    });
}

// ------------------------------------------------------------------ what pages may ask

/// Who asked: a tab, or a pop-up window a tab opened.
#[derive(Clone)]
enum From {
    Tab(String),
    PopUp { label: String, tab: String },
}

impl From {
    fn tab(&self) -> &str {
        match self {
            From::Tab(tab) | From::PopUp { tab, .. } => tab,
        }
    }
}

/// How many links may ask for a new tab within `OPEN_WINDOW` (a page could otherwise open tabs without end).
const OPEN_LIMIT: usize = 8;
const OPEN_WINDOW: std::time::Duration = std::time::Duration::from_secs(10);

fn may_open(tab: &str) -> bool {
    let mut tabs = tabs();
    let Some(t) = tabs.get_mut(tab) else { return false };
    let now = std::time::Instant::now();
    t.opened.retain(|at| now.duration_since(*at) < OPEN_WINDOW);
    if t.opened.len() >= OPEN_LIMIT {
        return false;
    }
    t.opened.push(now);
    true
}

fn close_window(app: &AppHandle, label: &str) {
    let (app, label) = (app.clone(), label.to_string());
    std::thread::spawn(move || {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = crate::windows::close_webview_window(&window);
        }
    });
}

/// A `forgor-browser://…` address from PAGE_SCRIPT.
fn asked(app: &AppHandle, from: &From, url: &Url) {
    let param = |key: &str| url.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v.into_owned());
    let tab = from.tab().to_string();
    match (url.host_str().unwrap_or_default(), from) {
        ("close", From::PopUp { label, .. }) => close_window(app, label),
        ("shortcut", From::PopUp { label, .. }) => {
            if param("id").as_deref() == Some("close-tab") {
                close_window(app, label);
            }
        }
        ("shortcut", From::Tab(_)) => {
            if let Some(id) = param("id").filter(|id| PASSED_SHORTCUTS.contains(&id.as_str())) {
                // Search and quick open are in Forgor's page: it gets the keys.
                if matches!(id.as_str(), "search" | "quick-open") {
                    focus_main(app);
                }
                emit(app, BrowserEvent::Shortcut { tab, id });
            }
        }
        ("do", From::Tab(_)) => {
            if let Some(id) = param("id").filter(|id| COMMANDS.contains(&id.as_str())) {
                // The find bar and the address bar are in Forgor's page.
                if matches!(id.as_str(), "find" | "address" | "new-tab") {
                    focus_main(app);
                }
                emit(app, BrowserEvent::Command { tab, id });
            }
        }
        ("found", From::Tab(_)) => {
            let num = |key: &str| param(key).and_then(|v| v.parse::<u32>().ok()).unwrap_or(0).min(100_000);
            emit(app, BrowserEvent::Found { tab, count: num("count"), index: num("index") });
        }
        ("open", _) => {
            if let Some(link) = param("id").and_then(|u| web_address(&u).ok()) {
                if may_open(&tab) {
                    emit(app, BrowserEvent::NewTab { tab, url: link.to_string(), background: true });
                }
            }
        }
        _ => {}
    }
}

fn focus_main(app: &AppHandle) {
    if let Some(main) = app.get_webview("main") {
        let _ = main.set_focus();
    }
}

/// Web pages load; `forgor-browser:` is the page asking Forgor something; mail links open outside.
fn navigation_allowed(app: &AppHandle, from: &From, url: &Url) -> bool {
    match url.scheme() {
        "https" | "http" | "about" | "blob" | "data" => true,
        // A downloaded PDF or picture shown in the tab, nothing else on disk.
        "file" => url.to_file_path().is_ok_and(|p| crate::downloads::viewable(app, &p)),
        SCHEME => {
            asked(app, from, url);
            false
        }
        _ => {
            open_outside(app, url);
            false
        }
    }
}

/// A new window a page asked for. With a size it's a pop-up (a sign-in
/// window): a real window made with the settings WebKit hands us, so the page
/// that opened it keeps its handle on it. Anything else is a link for a new tab.
fn new_window(app: &AppHandle, tab: &str, url: Url, features: tauri::webview::NewWindowFeatures) -> tauri::webview::NewWindowResponse<tauri::Wry> {
    if features.size().is_some() {
        match pop_up(app, tab, features) {
            Ok(window) => return tauri::webview::NewWindowResponse::Create { window },
            Err(e) => eprintln!("Browser: couldn't open the page's window: {e}"),
        }
    }
    if matches!(url.scheme(), "http" | "https") {
        if may_open(tab) {
            emit(app, BrowserEvent::NewTab { tab: tab.into(), url: url.to_string(), background: false });
        }
    } else {
        open_outside(app, &url);
    }
    tauri::webview::NewWindowResponse::Deny
}

/// A pop-up window of a page (remote like the tabs: its label matches no capability).
fn pop_up(app: &AppHandle, tab: &str, features: tauri::webview::NewWindowFeatures) -> Result<tauri::WebviewWindow, String> {
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);
    let label = format!("browser-pop-up-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    let from = From::PopUp { label: label.clone(), tab: tab.to_string() };
    let nav_app = app.clone();
    let link_app = app.clone();
    let link_tab = tab.to_string();
    let mut builder = tauri::WebviewWindowBuilder::new(app, label, WebviewUrl::External("about:blank".parse().map_err(|e: url::ParseError| e.to_string())?))
        .window_features(features)
        .title("Browser")
        // Web Inspector: only browser tabs and the HubSpot tab have it in release builds (Cargo feature `devtools`).
        .devtools(cfg!(debug_assertions))
        .disable_drag_drop_handler()
        .on_navigation(move |url| navigation_allowed(&nav_app, &from, url))
        .on_download(crate::downloads::handler(app.clone(), "Browser"))
        .on_new_window(move |url, features| new_window(&link_app, &link_tab, url, features))
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(if title.trim().is_empty() { "Browser" } else { &title });
        });
    if let Some(ua) = user_agent() {
        builder = builder.user_agent(&ua);
    }
    let window = builder.build().map_err(|e| e.to_string())?;
    // Pages place it from where they think their browser window is.
    let _ = window.center();
    Ok(window)
}

// ------------------------------------------------------------------ the tabs' webviews

static CREATING: Mutex<()> = Mutex::new(());

/// The tab's webview, made (hidden) at `url` when it doesn't exist yet.
fn ensure(app: &AppHandle, id: &str, url: Option<&str>, private: bool) -> Result<Webview, String> {
    let _creating = CREATING.lock().unwrap_or_else(|e| e.into_inner());
    let label = label_of(id)?;
    if let Some(view) = app.get_webview(&label) {
        return Ok(view);
    }
    let window = app.get_window("main").ok_or("No main window.")?;
    let first = url.map(|u| tab_address(app, u)).transpose()?;
    let blank: Url = "about:blank".parse().map_err(|e: url::ParseError| e.to_string())?;
    // A file is loaded once the webview exists (WebKit loads files with its own call).
    let start = first.clone().filter(|u| u.scheme() != "file").unwrap_or(blank);
    let from = From::Tab(id.to_string());
    let nav_app = app.clone();
    let popup_app = app.clone();
    let (load_id, title_id, popup_id) = (id.to_string(), id.to_string(), id.to_string());
    let mut builder = WebviewBuilder::new(&label, WebviewUrl::External(start))
        // The inspector button (`browser_view_devtools`).
        .devtools(true)
        .disable_drag_drop_handler()
        .initialization_script_for_all_frames(PAGE_SCRIPT)
        .initialization_script(NATIVE_DIALOGS_SCRIPT)
        // Trackpad swipes: the page's own history (swipe.rs).
        .initialization_script(&crate::swipe::page_history())
        // `Notification` for sites (browser_page.rs swaps it when the person's choices change).
        .initialization_script(&crate::browser_page::notify_script(private))
        .on_page_load(move |_, payload| {
            if let Some(tab) = tabs().get_mut(&load_id) {
                tab.loading = matches!(payload.event(), tauri::webview::PageLoadEvent::Started);
            }
        })
        .on_document_title_changed(move |_, title| {
            if let Some(tab) = tabs().get_mut(&title_id) {
                tab.title = title;
            }
        })
        .on_navigation(move |url| navigation_allowed(&nav_app, &from, url))
        .on_download(crate::downloads::handler(app.clone(), "Browser"))
        .on_new_window(move |url, features| new_window(&popup_app, &popup_id, url, features));
    if let Some(ua) = user_agent() {
        builder = builder.user_agent(&ua);
    }
    // macOS asks the person (browser_page.rs); elsewhere the webview would hand them over.
    if !cfg!(target_os = "macos") {
        builder = builder.initialization_script_for_all_frames(NO_CAPTURE_SCRIPT);
    }
    // Cookies and site data apart from the Slack/Gmail/Calendar/HubSpot tabs (macOS 14+);
    // a private tab's are never written to disk.
    builder = if private { builder.incognito(true) } else { builder.data_store_identifier(crate::browser_page::STORE) };
    crate::browser_page::set_app(app);
    crate::adblock::set_app(app);
    crate::passwords::set_app(app);
    let size = window
        .inner_size()
        .ok()
        .zip(window.scale_factor().ok())
        .map(|(s, f)| LogicalSize::new(s.width as f64 / f, s.height as f64 / f))
        .unwrap_or(LogicalSize::new(1200.0, 800.0));
    tabs().entry(id.to_string()).or_default();
    let view = match window.add_child(builder, LogicalPosition::new(0.0, 0.0), size) {
        Ok(view) => view,
        Err(e) => {
            tabs().remove(id);
            return Err(e.to_string());
        }
    };
    crate::browser_page::install(&view, id, private);
    crate::inspector::prepare_soon(&view);
    crate::code_view::park(&view)?;
    if let Some(file) = first.filter(|u| u.scheme() == "file") {
        load(&view, file)?;
    }
    watch(app);
    Ok(view)
}

/// Shows the tab over its page's area; the first time, its webview is made and loads `url`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn browser_view_place(
    app: AppHandle,
    webview: Webview,
    id: String,
    url: Option<String>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    viewport: f64,
    window: Option<String>,
    area_x: Option<f64>,
    area_width: Option<f64>,
    private: Option<bool>,
) -> Result<(), String> {
    only_main(&webview)?;
    let host = crate::windows::host(&app, window.as_deref())?;
    let view = ensure(&app, &id, url.as_deref(), private.unwrap_or(false))?;
    if let Some(tab) = tabs().get_mut(&id) {
        tab.shown = true;
        tab.placed = Some(Placed { x, y, width, height, viewport, window, area: area_x.zip(area_width) });
    }
    crate::windows::place_in(&view, &host, x, y, width, height, viewport, area_x.zip(area_width))
}

#[tauri::command]
pub async fn browser_view_hide(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(tab) = tabs().get_mut(&id) {
        tab.shown = false;
    }
    if let Some(view) = app.get_webview(&label_of(&id)?) {
        crate::code_view::park(&view)?;
        crate::windows::focus_page(&app, &view);
    }
    Ok(())
}

fn close(app: &AppHandle, id: &str) {
    tabs().remove(id);
    crate::browser_page::forget_tab(app, id);
    crate::adblock::forget_tab(id);
    let Ok(label) = label_of(id) else { return };
    crate::snapshot::forget(&label);
    if let Some(view) = app.get_webview(&label) {
        let _ = crate::windows::close_webview(&view);
    }
}

/// The tab was closed: its page goes too.
#[tauri::command]
pub async fn browser_view_close(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    only_main(&webview)?;
    label_of(&id)?;
    close(&app, &id);
    Ok(())
}

/// Every browser tab's page closed, except `keep` (the plugin started or was switched off:
/// pages of tabs that are gone must not keep running).
#[tauri::command]
pub async fn browser_view_close_others(app: AppHandle, webview: Webview, keep: Vec<String>) -> Result<(), String> {
    only_main(&webview)?;
    let open: Vec<String> = app.webviews().keys().filter(|l| is_label(l)).filter_map(|l| l.strip_prefix(PREFIX).map(String::from)).collect();
    for id in open {
        if !keep.contains(&id) {
            close(&app, &id);
        }
    }
    Ok(())
}

/// Loads an address in a tab that has a webview (a tab without one gets it when it's placed).
#[tauri::command]
pub async fn browser_view_open(app: AppHandle, webview: Webview, id: String, url: String) -> Result<(), String> {
    only_main(&webview)?;
    let url = tab_address(&app, &url)?;
    match app.get_webview(&label_of(&id)?) {
        Some(view) => load(&view, url),
        None => Ok(()),
    }
}

/// Back, forward, reload or stop.
#[tauri::command]
pub async fn browser_view_go(app: AppHandle, webview: Webview, id: String, to: String) -> Result<(), String> {
    only_main(&webview)?;
    let view = view_of(&app, &id)?;
    match to.as_str() {
        "back" => view.eval("history.back()").map_err(|e| e.to_string()),
        "forward" => view.eval("history.forward()").map_err(|e| e.to_string()),
        "reload" => view.reload().map_err(|e| e.to_string()),
        "stop" => view.eval("window.stop()").map_err(|e| e.to_string()),
        _ => Err("Unknown direction.".into()),
    }
}

/// Gives the tab's page the keys (the find bar or address bar is done).
#[tauri::command]
pub async fn browser_view_focus(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(&label_of(&id)?) {
        view.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The page's own zoom (⌘+ / ⌘− in the page; the plugin remembers it per site).
#[tauri::command]
pub async fn browser_view_zoom(app: AppHandle, webview: Webview, id: String, zoom: f64) -> Result<(), String> {
    only_main(&webview)?;
    if !zoom.is_finite() {
        return Err("Not a zoom level.".into());
    }
    view_of(&app, &id)?.set_zoom(zoom.clamp(0.3, 5.0)).map_err(|e| e.to_string())
}

/// Mutes or unmutes the tab's sound (its speaker icon, "Mute tab"): WebKit's private
/// `_setPageMuted:`, keeping the other bits of `_mediaMutedState` (camera, screen sharing).
#[tauri::command]
pub async fn browser_view_mute(app: AppHandle, webview: Webview, id: String, muted: bool) -> Result<(), String> {
    only_main(&webview)?;
    let view = view_of(&app, &id)?;
    #[cfg(target_os = "macos")]
    view.with_webview(move |wv| {
        use objc2::runtime::{AnyObject, Bool};
        use objc2::{msg_send, sel};
        // SAFETY: the WKWebView on the main thread; both private selectors checked first.
        unsafe {
            let web = &*(wv.inner() as *const AnyObject);
            let can_read: Bool = msg_send![web, respondsToSelector: sel!(_mediaMutedState)];
            let can_set: Bool = msg_send![web, respondsToSelector: sel!(_setPageMuted:)];
            if !can_read.as_bool() || !can_set.as_bool() {
                return;
            }
            let state: usize = msg_send![web, _mediaMutedState];
            let next = if muted { state | 1 } else { state & !1 };
            let () = msg_send![web, _setPageMuted: next];
        }
    })
    .map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "macos"))]
    let _ = (view, muted);
    // The speaker icon follows at once.
    check(&app, &id);
    Ok(())
}

/// Searches the page for `text` (the find bar): `fresh` = the text changed.
#[tauri::command]
pub async fn browser_view_find(app: AppHandle, webview: Webview, id: String, text: String, backwards: bool, fresh: bool) -> Result<(), String> {
    only_main(&webview)?;
    let view = view_of(&app, &id)?;
    let text: String = text.chars().take(500).collect();
    let arg = serde_json::to_string(&text).map_err(|e| e.to_string())?;
    view.eval(format!("window.__forgorFind && window.__forgorFind({arg}, {backwards}, {fresh})")).map_err(|e| e.to_string())
}

/// Puts the tab back where the page last placed it (the inspector moved it).
/// The person answered a page's question (`ok`: OK / Allow / Sign in / Leave; `mute`: no
/// more dialogs from this tab's page).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn browser_view_answer(app: AppHandle, webview: Webview, ask: u64, ok: bool, text: Option<String>, user: Option<String>, password: Option<String>, mute: Option<bool>) -> Result<(), String> {
    only_main(&webview)?;
    crate::browser_page::answer(&app, ask, ok, text.unwrap_or_default(), user.unwrap_or_default(), password.unwrap_or_default(), mute.unwrap_or(false))
}

/// The person closes the tab: true = close it now; false = the page is asked first
/// ("Leave this page?") and a `closed` event follows when it may go.
#[tauri::command]
pub async fn browser_view_try_close(app: AppHandle, webview: Webview, id: String) -> Result<bool, String> {
    only_main(&webview)?;
    match app.get_webview(&label_of(&id)?) {
        Some(view) => crate::browser_page::try_close(&view, &id),
        None => Ok(true),
    }
}

/// The questions still waiting (the main page reloaded).
#[tauri::command]
pub async fn browser_view_asks(webview: Webview) -> Result<Vec<crate::browser_page::Ask>, String> {
    only_main(&webview)?;
    Ok(crate::browser_page::waiting())
}

/// "Proceed anyway": the certificate that just failed for `host` in this tab is accepted
/// until Forgor quits; the page then loads the address again.
#[tauri::command]
pub async fn browser_view_trust(app: AppHandle, webview: Webview, id: String, url: String) -> Result<(), String> {
    only_main(&webview)?;
    let url = web_address(&url)?;
    let host = url.host_str().ok_or("No host.")?.to_string();
    crate::browser_page::trust(&id, &host)?;
    view_of(&app, &id)?.navigate(url).map_err(|e| e.to_string())
}

/// The pages before and after the current one (the back/forward buttons' lists).
#[tauri::command]
pub async fn browser_view_history(app: AppHandle, webview: Webview, id: String) -> Result<crate::browser_page::TabHistory, String> {
    only_main(&webview)?;
    crate::browser_page::history(&view_of(&app, &id)?)
}

/// Goes `offset` pages back (negative) or forward.
#[tauri::command]
pub async fn browser_view_go_to(app: AppHandle, webview: Webview, id: String, offset: i32) -> Result<(), String> {
    only_main(&webview)?;
    if offset == 0 {
        return Ok(());
    }
    crate::browser_page::go_to(&view_of(&app, &id)?, offset as isize)
}

/// Which sites may show notifications (host → "allow" | "block"): all of the person's
/// choices, at start and whenever one changes.
#[tauri::command]
pub async fn browser_notify_permissions(app: AppHandle, webview: Webview, choices: BTreeMap<String, String>) -> Result<(), String> {
    only_main(&webview)?;
    crate::browser_page::set_notify_choices(&app, choices);
    Ok(())
}

/// Sites whose pages may open pop-ups without a click (kept), and private tabs' own choices.
#[tauri::command]
pub async fn browser_popup_choices(app: AppHandle, webview: Webview, allowed: Vec<String>, private_allowed: Vec<String>, private_blocked: Vec<String>) -> Result<(), String> {
    only_main(&webview)?;
    crate::browser_page::set_popup_choices(&app, allowed, private_allowed, private_blocked);
    Ok(())
}

/// Whether browser tabs keep their cookies apart (macOS 14+): clearing is only offered then.
#[tauri::command]
pub async fn browser_data_own(app: AppHandle, webview: Webview) -> Result<bool, String> {
    only_main(&webview)?;
    Ok(crate::browser_page::own_store(&app))
}

/// Clears the browser tabs' cookies/site data and/or cache changed since `since` (ms since 1970; 0 = all).
#[tauri::command]
pub async fn browser_data_clear(app: AppHandle, webview: Webview, since: f64, cookies: bool, cache: bool) -> Result<(), String> {
    only_main(&webview)?;
    tauri::async_runtime::spawn_blocking(move || crate::browser_page::clear(&app, (since / 1000.0).max(0.0), cookies, cache)).await.map_err(|e| e.to_string())?
}

/// Clears one site's cookies and data.
#[tauri::command]
pub async fn browser_data_clear_site(app: AppHandle, webview: Webview, host: String) -> Result<(), String> {
    only_main(&webview)?;
    tauri::async_runtime::spawn_blocking(move || crate::browser_page::clear_site(&app, host)).await.map_err(|e| e.to_string())?
}

fn place_again(app: &AppHandle, id: &str) {
    let Some(p) = tabs().get(id).and_then(|t| t.placed.clone()) else { return };
    let Ok(label) = label_of(id) else { return };
    let (Some(view), Ok(host)) = (app.get_webview(&label), crate::windows::host(app, p.window.as_deref())) else { return };
    let _ = crate::windows::place_in(&view, &host, p.x, p.y, p.width, p.height, p.viewport, p.area);
}

/// Opens or closes the Web Inspector for the page in the tab. Docked, it stays
/// inside the tab's area (inspector.rs); where WebKit can't do that, it's put
/// in a window of its own (hubspot_view.rs's `detach_inspector`).
#[tauri::command]
pub async fn browser_view_devtools(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    only_main(&webview)?;
    let view = view_of(&app, &id)?;
    if view.is_devtools_open() {
        view.close_devtools();
        return Ok(());
    }
    if crate::inspector::prepare(&view) {
        view.open_devtools();
        return Ok(());
    }
    view.open_devtools();
    let label = label_of(&id)?;
    tauri::async_runtime::spawn(async move {
        let done = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        for _ in 0..40 {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            let Some(view) = app.get_webview(&label) else { return };
            let _ = crate::hubspot_view::detach_inspector(&view, done.clone());
            if done.load(std::sync::atomic::Ordering::SeqCst) {
                break;
            }
        }
        // Detaching gives the webview its old frame back a moment later.
        for wait in [50, 300, 800] {
            tokio::time::sleep(std::time::Duration::from_millis(wait)).await;
            let (again, id) = (app.clone(), id.clone());
            let _ = app.run_on_main_thread(move || place_again(&again, &id));
        }
    });
    Ok(())
}

/// TEMP debug (fullscreen gets no clicks): prints the app's windows and each browser tab's view chain.
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_ids_are_tabs() {
        assert_eq!(label_of("a1b2c3").unwrap(), "browser-a1b2c3");
        for bad in ["", "A1", "a-b", "../main", "pop-up-1", "a b", &"a".repeat(33)] {
            assert!(label_of(bad).is_err(), "{bad}");
        }
        assert!(is_label("browser-abc123"));
        // A page's pop-up window is not a tab (no pictures, no commands).
        assert!(!is_label("browser-pop-up-1"));
        assert!(!is_label("hubspot"));
        assert!(!is_label("main"));
    }

    #[test]
    fn only_web_addresses_load() {
        assert!(web_address("https://example.com/a?b=1").is_ok());
        assert!(web_address(" http://localhost:3000 ").is_ok());
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "tauri://localhost", "forgor-browser://do?id=find", "example.com", ""] {
            assert!(web_address(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_page_cannot_open_tabs_without_end() {
        tabs().insert("limit".into(), Tab::default());
        for _ in 0..OPEN_LIMIT {
            assert!(may_open("limit"));
        }
        assert!(!may_open("limit"));
        assert!(!may_open("no-such-tab"));
        tabs().remove("limit");
    }

    #[test]
    fn what_a_page_may_ask_is_on_the_lists() {
        // Every id PAGE_SCRIPT sends: s("…") is a Forgor shortcut, d("…") one of the browser's own.
        let ids = |call: &str| -> Vec<String> {
            PAGE_SCRIPT.split(call).skip(1).filter_map(|rest| rest.strip_prefix('"')).filter_map(|rest| rest.split('"').next()).map(String::from).collect()
        };
        for id in ids("s(") {
            assert!(PASSED_SHORTCUTS.contains(&id.as_str()) || id == "tab-", "{id}");
        }
        for id in ids("d(") {
            assert!(COMMANDS.contains(&id.as_str()), "{id}");
        }
        assert!(ids("s(").iter().any(|id| id == "close-tab"));
        assert!(ids("d(").iter().any(|id| id == "find"));
    }
}
