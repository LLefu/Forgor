//! Google Calendar plugin: Google Calendar's own web app (calendar.google.com)
//! and Google Meet (meet.google.com) as two child webviews, like Gmail Forgor's
//! (gmail_view.rs; slack_view.rs explains the safety model: remote pages with no
//! capabilities, commands that only answer the main webview).
//!
//! - `calendar`: made hidden when the plugin starts (opening the tab is instant).
//!   A Meet link it opens (Join with Google Meet, a link in an event) goes to the
//!   Meet tab instead of a browser window: `calendar://event` kind `meet`.
//! - `meet`: made when a call is opened (the meeting bar's Join, Calendar's
//!   link), closed when its tab closes. Camera and microphone are granted (wry
//!   grants capture requests; the Permissions API is told so, like Slack's
//!   huddles). Its page tells Forgor when a call is connected (an
//!   RTCPeerConnection in state "connected", so it doesn't depend on Meet's
//!   language or markup): kind `call`, for the tab's and the meeting bar's
//!   highlight.
//!
//! Both pages talk to Forgor through one command, `plugin:calendar-page|signal`
//! (capabilities/calendar.json): Forgor's shortcuts pressed inside them, and the
//! call state from Meet.

use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewBuilder, WebviewUrl};
use crate::access::only_main;

use crate::gcal::meet_link;
use crate::slack_view::{open_outside, user_agent};

const CALENDAR: &str = "calendar";
const MEET: &str = "meet";
const CALENDAR_HOME: &str = "https://calendar.google.com/calendar/u/0/r";
const MEET_HOME: &str = "https://meet.google.com/";

/// Before the pages' own scripts: their desktop notifications stay off (Forgor's meeting bar
/// is the reminder; Tauri's notification plugin would otherwise put in one that asks Forgor's
/// IPC and is refused). Microphone and camera read as granted (wry grants every capture
/// request, but WebKit answers "prompt" forever, and Meet then says it has no access).
const PAGE_SCRIPT: &str = r#"
(() => {
  if (window.top !== window) return;
  class ForgorNotification extends EventTarget {
    static get permission() { return "denied"; }
    static requestPermission(cb) {
      if (typeof cb === "function") cb("denied");
      return Promise.resolve("denied");
    }
    constructor() { super(); throw new TypeError("Notifications are Forgor's"); }
  }
  Object.freeze(ForgorNotification);
  Object.defineProperty(window, "Notification", { get: () => ForgorNotification, set() {}, configurable: false, enumerable: true });
  // Calendar's "Join with Google Meet" can open an empty window first and only then send it to the
  // call (Closure's goog.window.open: `window.open("")`, then `location.href = …` or, without a
  // referrer, `document.write('<meta http-equiv="refresh" content="0; url=…">')`). Forgor never
  // makes that empty window (Rust's on_new_window sees about:blank and refuses it), so window.open
  // returned null, Calendar's next line threw and the button did nothing. Here an empty open gets a
  // stand-in whose address, once given, goes to a real window.open, which Rust sends to the Meet tab
  // (or the browser).
  if (location.origin === "https://calendar.google.com") {
    const open = window.open;
    const unescape = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
    window.open = function (url, target, features) {
      const empty = url === undefined || url === null || String(url) === "" || String(url) === "about:blank";
      if (!empty) return open.apply(window, arguments);
      let sent = false;
      const go = (to) => {
        if (sent || to === undefined || to === null) return;
        const href = String(to);
        if (!href || href === "about:blank") return;
        sent = true;
        try { open.call(window, new URL(href, location.href).href, "_blank"); } catch (_) {}
      };
      const loc = {
        assign: go,
        replace: go,
        reload() {},
        get href() { return "about:blank"; },
        set href(to) { go(to); },
        toString() { return "about:blank"; },
      };
      const write = (...parts) => {
        const html = parts.join("");
        const m = /http-equiv\s*=\s*["']?refresh[^>]*content\s*=\s*["']?\s*\d*\s*;?\s*url\s*=\s*([^"'>\s]+)/i.exec(html);
        if (m) go(unescape(m[1]));
      };
      const stand = {
        closed: false,
        opener: null,
        close() { stand.closed = true; },
        focus() {},
        blur() {},
        postMessage() {},
        document: { write, writeln: write, open() { return stand.document; }, close() {} },
        get location() { return loc; },
        set location(to) { go(to); },
      };
      return stand;
    };
  }
  const ALWAYS = ["microphone", "camera"];
  if (navigator.permissions && navigator.permissions.query) {
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (d) =>
      d && ALWAYS.includes(d.name)
        ? Promise.resolve({ name: d.name, state: "granted", status: "granted", onchange: null, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } })
        : query(d);
  }
})();
"#;

/// Meet only: whether a call is connected, sent when it changes (and every 5 s while the page
/// runs, so a Forgor reload hears it again). A connected RTCPeerConnection is a call; the
/// lobby (camera preview) has none.
const CALL_SCRIPT: &str = r#"
(() => {
  if (window.top !== window || location.origin !== "https://meet.google.com") return;
  const Native = window.RTCPeerConnection;
  if (!Native) return;
  const live = new Set();
  // Connections that were connected: one of those closing (and none connected after) = you left
  // the call (Meet closes its connections on Leave; a network hiccup only "disconnects" them).
  const wasConnected = new WeakSet();
  let hungUp = false;
  window.RTCPeerConnection = new Proxy(Native, {
    construct(target, args) {
      const pc = Reflect.construct(target, args);
      live.add(pc);
      return pc;
    },
  });
  let last = null;
  const tell = (force) => {
    for (const pc of [...live]) {
      if (pc.connectionState === "connected") wasConnected.add(pc);
      if (pc.connectionState === "closed") {
        if (wasConnected.has(pc)) hungUp = true;
        live.delete(pc);
      }
    }
    const on = [...live].some((pc) => pc.connectionState === "connected");
    if (on) hungUp = false;
    const left = !on && hungUp;
    const now = on ? "on" : left ? "left" : "off";
    if (!force && now === last) return;
    last = now;
    try {
      const ipc = window.__TAURI_INTERNALS__;
      if (ipc && ipc.invoke) ipc.invoke("plugin:calendar-page|signal", { what: "call", data: { on, left } }).catch(() => {});
    } catch (_) {}
  };
  setInterval(() => tell(false), 1000);
  setInterval(() => tell(true), 5000);
  window.addEventListener("pagehide", () => {
    last = null;
    try { window.__TAURI_INTERNALS__.invoke("plugin:calendar-page|signal", { what: "call", data: { on: false } }); } catch (_) {}
  });
})();
"#;

/// Forgor shortcuts the pages don't use themselves (⌘W closes the tab…), sent to Forgor.
/// Calendar's and Meet's own keys (single letters, ⌘D/⌘E in a call) stay theirs.
const SHORTCUT_SCRIPT: &str = r#"
(() => {
  if (window.top !== window) return;
  if (location.origin !== "https://calendar.google.com" && location.origin !== "https://meet.google.com") return;
  const mac = /Mac/.test(navigator.platform);
  window.addEventListener("keydown", (e) => {
    const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const plainMod = mod && !e.altKey && !e.shiftKey;
    const moveMods = mac ? e.metaKey && e.ctrlKey && !e.altKey && !e.shiftKey : e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey;
    const tabMods = mac && e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey;
    const digitMods = mac ? e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey : e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
    let id = null;
    if (plainMod && e.code === "KeyW") id = "close-tab";
    else if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === "Tab") id = e.shiftKey ? "previous-tab" : "next-tab";
    else if (!mac && e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && (e.key === "PageDown" || e.key === "PageUp")) id = e.key === "PageDown" ? "next-tab" : "previous-tab";
    else if (tabMods && (e.key === "ArrowRight" || e.key === "ArrowLeft")) id = e.key === "ArrowRight" ? "next-tab" : "previous-tab";
    else if (moveMods && (e.key === "ArrowRight" || e.key === "ArrowLeft")) id = e.key === "ArrowRight" ? "move-tab-next-split" : "move-tab-previous-split";
    else if (digitMods && /^Digit[0-9]$/.test(e.code)) id = "tab-" + e.code.slice(5);
    else if (plainMod && e.code === "Backslash") id = "split-right";
    else if (mod && e.shiftKey && !e.altKey && e.code === "KeyF") id = "search";
    if (!id) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    try {
      const ipc = window.__TAURI_INTERNALS__;
      if (ipc && ipc.invoke) ipc.invoke("plugin:calendar-page|signal", { what: "shortcut", data: { id } }).catch(() => {});
    } catch (_) {}
  }, true);
})();
"#;

/// Shortcut ids the pages may send (anything else is ignored).
const PASSED_SHORTCUTS: &[&str] = &[
    "search",
    "close-tab",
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

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum CalendarEvent {
    Shortcut { id: String },
    /// A Meet link opened from Calendar's page: the Meet tab opens it.
    Meet { url: String },
    /// Meet's page: a call is connected (or not any more; `left`: its connections were closed,
    /// i.e. you left the call, rather than lost for a moment).
    Call { on: bool, left: bool },
}

/// The inline plugin with the one command the pages may call (build.rs,
/// capabilities/calendar.json: these two webviews, on their own sites only).
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("calendar-page").invoke_handler(tauri::generate_handler![signal]).build()
}

fn on_site(view: &Webview, label: &str, host: &str) -> bool {
    view.label() == label && view.url().is_ok_and(|u| u.scheme() == "https" && u.host_str() == Some(host))
}

#[tauri::command]
fn signal(app: AppHandle, webview: Webview, what: String, data: serde_json::Value) -> Result<(), String> {
    let calendar = on_site(&webview, CALENDAR, "calendar.google.com");
    let meet = on_site(&webview, MEET, "meet.google.com");
    if !calendar && !meet {
        return Err("Not allowed from this page.".into());
    }
    let event = match what.as_str() {
        "shortcut" => match data.get("id").and_then(|v| v.as_str()) {
            Some(id) if PASSED_SHORTCUTS.contains(&id) => CalendarEvent::Shortcut { id: id.into() },
            _ => return Ok(()),
        },
        // Debug builds: a dev script (`$TMPDIR/forgor-dev-calendar.js`) reports what it found.
        "probe" if cfg!(debug_assertions) => {
            let path = std::env::temp_dir().join(if meet { "forgor-meet-probe.json" } else { "forgor-calendar-probe.json" });
            std::fs::write(&path, serde_json::to_string_pretty(&data).unwrap_or_default()).map_err(|e| e.to_string())?;
            return Ok(());
        }
        "call" if meet => {
            let on = data.get("on").and_then(|v| v.as_bool()).unwrap_or(false);
            let left = !on && data.get("left").and_then(|v| v.as_bool()).unwrap_or(false);
            IN_CALL.store(on, Ordering::Relaxed);
            CalendarEvent::Call { on, left }
        }
        _ => return Ok(()),
    };
    app.emit_to("main", "calendar://event", event).map_err(|e| e.to_string())
}

static IN_CALL: AtomicBool = AtomicBool::new(false);
static CALENDAR_SIGN_IN: AtomicBool = AtomicBool::new(false);
static MEET_SIGN_IN: AtomicBool = AtomicBool::new(false);

/// What a tab may show as its page: its own site, and Google's sign-in (with a company's SSO
/// right after it). Like Gmail's `page_allowed`.
fn page_allowed(url: &Url, site: &str, after_sign_in: bool) -> (bool, bool) {
    let host = url.host_str().unwrap_or("");
    let sign_in = matches!(host, "accounts.google.com" | "accounts.youtube.com" | "gds.google.com")
        || (host == "www.google.com" && (url.path().starts_with("/accounts") || url.path().starts_with("/a/")));
    match url.scheme() {
        "about" | "blob" | "data" => (true, after_sign_in),
        "https" if host == site => (true, false),
        "https" if sign_in => (true, true),
        "https" if after_sign_in && !host.ends_with(".google.com") => (true, true),
        _ => (false, after_sign_in),
    }
}

/// Signed out, Google sends the tab to its product page; going back would redirect there
/// again (each time opening the browser), so the tab goes to Google's sign-in.
fn sign_in_instead(view: &Webview, home: &str) {
    let _ = view.eval(format!("location.replace({})", serde_json::to_string(&crate::outside::google_sign_in(home)).unwrap_or_default()));
}

fn go_back(view: &Webview, home: &str) {
    let _ = view.eval(format!("history.length > 1 ? history.back() : location.replace({})", serde_json::to_string(home).unwrap_or_default()));
}

/// A Meet link, also behind Google's redirect (`www.google.com/url?q=…`), an account chooser or
/// sign-in (`accounts.google.com/…?continue=…`) or Outlook's Safe Links; with the Google account it
/// asks for (`authuser`: a number or an address), so the call opens in that account.
pub(crate) fn meet_in(s: &str) -> Option<(String, Option<String>)> {
    meet_in_at(s, 0)
}

fn meet_in_at(s: &str, depth: u8) -> Option<(String, Option<String>)> {
    if s.len() > 4000 {
        return None;
    }
    let url = Url::parse(s).ok()?;
    if let Some(link) = meet_link(s) {
        let user = url.query_pairs().find(|(k, _)| k == "authuser").map(|(_, v)| v.into_owned()).filter(|v| {
            (!v.is_empty() && v.len() <= 2 && v.chars().all(|c| c.is_ascii_digit())) || crate::gmail::valid_email(v)
        });
        return Some((link, user));
    }
    if depth >= 3 || url.scheme() != "https" {
        return None;
    }
    let host = url.host_str()?.to_ascii_lowercase();
    let keys: &[&str] = if (host == "www.google.com" || host == "google.com") && url.path() == "/url" {
        &["q", "url"]
    } else if host == "accounts.google.com" {
        &["continue"]
    } else if host.ends_with(".safelinks.protection.outlook.com") {
        &["url"]
    } else {
        return None;
    };
    let inner = url.query_pairs().find(|(k, _)| keys.contains(&k.as_ref()))?.1.into_owned();
    meet_in_at(inner.trim(), depth + 1)
}

/// The account each call was opened with from Calendar's page (Meet code → `authuser`), so
/// `meet_view_open` (which gets the plain link back from the page) opens it in that account.
static MEET_ACCOUNTS: std::sync::Mutex<Vec<(String, String)>> = std::sync::Mutex::new(Vec::new());

/// A Meet link from Calendar's page: remembered with its account, then the Meet tab opens it.
fn to_meet_tab(app: &AppHandle, meet: (String, Option<String>)) {
    let (link, user) = meet;
    if let Some(user) = user {
        let mut accounts = MEET_ACCOUNTS.lock().unwrap_or_else(|e| e.into_inner());
        accounts.retain(|(l, _)| *l != link);
        accounts.push((link.clone(), user));
        let over = accounts.len().saturating_sub(20);
        accounts.drain(..over);
    }
    let _ = app.emit_to("main", "calendar://event", CalendarEvent::Meet { url: link });
}

/// The address the Meet tab loads for a call: with the account Calendar asked for, when known.
fn meet_address(link: &str) -> String {
    let accounts = MEET_ACCOUNTS.lock().unwrap_or_else(|e| e.into_inner());
    match accounts.iter().rev().find(|(l, _)| l == link) {
        Some((_, user)) => format!("{link}?authuser={}", url::form_urlencoded::byte_serialize(user.as_bytes()).collect::<String>()),
        None => link.to_string(),
    }
}

/// The Calendar tab's page: a Meet link goes to the Meet tab, any other site to the browser.
fn keep_calendar(app: &AppHandle, view: &Webview, url: &Url) {
    if let Some(meet) = meet_in(url.as_str()) {
        to_meet_tab(app, meet);
        go_back(view, CALENDAR_HOME);
        return;
    }
    let (allowed, sign_in) = page_allowed(url, "calendar.google.com", CALENDAR_SIGN_IN.load(Ordering::Relaxed));
    CALENDAR_SIGN_IN.store(sign_in, Ordering::Relaxed);
    if !allowed && crate::outside::google_signed_out(url) {
        sign_in_instead(view, CALENDAR_HOME);
    } else if !allowed {
        open_outside(app, url);
        go_back(view, CALENDAR_HOME);
    }
}

fn keep_meet(app: &AppHandle, view: &Webview, url: &Url) {
    let (allowed, sign_in) = page_allowed(url, "meet.google.com", MEET_SIGN_IN.load(Ordering::Relaxed));
    MEET_SIGN_IN.store(sign_in, Ordering::Relaxed);
    if !allowed && crate::outside::google_signed_out(url) {
        sign_in_instead(view, MEET_HOME);
    } else if !allowed {
        open_outside(app, url);
        go_back(view, MEET_HOME);
    }
}

fn navigation_allowed(app: &AppHandle, from: &str, url: &Url) -> bool {
    // A middle-clicked link: a Meet link goes to the Meet tab, like "Join with Google Meet".
    if let Some(asked) = crate::middle_click::asked(url) {
        match asked.as_ref().and_then(|link| meet_in(link.as_str())) {
            Some(meet) => to_meet_tab(app, meet),
            None => {
                if let Some(link) = asked {
                    crate::middle_click::pass(app, from, &link);
                }
            }
        }
        return false;
    }
    match url.scheme() {
        "https" | "about" | "blob" | "data" => true,
        _ => {
            crate::app_links::elsewhere(app, from, None, url);
            false
        }
    }
}

static CREATING: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn window_size(app: &AppHandle) -> Result<(tauri::Window, LogicalSize<f64>), String> {
    let window = app.get_window("main").ok_or("No main window.")?;
    let size = window
        .inner_size()
        .ok()
        .zip(window.scale_factor().ok())
        .map(|(s, f)| LogicalSize::new(s.width as f64 / f, s.height as f64 / f))
        .unwrap_or(LogicalSize::new(1200.0, 800.0));
    Ok((window, size))
}

/// Makes the Calendar webview (hidden) when it doesn't exist yet.
fn ensure_calendar(app: &AppHandle) -> Result<Webview, String> {
    let _creating = CREATING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(view) = app.get_webview(CALENDAR) {
        return Ok(view);
    }
    let (window, size) = window_size(app)?;
    let nav_app = app.clone();
    let page_app = app.clone();
    let popup_app = app.clone();
    let mut builder = WebviewBuilder::new(CALENDAR, WebviewUrl::External(CALENDAR_HOME.parse().map_err(|e: url::ParseError| e.to_string())?))
        .devtools(cfg!(debug_assertions))
        .disable_drag_drop_handler()
        .initialization_script(PAGE_SCRIPT)
        .initialization_script(SHORTCUT_SCRIPT)
        .initialization_script(THEME_SCRIPT)
        .initialization_script(&crate::swipe::page_history())
        .initialization_script_for_all_frames(&crate::middle_click::script(false))
        .initialization_script_for_all_frames(crate::reload_key::SCRIPT)
        .on_page_load(move |view, payload| match payload.event() {
            tauri::webview::PageLoadEvent::Started => keep_calendar(&page_app, &view, payload.url()),
            tauri::webview::PageLoadEvent::Finished => apply_theme(&view),
        })
        .on_navigation(move |url| navigation_allowed(&nav_app, CALENDAR, url))
        .on_download(crate::downloads::handler(app.clone(), "Google Calendar"))
        // The page's own alert/confirm/prompt (Tauri's dialog plugin answered confirm with yes).
        .initialization_script(crate::page_dialogs::NATIVE_DIALOGS_SCRIPT)
        // "Join with Google Meet" opens a new window: the Meet tab instead (also through Google's
        // redirect or account chooser). An empty one (about:blank) is refused: the page script hands
        // its address to a second window.open. Anything else: the browser.
        .on_new_window(move |url, _| {
            match meet_in(url.as_str()) {
                Some(meet) => to_meet_tab(&popup_app, meet),
                None if url.scheme() == "about" => {}
                None => crate::app_links::elsewhere(&popup_app, CALENDAR, None, &url),
            }
            tauri::webview::NewWindowResponse::Deny
        });
    // Chrome's on macOS: Google's sign-in refuses browsers it doesn't know.
    if let Some(ua) = user_agent() {
        builder = builder.user_agent(&ua);
    }
    let view = window.add_child(builder, LogicalPosition::new(0.0, 0.0), size).map_err(|e| e.to_string())?;
    crate::page_dialogs::attach(&view, "Google Calendar");
    crate::browser_fill::attach_view(&view);
    crate::code_view::park(&view)?;
    Ok(view)
}

/// Meet's page as Safari's: Meet supports Safari, and with Chrome's name it would count on
/// Chrome-only features WebKit doesn't have.
#[cfg(target_os = "macos")]
fn meet_user_agent() -> Option<String> {
    Some("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15".into())
}
#[cfg(not(target_os = "macos"))]
fn meet_user_agent() -> Option<String> {
    None
}

/// Makes the Meet webview (hidden) at `url` when it doesn't exist yet.
fn ensure_meet(app: &AppHandle, url: &str) -> Result<(Webview, bool), String> {
    let _creating = CREATING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(view) = app.get_webview(MEET) {
        return Ok((view, false));
    }
    let (window, size) = window_size(app)?;
    let nav_app = app.clone();
    let page_app = app.clone();
    let popup_app = app.clone();
    let mut builder = WebviewBuilder::new(MEET, WebviewUrl::External(url.parse().map_err(|e: url::ParseError| e.to_string())?))
        .devtools(cfg!(debug_assertions))
        .disable_drag_drop_handler()
        .initialization_script(PAGE_SCRIPT)
        .initialization_script(CALL_SCRIPT)
        .initialization_script(SHORTCUT_SCRIPT)
        .initialization_script_for_all_frames(&crate::middle_click::script(true))
        .on_page_load(move |view, payload| {
            if let tauri::webview::PageLoadEvent::Started = payload.event() {
                keep_meet(&page_app, &view, payload.url());
            }
        })
        .on_navigation(move |url| navigation_allowed(&nav_app, MEET, url))
        .on_download(crate::downloads::handler(app.clone(), "Google Meet"))
        // The page's own alert/confirm/prompt (Tauri's dialog plugin answered confirm with yes).
        .initialization_script(crate::page_dialogs::NATIVE_DIALOGS_SCRIPT)
        .on_new_window(move |url, _| {
            crate::app_links::elsewhere(&popup_app, MEET, None, &url);
            tauri::webview::NewWindowResponse::Deny
        });
    if let Some(ua) = meet_user_agent() {
        builder = builder.user_agent(&ua);
    }
    let view = window.add_child(builder, LogicalPosition::new(0.0, 0.0), size).map_err(|e| e.to_string())?;
    crate::page_dialogs::attach(&view, "Google Meet");
    crate::browser_fill::attach_view(&view);
    crate::code_view::park(&view)?;
    Ok((view, true))
}

fn place(app: &AppHandle, view: &Webview, x: f64, y: f64, width: f64, height: f64, viewport: f64, window: Option<String>) -> Result<(), String> {
    let window = crate::windows::host(app, window.as_deref())?;
    crate::windows::place(view, &window, x, y, width, height, viewport)
}

fn hide(app: &AppHandle, label: &str) -> Result<(), String> {
    if let Some(view) = app.get_webview(label) {
        crate::code_view::park(&view)?;
        crate::windows::focus_page(app, &view);
    }
    Ok(())
}

/// Loads Google Calendar in the background (the plugin's `start`), so opening it is instant.
#[tauri::command]
pub async fn calendar_view_start(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    ensure_calendar(&app).map(|_| ())
}

/// The plugin was switched off: both pages close (a call ends).
#[tauri::command]
pub async fn calendar_view_stop(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    for label in [CALENDAR, MEET] {
        if let Some(view) = app.get_webview(label) {
            crate::windows::close_webview(&view).map_err(|e| e.to_string())?;
        }
    }
    IN_CALL.store(false, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub async fn calendar_view_place(app: AppHandle, webview: Webview, x: f64, y: f64, width: f64, height: f64, viewport: f64, window: Option<String>) -> Result<(), String> {
    only_main(&webview)?;
    let view = ensure_calendar(&app)?;
    place(&app, &view, x, y, width, height, viewport, window)
}

#[tauri::command]
pub async fn calendar_view_hide(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    hide(&app, CALENDAR)
}

// ------------------------------------------------------------------ theme

/// Calendar in Forgor's look (`settings.calendarMatchTheme`): Forgor's light/dark mode and its
/// background, nothing more on purpose (the user asked for "nothing crazy"). Calendar's dark theme
/// is one class, `.CcsDpe` on `body.DO879e`, with Google's Material 3 variables under it (read
/// from its stylesheets, Dec 2026; toggling the class in the page switches every color, checked
/// in the real app). So the page script puts that class on or off to match Forgor (2.1.1) without
/// touching the Google account's own setting (other devices keep theirs), and the surface variables
/// get Forgor's background. Empty / None = off: Calendar's own mode comes back.
static THEME: std::sync::Mutex<(String, Option<&'static str>)> = std::sync::Mutex::new((String::new(), None));

const SURFACES: [&str; 3] = ["surface", "surface-dim", "surface-container-low"];

fn theme_css(bg: &str, dark: bool) -> Option<String> {
    let hex = crate::access::hex_color(bg, false)?;
    let rgb: Vec<String> = (0..3).map(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).unwrap_or(0).to_string()).collect();
    let rgb = rgb.join(",");
    let vars: String = SURFACES
        .iter()
        .map(|name| format!("--gm3-sys-color-{name}:#{hex}!important;--gm3-sys-color-{name}-rgb:{rgb}!important;"))
        .collect();
    let mode = if dark { ".CcsDpe" } else { ":not(.CcsDpe)" };
    Some(format!("body.DO879e{mode}{{{vars}}}"))
}

/// Puts the stylesheet in (or takes it out) and Calendar's dark class on or off, and keeps both in
/// Calendar's localStorage for the next load (applied before Calendar draws). Calendar setting its
/// own class again (its setting, a re-render) is put back, at most 20 times in 10 s rather than
/// fight; switched off, the class Calendar itself last chose comes back. The CSS is built here from
/// a checked color; the mode is "dark", "light" or null.
const THEME_SCRIPT: &str = r#"
(() => {
  if (window.top !== window || location.origin !== "https://calendar.google.com") return;
  const put = (css) => {
    let el = document.getElementById("forgor-theme");
    if (!css) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement("style"); el.id = "forgor-theme"; }
    el.textContent = css;
    (document.head || document.documentElement).append(el);
  };
  let mode = null, own = null, swaps = [], watching = false;
  const force = () => {
    const b = document.body;
    if (!b) return;
    if (own === null) own = b.classList.contains("CcsDpe");
    if (!mode) { if (b.classList.contains("CcsDpe") !== own) b.classList.toggle("CcsDpe", own); return; }
    const want = mode === "dark";
    if (b.classList.contains("CcsDpe") === want) return;
    const now = Date.now();
    swaps = swaps.filter((t) => now - t < 10000);
    if (swaps.length >= 20) return;
    swaps.push(now);
    b.classList.toggle("CcsDpe", want);
  };
  const watch = () => {
    if (watching || !document.body) return;
    watching = true;
    // Calendar changing the class itself (ours only ever matches the mode): that's its own choice now.
    new MutationObserver(() => {
      const has = document.body.classList.contains("CcsDpe");
      if (mode && has !== (mode === "dark")) own = has;
      force();
    }).observe(document.body, { attributes: true, attributeFilter: ["class"] });
    force();
  };
  window.__forgorTheme = (css, m) => {
    mode = m === "dark" || m === "light" ? m : null;
    try {
      css ? localStorage.setItem("forgor:theme", css) : localStorage.removeItem("forgor:theme");
      mode ? localStorage.setItem("forgor:mode", mode) : localStorage.removeItem("forgor:mode");
    } catch (_) {}
    put(css);
    force();
    watch();
  };
  try {
    put(localStorage.getItem("forgor:theme"));
    mode = localStorage.getItem("forgor:mode");
  } catch (_) {}
  document.addEventListener("DOMContentLoaded", () => {
    try { put(localStorage.getItem("forgor:theme")); } catch (_) {}
    watch();
  });
})();
"#;

fn apply_theme(view: &Webview) {
    let (css, mode) = THEME.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let css = serde_json::to_string(&css).unwrap_or_else(|_| "\"\"".into());
    let mode = mode.map_or("null".to_string(), |m| format!("{m:?}"));
    let _ = view.eval(format!("window.__forgorTheme && window.__forgorTheme({css}, {mode})"));
}

/// Forgor's background (`#rrggbb`) and mode, or None (matching off).
#[tauri::command]
pub async fn calendar_view_theme(app: AppHandle, webview: Webview, bg: Option<String>, dark: bool) -> Result<(), String> {
    only_main(&webview)?;
    let theme = match bg {
        Some(bg) => (theme_css(&bg, dark).ok_or("Not a color.")?, Some(if dark { "dark" } else { "light" })),
        None => (String::new(), None),
    };
    *THEME.lock().unwrap_or_else(|e| e.into_inner()) = theme;
    if let Some(view) = app.get_webview(CALENDAR) {
        apply_theme(&view);
    }
    Ok(())
}

#[tauri::command]
pub async fn calendar_view_reload(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(CALENDAR) {
        view.reload().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Shows an event (its Calendar link, checked) in the Calendar tab.
#[tauri::command]
pub async fn calendar_view_open(app: AppHandle, webview: Webview, url: String) -> Result<(), String> {
    only_main(&webview)?;
    let url: Url = url.parse().map_err(|_| "Not a Calendar link.")?;
    let host = url.host_str().unwrap_or("");
    if url.scheme() != "https" || !(host == "calendar.google.com" || (host == "www.google.com" && url.path().starts_with("/calendar"))) {
        return Err("Not a Calendar link.".into());
    }
    let view = ensure_calendar(&app)?;
    view.navigate(url).map_err(|e| e.to_string())
}

/// Opens a call (a Meet link, checked) in the Meet tab's webview; the page then shows that tab.
/// The call already open is kept when it's the same one.
#[tauri::command]
pub async fn meet_view_open(app: AppHandle, webview: Webview, url: String) -> Result<(), String> {
    only_main(&webview)?;
    let url = meet_link(&url).ok_or("Not a Google Meet link.")?;
    let address = meet_address(&url);
    let (view, made) = ensure_meet(&app, &address)?;
    if made {
        return Ok(());
    }
    let same = crate::windows::url_of(&view).is_some_and(|u| meet_link(u.as_str()).as_deref() == Some(url.as_str()));
    if !same {
        view.navigate(address.parse().map_err(|e: url::ParseError| e.to_string())?).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn meet_view_place(app: AppHandle, webview: Webview, x: f64, y: f64, width: f64, height: f64, viewport: f64, window: Option<String>) -> Result<(), String> {
    only_main(&webview)?;
    let (view, _) = ensure_meet(&app, MEET_HOME)?;
    place(&app, &view, x, y, width, height, viewport, window)
}

#[tauri::command]
pub async fn meet_view_hide(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    hide(&app, MEET)
}

/// The Meet tab was closed: the call ends with its page.
#[tauri::command]
pub async fn meet_view_close(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(MEET) {
        crate::windows::close_webview(&view).map_err(|e| e.to_string())?;
    }
    if IN_CALL.swap(false, Ordering::Relaxed) {
        let _ = app.emit_to("main", "calendar://event", CalendarEvent::Call { on: false, left: false });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_theme_is_a_checked_background_only() {
        let css = theme_css("#1a2B3c", true).unwrap();
        assert!(css.starts_with("body.DO879e.CcsDpe{"));
        assert!(css.contains("--gm3-sys-color-surface:#1a2B3c!important;--gm3-sys-color-surface-rgb:26,43,60!important;"));
        assert!(theme_css("#ffffff", false).unwrap().starts_with("body.DO879e:not(.CcsDpe){"));
        for bad in ["red", "#fff", "#12345g", "#123456;}body{x:y", "123456", "#1234567"] {
            assert!(theme_css(bad, true).is_none(), "{bad}");
        }
    }

    #[test]
    fn each_tab_keeps_to_its_site() {
        let u = |s: &str| s.parse::<Url>().unwrap();
        assert_eq!(page_allowed(&u("https://calendar.google.com/calendar/u/0/r"), "calendar.google.com", false), (true, false));
        assert_eq!(page_allowed(&u("https://accounts.google.com/signin"), "calendar.google.com", false), (true, true));
        assert_eq!(page_allowed(&u("https://sso.bikkelhart.example/saml"), "meet.google.com", true), (true, true));
        assert_eq!(page_allowed(&u("https://sso.bikkelhart.example/saml"), "meet.google.com", false), (false, false));
        assert_eq!(page_allowed(&u("https://drive.google.com/x"), "calendar.google.com", false), (false, false));
        assert_eq!(page_allowed(&u("https://meet.google.com/abc-defg-hij"), "calendar.google.com", false), (false, false));
        assert!(PASSED_SHORTCUTS.contains(&"close-tab"));
    }

    #[test]
    fn meet_links_from_calendar_in_every_shape() {
        let m = |s: &str| meet_in(s);
        let code = "https://meet.google.com/abc-defg-hij".to_string();
        assert_eq!(m("https://meet.google.com/abc-defg-hij"), Some((code.clone(), None)));
        // Calendar's own Join link carries the account and its tracking parameters.
        assert_eq!(m("https://meet.google.com/abc-defg-hij?authuser=1&hs=122&ijlm=1765"), Some((code.clone(), Some("1".into()))));
        assert_eq!(m("https://meet.google.com/abc-defg-hij?authuser=me%40bikkelhart.nl"), Some((code.clone(), Some("me@bikkelhart.nl".into()))));
        assert_eq!(m("https://meet.google.com/abc-defg-hij?authuser=%22%3E%3Cscript"), Some((code.clone(), None)));
        // Through Google's redirect, the account chooser and Safe Links.
        assert_eq!(m("https://www.google.com/url?q=https%3A%2F%2Fmeet.google.com%2Fabc-defg-hij%3Fauthuser%3D0&sa=D&source=calendar"), Some((code.clone(), Some("0".into()))));
        assert_eq!(m("https://accounts.google.com/AccountChooser?continue=https://meet.google.com/abc-defg-hij%3Fhs%3D122&authuser=0"), Some((code.clone(), None)));
        assert_eq!(m("https://accounts.google.com/ServiceLogin?service=meet&continue=https%3A%2F%2Fmeet.google.com%2Fabc-defg-hij"), Some((code.clone(), None)));
        assert_eq!(m("https://eur02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fmeet.google.com%2Fabc-defg-hij&data=x"), Some((code.clone(), None)));
        for bad in [
            "about:blank",
            "https://meet.google.com/",
            "https://www.google.com/url?q=https%3A%2F%2Fevil.com%2Fabc",
            "https://evil.com/url?q=https%3A%2F%2Fmeet.google.com%2Fabc-defg-hij",
            "http://www.google.com/url?q=https%3A%2F%2Fmeet.google.com%2Fabc-defg-hij",
            "https://calendar.google.com/calendar/u/0/r",
        ] {
            assert_eq!(m(bad), None, "{bad}");
        }
    }

    #[test]
    fn the_meet_tab_opens_a_call_in_its_account() {
        let app_less = |link: &str, user: Option<&str>| {
            let mut accounts = MEET_ACCOUNTS.lock().unwrap();
            if let Some(user) = user {
                accounts.push((link.to_string(), user.to_string()));
            }
        };
        app_less("https://meet.google.com/xyz-abcd-efg", Some("me@bikkelhart.nl"));
        assert_eq!(meet_address("https://meet.google.com/xyz-abcd-efg"), "https://meet.google.com/xyz-abcd-efg?authuser=me%40bikkelhart.nl");
        assert_eq!(meet_address("https://meet.google.com/qqq-qqqq-qqq"), "https://meet.google.com/qqq-qqqq-qqq");
    }
}
