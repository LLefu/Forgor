//! Gmail Forgor: Gmail's own web app (mail.google.com) inside the main window
//! as a child webview, like Slack Forgor (slack_view.rs, which explains the
//! safety model: a remote page with no capabilities, commands that only answer
//! the main webview). Notifications and items don't come from this page but
//! from the Gmail API (gmail.rs), so the page only tells Forgor two things,
//! through its one command `plugin:gmail-page|signal`: a Forgor shortcut
//! pressed inside it, and (debug builds) the theme probe.
//!
//! Several Google accounts: Google keeps them side by side in one browser
//! session (mail/u/0, mail/u/1…), so one webview serves them all; a thread is
//! opened with `?authuser=<address>`.

use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewBuilder, WebviewUrl};
use crate::access::only_main;

use crate::gmail::{valid_email, valid_id};
use crate::slack_view::{open_outside, user_agent};

const LABEL: &str = "gmail";
const HOME: &str = "https://mail.google.com/mail/u/0/";

/// Runs before Gmail's own scripts. Gmail's own desktop notifications stay off
/// (Forgor's come from the API: the same mail would notify twice), so its
/// Notification says "denied", frozen so Tauri's notification plugin can't put
/// its own in (it asks Forgor's IPC, which refuses this page).
const PAGE_SCRIPT: &str = r#"
(() => {
  if (window.top !== window || location.origin !== "https://mail.google.com") return;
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
})();
"#;

/// Forgor shortcuts Gmail doesn't use itself, sent to Forgor (`signal`
/// "shortcut"); above all ⌘W / Ctrl+W, which closes the tab. Gmail's own keys
/// (single letters, ⌘Enter…) stay Gmail's. Fixed keys, like Slack's.
const SHORTCUT_SCRIPT: &str = r#"
(() => {
  if (window.top !== window || location.origin !== "https://mail.google.com") return;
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
      if (ipc && ipc.invoke) ipc.invoke("plugin:gmail-page|signal", { what: "shortcut", data: { id } }).catch(() => {});
    } catch (_) {}
  }, true);
})();
"#;

/// Shortcut ids the page may send (anything else is ignored).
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
enum GmailEvent {
    Shortcut { id: String },
}

/// The inline plugin with the one command Gmail's page may call (build.rs,
/// capabilities/gmail.json: the `gmail` webview on mail.google.com only).
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("gmail-page").invoke_handler(tauri::generate_handler![signal]).build()
}

#[tauri::command]
fn signal(app: AppHandle, webview: Webview, what: String, data: serde_json::Value) -> Result<(), String> {
    let from_gmail = webview.label() == LABEL && webview.url().is_ok_and(|u| u.scheme() == "https" && u.host_str() == Some("mail.google.com"));
    if !from_gmail {
        return Err("Not allowed from this page.".into());
    }
    match what.as_str() {
        "shortcut" => match data.get("id").and_then(|v| v.as_str()) {
            Some(id) if PASSED_SHORTCUTS.contains(&id) => app.emit_to("main", "gmail://event", GmailEvent::Shortcut { id: id.into() }).map_err(|e| e.to_string()),
            _ => Ok(()),
        },
        // The theme spike: what Gmail's page is drawn with (debug builds only).
        "probe" if cfg!(debug_assertions) => {
            let path = std::env::temp_dir().join("forgor-gmail-probe.json");
            let text = serde_json::to_string_pretty(&data).unwrap_or_default();
            std::fs::write(&path, text).map_err(|e| e.to_string())?;
            eprintln!("Gmail Forgor: theme probe written to {}", path.display());
            Ok(())
        }
        "theme-timing" if cfg!(debug_assertions) => {
            log_theme_timing(&webview, &data);
            Ok(())
        }
        _ => Ok(()),
    }
}

/// Debug builds only: turns on THEME_SCRIPT's timing of its rebuilds (`theme-timing`).
const TIMING_SCRIPT: &str = "window.__forgorThemeTiming = true;";

/// One line per theme rebuild in `$TMPDIR/forgor-gmail-theme.log` (debug builds): when, why,
/// what it cost, and the page's path (never its query or hash: no mail ids or content).
fn log_theme_timing(webview: &Webview, data: &serde_json::Value) {
    let Some(line) = theme_timing_line(data) else { return };
    let path = webview.url().map(|u| u.path().chars().take(80).collect::<String>()).unwrap_or_default();
    let line = format!("{} {line} path={path}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f"));
    eprintln!("Gmail theme: {line}");
    use std::io::Write;
    let file = std::env::temp_dir().join("forgor-gmail-theme.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(file) {
        let _ = writeln!(f, "{line}");
    }
}

/// The report as one line, numbers only (the page's word is never written as it is).
fn theme_timing_line(data: &serde_json::Value) -> Option<String> {
    const REASONS: &[&str] = &["first", "palette", "theme", "head", "check-3s", "load", "dom-ready"];
    let reason = data.get("reason")?.as_str().filter(|r| REASONS.contains(r))?;
    let ms = |key: &str| data.get(key).and_then(|v| v.as_f64()).filter(|v| v.is_finite() && *v >= 0.0);
    let sheets: Vec<String> = data
        .get("sheets")?
        .as_array()?
        .iter()
        .take(200)
        .filter_map(|s| Some(format!("{}r/{:.1}ms", s.get("rules")?.as_u64()?, s.get("ms")?.as_f64()?)))
        .collect();
    let frame = ms("frame").map_or("none".to_string(), |f| format!("{f:.1}ms"));
    Some(format!(
        "reason={reason} rebuilt={} [{}] sheets={} rules={} total={:.1}ms longest={:.1}ms frame={frame} visible={}",
        sheets.len(),
        sheets.join(" "),
        data.get("totalSheets").and_then(|v| v.as_u64()).unwrap_or(0),
        data.get("totalRules").and_then(|v| v.as_u64()).unwrap_or(0),
        ms("total")?,
        ms("longest")?,
        data.get("visible").and_then(|v| v.as_bool()).unwrap_or(false),
    ))
}

/// Whether the page shown is Google's sign-in (then a company sign-in page elsewhere may follow).
static IN_SIGN_IN: AtomicBool = AtomicBool::new(false);

/// What the Gmail tab may show as its page: Gmail, and Google's sign-in (with the pages it
/// sends you through: 2-step, a company's own SSO). Checked when a page commits, which is the
/// tab's own page only; `on_navigation` also sees Gmail's iframes from other Google hosts
/// (contacts, chat, calendar…) and can't tell them apart, so it can't be this strict.
fn page_allowed(url: &Url, after_sign_in: bool) -> (bool, bool) {
    let host = url.host_str().unwrap_or("");
    let sign_in = matches!(host, "accounts.google.com" | "accounts.youtube.com" | "gds.google.com")
        || (host == "www.google.com" && (url.path().starts_with("/accounts") || url.path().starts_with("/a/")));
    match url.scheme() {
        "about" | "blob" | "data" => (true, after_sign_in),
        "https" if host == "mail.google.com" => (true, false),
        "https" if sign_in => (true, true),
        // A company's own sign-in page (SAML) only right after Google's sign-in sent you there.
        "https" if after_sign_in && !host.ends_with(".google.com") => (true, true),
        _ => (false, after_sign_in),
    }
}

/// Another page in the Gmail tab (Drive, Calendar, a link that didn't ask for a new window)
/// opens in the browser instead, and the tab goes back to Gmail.
fn keep_to_gmail(app: &AppHandle, view: &Webview, url: &Url) {
    let (allowed, sign_in) = page_allowed(url, IN_SIGN_IN.load(Ordering::Relaxed));
    IN_SIGN_IN.store(sign_in, Ordering::Relaxed);
    if allowed {
        return;
    }
    if crate::outside::google_signed_out(url) {
        // Signed out: Gmail sent the tab to Google's Workspace page. Going back would only
        // redirect there again (each time opening the browser): sign in instead.
        let _ = view.eval(format!("location.replace({})", serde_json::to_string(&crate::outside::google_sign_in(HOME)).unwrap_or_default()));
        return;
    }
    open_outside(app, url);
    let _ = view.eval(format!("history.length > 1 ? history.back() : location.replace({})", serde_json::to_string(HOME).unwrap_or_default()));
}

/// Google's pages (Gmail, sign-in, SSO; Gmail's own iframes) load; other schemes
/// (mailto…) open outside. Which page the tab itself may show: `keep_to_gmail`.
fn navigation_allowed(app: &AppHandle, url: &Url) -> bool {
    if crate::middle_click::handle(app, LABEL, url) {
        return false;
    }
    match url.scheme() {
        "https" | "about" | "blob" | "data" => true,
        _ => {
            crate::app_links::elsewhere(app, LABEL, None, url);
            false
        }
    }
}

static CREATING: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Makes the Gmail webview (hidden) when it doesn't exist yet.
fn ensure(app: &AppHandle) -> Result<Webview, String> {
    let _creating = CREATING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(view) = app.get_webview(LABEL) {
        return Ok(view);
    }
    let window = app.get_window("main").ok_or("No main window.")?;
    let home: Url = HOME.parse().map_err(|e: url::ParseError| e.to_string())?;
    let nav_app = app.clone();
    let page_app = app.clone();
    let popup_app = app.clone();
    let mut builder = WebviewBuilder::new(LABEL, WebviewUrl::External(home))
        // Web Inspector: only the HubSpot tab has it in release builds (Cargo feature `devtools`).
        .devtools(cfg!(debug_assertions))
        .disable_drag_drop_handler()
        .initialization_script(PAGE_SCRIPT)
        .initialization_script(SHORTCUT_SCRIPT)
        .initialization_script_for_all_frames(&crate::middle_click::script(false))
        .initialization_script_for_all_frames(crate::reload_key::SCRIPT)
        // Trackpad swipes: Gmail's own pages (an open mail → the inbox; swipe.rs).
        .initialization_script(&crate::swipe::page_history())
        .initialization_script(if cfg!(debug_assertions) { TIMING_SCRIPT } else { "" })
        .initialization_script(&format!("{}(undefined)", THEME_SCRIPT.trim()))
        .on_page_load(move |view, payload| match payload.event() {
            tauri::webview::PageLoadEvent::Started => keep_to_gmail(&page_app, &view, payload.url()),
            tauri::webview::PageLoadEvent::Finished => apply_theme(&view),
        })
        .on_navigation(move |url| navigation_allowed(&nav_app, url))
        .on_download(crate::downloads::handler(app.clone(), "Gmail"))
        // The page's own alert/confirm/prompt (Tauri's dialog plugin answered confirm with yes).
        .initialization_script(crate::page_dialogs::NATIVE_DIALOGS_SCRIPT)
        // Links in mail, Gmail's pop-outs, printing: the browser.
        .on_new_window(move |url, _| {
            crate::app_links::elsewhere(&popup_app, LABEL, None, &url);
            tauri::webview::NewWindowResponse::Deny
        });
    // Chrome's on macOS: Google's sign-in refuses browsers it doesn't know
    // (Slack's Google sign-in worked with it).
    if let Some(ua) = user_agent() {
        builder = builder.user_agent(&ua);
    }
    let size = window
        .inner_size()
        .ok()
        .zip(window.scale_factor().ok())
        .map(|(s, f)| LogicalSize::new(s.width as f64 / f, s.height as f64 / f))
        .unwrap_or(LogicalSize::new(1200.0, 800.0));
    let view = window.add_child(builder, LogicalPosition::new(0.0, 0.0), size).map_err(|e| e.to_string())?;
    crate::page_dialogs::attach(&view, "Gmail");
    crate::browser_fill::attach_view(&view);
    crate::code_view::park(&view)?;
    if cfg!(debug_assertions) {
        dev_scripts(app);
    }
    Ok(view)
}

/// Debug builds only (started at launch, lib.rs): runs a script dropped in the
/// temp folder in Gmail's page (`forgor-dev-gmail.js`), Slack's (`forgor-dev-slack.js`) or Forgor's
/// (`forgor-dev-main.js`), then deletes it, so the theme or the app's windows
/// can be checked without clicking.
pub(crate) fn dev_scripts(app: &AppHandle) {
    static STARTED: std::sync::Once = std::sync::Once::new();
    let app = app.clone();
    STARTED.call_once(move || {
        std::thread::spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_millis(400));
            for (file, label) in [("forgor-dev-gmail.js", LABEL), ("forgor-dev-slack.js", "slack"), ("forgor-dev-main.js", "main"), ("forgor-dev-calendar.js", "calendar"), ("forgor-dev-meet.js", "meet"), ("forgor-dev-code.js", "code"), ("forgor-dev-hubspot.js", "hubspot")] {
                let path = std::env::temp_dir().join(file);
                let Ok(script) = std::fs::read_to_string(&path) else { continue };
                let _ = std::fs::remove_file(&path);
                match app.get_webview(label) {
                    Some(view) => eprintln!("dev script {file}: page {:?}, eval {:?}", crate::windows::url_of(&view).map(|u| u.to_string()), view.eval(script).err()),
                    None => eprintln!("dev script {file}: no {label} webview"),
                }
            }
        });
    });
}

/// Loads Gmail in the background (the plugin's `start`), so opening it is instant.
#[tauri::command]
pub async fn gmail_view_start(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    ensure(&app).map(|_| ())
}

#[tauri::command]
pub async fn gmail_view_stop(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        crate::windows::close_webview(&view).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn gmail_view_place(app: AppHandle, webview: Webview, x: f64, y: f64, width: f64, height: f64, viewport: f64, window: Option<String>) -> Result<(), String> {
    only_main(&webview)?;
    let window = crate::windows::host(&app, window.as_deref())?;
    let view = ensure(&app)?;
    crate::windows::place(&view, &window, x, y, width, height, viewport)
}

#[tauri::command]
pub async fn gmail_view_hide(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        crate::code_view::park(&view)?;
        crate::windows::focus_page(&app, &view);
    }
    Ok(())
}

#[tauri::command]
pub async fn gmail_view_reload(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        view.reload().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The address of a thread in Gmail's web app, for this account.
fn thread_url(email: &str, thread: &str) -> String {
    format!("https://mail.google.com/mail/?authuser={email}#inbox/{thread}")
}

/// Opens a thread (a notification or item was clicked). When the page already
/// shows that account (Gmail's title has its address), only the hash moves,
/// so Gmail doesn't load again.
#[tauri::command]
pub async fn gmail_view_open(app: AppHandle, webview: Webview, email: String, thread: Option<String>) -> Result<(), String> {
    only_main(&webview)?;
    if !valid_email(&email) || thread.as_deref().is_some_and(|t| !valid_id(t)) {
        return Err("Not a mailbox or thread.".into());
    }
    let view = ensure(&app)?;
    let hash = match &thread {
        Some(t) => format!("#inbox/{t}"),
        None => "#inbox".into(),
    };
    let url = match &thread {
        Some(t) => thread_url(&email, t),
        None => format!("https://mail.google.com/mail/?authuser={email}#inbox"),
    };
    let (email, hash, url) = (serde_json::to_string(&email).unwrap_or_default(), serde_json::to_string(&hash).unwrap_or_default(), serde_json::to_string(&url).unwrap_or_default());
    view.eval(format!(
        "(() => {{ if (location.host === 'mail.google.com' && document.title.toLowerCase().includes({email})) location.hash = {hash}; else location.href = {url}; }})()"
    ))
    .map_err(|e| e.to_string())
}

/// A Gmail link (https://mail.google.com/mail/…) opened in the Gmail tab
/// instead of the browser (app/links.ts). Anything else is refused.
#[tauri::command]
pub async fn gmail_view_link(app: AppHandle, webview: Webview, url: String) -> Result<(), String> {
    only_main(&webview)?;
    let url = Url::parse(&url).map_err(|_| "Not a Gmail link.")?;
    if !is_gmail_link(&url) {
        return Err("Not a Gmail link.".into());
    }
    let view = ensure(&app)?;
    view.navigate(url).map_err(|e| e.to_string())
}

fn is_gmail_link(url: &Url) -> bool {
    url.scheme() == "https" && url.username().is_empty() && url.password().is_none() && url.port().is_none() && url.host_str() == Some("mail.google.com") && url.path().starts_with("/mail/")
}

/// Theme spike (debug builds): asks Gmail's page what it's drawn with; the
/// answer lands in the temp folder as forgor-gmail-probe.json.
#[tauri::command]
pub async fn gmail_view_probe(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if !cfg!(debug_assertions) {
        return Err("Only in development builds.".into());
    }
    let view = app.get_webview(LABEL).ok_or("Gmail isn't open.")?;
    view.eval(PROBE_SCRIPT).map_err(|e| e.to_string())
}

/// Collects Gmail's CSS variables (from the stylesheets it can read and the
/// computed values on <html>/<body>), and what's drawn where: a grid of points
/// with the element there and its first solid background, text color and
/// classes. Debug builds only.
const PROBE_SCRIPT: &str = r##"
(() => {
  const vars = {};
  const rules = [];
  // Every color Gmail's rules set, per kind of property: { "bg|#f8fafd": { n, sel: [...] } }.
  const palette = {};
  const COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g;
  const hex = (c) => {
    if (c[0] === "#") {
      let h = c.slice(1).toLowerCase();
      if (h.length <= 4) h = [...h].map((x) => x + x).join("");
      return "#" + h;
    }
    const n = c.match(/[\d.]+%?/g) || [];
    if (n.length < 3) return c;
    const b = n.slice(0, 3).map((v) => Math.round(parseFloat(v)).toString(16).padStart(2, "0")).join("");
    const a = n[3] !== undefined ? Math.round((n[3].endsWith("%") ? parseFloat(n[3]) / 100 : parseFloat(n[3])) * 255) : 255;
    return "#" + b + (a === 255 ? "" : a.toString(16).padStart(2, "0"));
  };
  const KINDS = { "background-color": "bg", background: "bg", "background-image": "bg", color: "fg", fill: "fg", stroke: "fg", "caret-color": "fg", "border-color": "line", "border-top-color": "line", "border-bottom-color": "line", "border-left-color": "line", "border-right-color": "line", "outline-color": "line", "box-shadow": "shadow" };
  const note = (style, selector) => {
    for (const prop of Object.keys(KINDS)) {
      const v = style.getPropertyValue(prop);
      if (!v || v.includes("var(")) continue;
      for (const c of v.match(COLOR) || []) {
        const key = KINDS[prop] + "|" + hex(c);
        const p = palette[key] || (palette[key] = { n: 0, sel: [] });
        p.n += 1;
        if (p.sel.length < 4) p.sel.push(String(selector).slice(0, 80));
      }
    }
  };
  for (const sheet of document.styleSheets) {
    let list;
    try { list = sheet.cssRules; } catch (_) { rules.push({ sheet: sheet.href, unreadable: true }); continue; }
    const walk = (items) => {
      for (const r of items) {
        if (r.cssRules && !r.style) { walk(r.cssRules); continue; }
        if (!r.style) continue;
        note(r.style, r.selectorText);
        const own = [];
        for (const name of r.style) if (name.startsWith("--")) { own.push(name); vars[name] = (vars[name] || 0) + 1; }
        if (own.length) rules.push({ selector: String(r.selectorText).slice(0, 300), media: r.parentRule && r.parentRule.conditionText || "", vars: own.slice(0, 400).map((n) => [n, r.style.getPropertyValue(n).trim().slice(0, 120)]) });
      }
    };
    walk(list);
  }
  const computed = (el) => {
    if (!el) return {};
    const cs = getComputedStyle(el);
    const out = {};
    for (const name of Object.keys(vars)) { const v = cs.getPropertyValue(name).trim(); if (v) out[name] = v.slice(0, 120); }
    return out;
  };
  const solid = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const bg = getComputedStyle(e).backgroundColor;
      if (bg && bg !== "transparent" && !/rgba\(.*,\s*0\)$/.test(bg)) return { bg, tag: e.tagName, cls: String(e.className).slice(0, 120), role: e.getAttribute("role") || "" };
    }
    return null;
  };
  const points = [];
  const W = innerWidth, H = innerHeight;
  for (const fy of [0.03, 0.1, 0.3, 0.5, 0.8, 0.97]) for (const fx of [0.02, 0.08, 0.15, 0.3, 0.5, 0.75, 0.97]) {
    const el = document.elementFromPoint(W * fx, H * fy);
    if (!el) continue;
    const cs = getComputedStyle(el);
    points.push({ at: [Math.round(W * fx), Math.round(H * fy)], tag: el.tagName, cls: String(el.className).slice(0, 120), role: el.getAttribute("role") || "", color: cs.color, font: cs.fontFamily.slice(0, 80), behind: solid(el) });
  }
  // Where a few elements get their colors: every rule that matches them (states like :hover
  // ignored) and sets a color, and which sheet it's in (forgor-* = ours), up their parents.
  const all = [];
  for (const sheet of document.styleSheets) {
    let list;
    try { list = sheet.cssRules; } catch (_) { continue; }
    const owner = sheet.ownerNode ? (sheet.ownerNode.id || sheet.ownerNode.tagName + (sheet.ownerNode.parentNode === document.head ? "@head" : "@body")) : "?";
    const walk = (items, media) => {
      for (const r of items) {
        if (r.cssRules && !r.style) { walk(r.cssRules, r.conditionText || media); continue; }
        if (r.style && r.selectorText) all.push({ r, owner, media });
      }
    };
    walk(list, "");
  }
  const STATE = /:(hover|focus-visible|focus-within|focus|active)\b/g;
  const colorDecls = (style) => {
    const out = [];
    for (let i = 0; i < style.length; i++) {
      const n = style[i];
      if (/(^|-)color$|^fill$|^stroke$|^--/.test(n) && /color|fill|stroke|gm3|#|rgb|white|black/.test(n + style.getPropertyValue(n))) out.push(n + ": " + style.getPropertyValue(n).trim().slice(0, 60) + (style.getPropertyPriority(n) ? " !important" : ""));
    }
    return out.slice(0, 8);
  };
  const traceEl = (el) => {
    const chain = [];
    for (let e = el, depth = 0; e && e !== document.body && depth < 6; e = e.parentElement, depth++) {
      const cs = getComputedStyle(e);
      const rules = [];
      for (const { r, owner, media } of all) {
        let ok = false;
        try { ok = e.matches(r.selectorText.replace(STATE, "")); } catch (_) {}
        if (!ok) continue;
        const d = colorDecls(r.style);
        if (d.length) rules.push({ sel: r.selectorText.slice(0, 140), owner, media, d });
        if (rules.length >= 25) break;
      }
      chain.push({ tag: e.tagName, cls: String(e.className).slice(0, 80), bg: cs.backgroundColor, color: cs.color, inline: (e.getAttribute("style") || "").slice(0, 200), rules });
    }
    return chain;
  };
  const byText = (text) => {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue.includes(text) && n.parentElement && n.parentElement.getClientRects().length) return n.parentElement;
    return null;
  };
  const trace = {};
  for (const t of ["Nu uitzetten", "Out of Office", "andere locaties", "Gesnoozed", "Snoozed"]) {
    const el = byText(t);
    if (el) trace[t] = traceEl(el);
  }
  const data = {
    trace,
    url: location.pathname, size: [W, H],
    html: document.documentElement.className, body: document.body && document.body.className,
    colorScheme: getComputedStyle(document.documentElement).colorScheme,
    varCount: Object.keys(vars).length,
    rules: rules.slice(0, 400),
    sheets: document.styleSheets.length,
    palette: Object.fromEntries(Object.entries(palette).sort((a, b) => b[1].n - a[1].n).slice(0, 400)),
    inlineBg: [...document.querySelectorAll("[style*='background']")].slice(0, 30).map((e) => [e.tagName, String(e.className).slice(0, 40), e.getAttribute("style").slice(0, 120)]),
    htmlVars: computed(document.documentElement),
    bodyVars: computed(document.body),
    points,
  };
  try {
    const ipc = window.__TAURI_INTERNALS__;
    ipc.invoke("plugin:gmail-page|signal", { what: "probe", data });
  } catch (_) {}
})();
"##;

// ------------------------------------------------------------------ theme

/// Forgor's stylesheet for Gmail's page (built from checked colors only,
/// like Slack's): None = never told, Some(None) = matching off.
static THEME: std::sync::Mutex<Option<Option<GmailTheme>>> = std::sync::Mutex::new(None);

#[derive(Clone, Serialize)]
struct GmailTheme {
    mode: &'static str,
    /// Google's Material 3 variables (dialogs, menus, buttons).
    css: String,
    /// What Gmail's own fixed colors become (`bg`, `fg`, `primary`, as `#rrggbb`): see THEME_SCRIPT.
    colors: std::collections::BTreeMap<&'static str, String>,
    /// The Material variables (`gm3-…` → color): Gmail also declares them on its own classes, which beat `:root`.
    vars: std::collections::BTreeMap<String, String>,
}

/// Puts Forgor's theme into Gmail's page (`theme` = { mode, css, colors },
/// null = take it out, undefined = the one kept from the last visit), kept in
/// the page's storage for the next load so it doesn't flash.
///
/// Gmail's main layout doesn't draw with variables: its colors are fixed
/// values in its (obfuscated, changing) style rules, about 400 of them (theme
/// probe, Dec 2026). So the script reads Gmail's own rules and writes each one
/// that sets a color again, with the same selector (same specificity, later:
/// it wins) and the color recolored by role (`recolor`): greys and near-whites
/// (surfaces, text, lines, overlays) follow Forgor's background → text scale,
/// Google's blues follow Forgor's primary, everything else (red, labels, stars,
/// black scrims) stays Gmail's. Alpha is kept. Done again (debounced) when
/// Gmail adds stylesheets. Assumes Gmail's own Default (light) theme.
const THEME_SCRIPT: &str = r##"
((theme) => {
  if (window.top !== window || location.origin !== "https://mail.google.com") return;
  const KEY = "forgor:theme", VARS = "forgor-theme", RULES = "forgor-theme-rules", COPY = "forgor-theme-copy-", COMPOSE = "forgor-theme-compose", ICONS = "forgor-theme-icons";
  // Compose and reply editors: what's in them is what gets sent.
  const EDITOR = '[contenteditable="true"]';
  // Gmail's own light-mode text color (Material's on-surface). In dark mode an editor gets it
  // itself: otherwise it inherited the recolored (light) text color of the page around it, which
  // the inversion turned near-black on the dark background, and WebKit wrote that light color
  // into the HTML Gmail sends (and copies).
  const EDITOR_TEXT = "#1f1f1f";
  try {
    if (theme === undefined) theme = JSON.parse(localStorage.getItem(KEY) || "null");
    else if (theme) localStorage.setItem(KEY, JSON.stringify(theme));
    else localStorage.removeItem(KEY);
  } catch {}
  const st = window.__forgorTheme || (window.__forgorTheme = { observer: null, timer: 0, sheets: -1, key: "" });
  // Debug builds only (`TIMING_SCRIPT`, put in by Rust): every rebuild is timed and reported.
  const timing = window.__forgorThemeTiming === true;
  if (!st.ownVars) st.ownVars = new Map();
  st.theme = theme;

  const NAMED = { white: "#ffffff", black: "#000000" };
  const rgba = (c) => {
    c = c.trim().toLowerCase();
    if (NAMED[c]) c = NAMED[c];
    if (c[0] === "#") {
      let h = c.slice(1);
      if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join("");
      if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(h)) return null;
      return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1);
    }
    const m = /^rgba?\(([^)]*)\)$/.exec(c);
    if (!m) return null;
    const n = m[1].split(/[\s,\/]+/).filter(Boolean);
    if (n.length < 3) return null;
    const v = n.slice(0, 3).map((x) => (x.endsWith("%") ? parseFloat(x) * 2.55 : parseFloat(x)));
    const a = n[3] === undefined ? 1 : n[3].endsWith("%") ? parseFloat(n[3]) / 100 : parseFloat(n[3]);
    return v.some((x) => !Number.isFinite(x)) || !Number.isFinite(a) ? null : v.concat(a);
  };
  const css = (v) => (v[3] >= 1 ? "rgb(" : "rgba(") + v.slice(0, 3).map((x) => Math.round(Math.min(255, Math.max(0, x)))).join(",") + (v[3] >= 1 ? ")" : "," + Math.round(v[3] * 1000) / 1000 + ")");
  const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
  const clamp = (t) => Math.min(1, Math.max(0, t));

  // Memoized per palette: Gmail repeats a few hundred colors across tens of thousands of rules.
  const recolor = (c, F) => {
    if (st.memoFor !== F.key) { st.memoFor = F.key; st.memo = new Map(); }
    if (st.memo.has(c)) return st.memo.get(c);
    const out = recolorNow(c, F);
    st.memo.set(c, out);
    return out;
  };
  const recolorNow = (c, F) => {
    const v = rgba(c);
    if (!v) return null;
    const [r, g, b, a] = v;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const L = (max + min) / 510, C = (max - min) / 255;
    // Scrims and shadows (black, see-through) stay.
    if (max < 8 && a < 1) return null;
    let out;
    if (C < 0.12) {
      // Gmail's greys: white = its background, #202124 = its text.
      out = mix(F.bg, F.fg, clamp((1 - L) / 0.875));
    } else {
      let h = max === r ? ((g - b) / (max - min)) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
      h = (h * 60 + 360) % 360;
      if (h < 190 || h > 240) {
        // Pale tints of other colors (the yellow Out of Office bar, red/green notices) carry
        // Gmail's dark text: they move toward Forgor's background so text stays readable.
        if (L > 0.75) return css(mix(F.bg, v.slice(0, 3), 0.3).concat(a));
        return null;
      }
      // Google's blues: light tints (selected, Compose) → toward the background; #0b57d0 → primary; darker → toward the text.
      out = L >= 0.43 ? mix(F.bg, F.primary, clamp((1 - L) / 0.57)) : mix(F.primary, F.fg, clamp((0.43 - L) / 0.33));
    }
    return css(out.concat(a));
  };

  const COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\b(?:white|black)\b/g;
  // Gmail's icons are pictures in one color, named after it (`inbox_fill_baseline_p900_20dp.png`,
  // `close_black_24dp.png`): recolored like that color would be, by an SVG filter that paints the
  // picture's shape (`ICONS`). Colorful ones (green, red, yellow) and unknown names stay.
  const ICON_COLORS = {
    black: "#000000", white: "#ffffff", grey: "#5f6368", grey600: "#80868b", grey700: "#5f6368", grey800: "#3c4043", grey900: "#202124",
    n900: "#1f1f1f", nv700: "#444746", p900: "#041e49", p700: "#0842a0", p600: "#0b57d0", e600: "#b3261e", e900: "#410e0b", error: "#b3261e",
    t900: "#072711", blue: "#1a73e8", blue600: "#1a73e8", googblue: "#4285f4", googblue500: "#4285f4",
  };
  const ICON = /^url\(["']?[^"')]*_([a-z]+\d*)_\d+dp\.png["']?\)$/;
  const SVG_URI = /^url\(["']?data:image\/svg\+xml;base64,([A-Za-z0-9+\/=]+)["']?\)$/;
  const filterId = (c) => "forgor-icon-" + c.replace(/[^0-9a-z]/gi, "");
  const image = (val, F, filters) => {
    const icon = ICON.exec(val);
    if (icon) {
      const known = ICON_COLORS[icon[1]];
      const c = known && recolor(known, F);
      if (!c) return { filter: "none" };
      filters.add(c);
      return { filter: "url(#" + filterId(c) + ")" };
    }
    // Small SVG pictures (dropdown arrows) carry their color as text: recolored inside.
    const svg = SVG_URI.exec(val);
    if (svg) {
      try {
        let changed = false;
        const text = atob(svg[1]).replace(COLOR, (m) => { const x = recolor(m, F); if (x) { changed = true; return x; } return m; });
        if (changed) return { image: 'url("data:image/svg+xml;base64,' + btoa(text) + '")', filter: "none" };
      } catch (_) {}
    }
    // Another picture: a filter from an earlier rule mustn't stay on it.
    return /^url\(/.test(val) ? { filter: "none" } : null;
  };
  // One Gmail stylesheet's recolored copies, kept per sheet (`st.built`) for the palette it
  // was made with and the sheet's rule count: Gmail loads stylesheets as you open things, and
  // walking all of them again on every new one (tens of thousands of rules) held up the
  // click that loaded it. Only new or changed sheets are walked now.
  // Nothing of the theme may change the computed styles inside a compose or reply editor: WebKit
  // writes computed colors into the HTML (pasting, joining lines, lists, quoting), and Gmail sends
  // that HTML. A recolored (light) text color there went out as white text. So every copied rule
  // gets `:where(:not(editor, editor *))` (no extra specificity, so the cascade among copies holds),
  // before a pseudo-element when it has one, and the editor shows dark through a filter instead
  // (`editorCss`), which WebKit never writes into the content.
  const NOT_EDITOR = ":where(:not(" + EDITOR + ", " + EDITOR.split(", ").map((e) => e + " *").join(", ") + "))";
  // Top-level parts of a selector list (commas inside :is(…), [a="b,c"] or strings don't split).
  const scan = (sel, at) => {
    let depth = 0, quote = null;
    for (let i = 0; i < sel.length; i++) {
      const c = sel[i];
      if (quote) { if (c === "\\") i++; else if (c === quote) quote = null; continue; }
      if (c === '"' || c === "'") quote = c;
      else if (c === "\\") i++;
      else if (c === "(" || c === "[") depth++;
      else if (c === ")" || c === "]") depth--;
      else if (depth === 0 && at(sel, i)) return i;
    }
    return -1;
  };
  const PSEUDO_ELEMENT = /^(?:::|:(?:before|after|first-line|first-letter)(?![\w-]))/i;
  const outsideEditors = (selector) => {
    const parts = [];
    let rest = selector;
    for (;;) {
      const i = scan(rest, (x, j) => x[j] === ",");
      parts.push(i < 0 ? rest : rest.slice(0, i));
      if (i < 0) break;
      rest = rest.slice(i + 1);
    }
    return parts
      .map((part) => {
        part = part.trim();
        const p = scan(part, (x, j) => x[j] === ":" && PSEUDO_ELEMENT.test(x.slice(j)));
        return p < 0 ? part + NOT_EDITOR : part.slice(0, p) + NOT_EDITOR + part.slice(p);
      })
      .join(",");
  };
  const buildSheet = (sheet, F, material) => {
    const filters = new Set();
    const out = [];
    const walk = (rules, wrap) => {
      for (const r of rules) {
        if (r.cssRules && !r.style) {
          const cond = r.conditionText || (r.media && r.media.mediaText);
          if (r.constructor && /Keyframes/.test(r.constructor.name)) continue;
          if (cond !== undefined) walk(r.cssRules, (body) => wrap("@" + (r.constructor && /Supports/.test(r.constructor.name) ? "supports " : "media ") + cond + "{" + body + "}"));
          continue;
        }
        if (!r.style || !r.selectorText) continue;
        let decls = "";
        for (let i = 0; i < r.style.length; i++) {
          const name = r.style[i];
          if (name === "background-image") {
            const pic = image(r.style.getPropertyValue(name).trim(), F, filters);
            if (pic && pic.image) decls += "background-image:" + pic.image + ";";
            if (pic) decls += "filter:" + pic.filter + ";";
            continue;
          }
          const custom = name.startsWith("--");
          if (!custom && !/(^|-)color$|^fill$|^stroke$/.test(name)) continue;
          const val = r.style.getPropertyValue(name).trim();
          // A color inside var(…, fallback) is recolored too: it only shows when the variable isn't set.
          if (!val || (custom && val.includes("var("))) continue;
          // Gmail's color variables (also on its own classes, which beat :root): Forgor's
          // value for a Material one, else recolored; only when the value is one color.
          if (custom && !rgba(val)) continue;
          let changed = false;
          const known = custom && material[name.slice(2)];
          const next = known ? ((changed = true), known) : val.replace(COLOR, (m) => { const x = recolor(m, F); if (x) { changed = true; return x; } return m; });
          // Every color declaration is copied, also unchanged ones (`transparent`, `inherit`, a red),
          // so Gmail's own order holds among the copies: `.Hy .n{background:#404040}` is undone by a
          // later `.l.n{background:transparent}`, and a recolored copy alone would win over it.
          if (changed || !custom) decls += name + ":" + next + (r.style.getPropertyPriority(name) ? " !important" : "") + ";";
        }
        if (decls) out.push(wrap(outsideEditors(r.selectorText) + "{" + decls + "}"));
        // Gmail's own value of a Material color variable: editors get it back (`editorCss`).
        if (r.selectorText === ":root" || r.selectorText === "html" || r.selectorText === "body") {
          for (let i = 0; i < r.style.length; i++) {
            const name = r.style[i];
            if (name.startsWith("--gm3-") && !st.ownVars.has(name)) {
              const val = r.style.getPropertyValue(name).trim();
              if (rgba(val)) st.ownVars.set(name, val);
            }
          }
        }
      }
    };
    walk(sheet.cssRules, (body) => body);
    return { text: out.join("\n"), filters };
  };
  // Each Gmail sheet's copies go in a <style> of their own right after that sheet (`COPY` + n):
  // copies keep Gmail's order among themselves and each follows its original, as one big sheet
  // after all of Gmail's did, but a new Gmail sheet only adds one small sheet. Writing one big
  // sheet again made WebKit parse megabytes after every click that loaded styles.
  const removeCopies = () => { for (const el of document.querySelectorAll('style[id^="' + COPY + '"]')) el.remove(); st.copies = []; st.built = new WeakMap(); };
  const build = (F, material, palette, filters, report) => {
    if (!st.built) st.built = new WeakMap();
    if (!st.copies) st.copies = [];
    // First every sheet's copies, then the page: inserting sheets while walking the live
    // `document.styleSheets` made WebKit update its sheet list again at every step.
    const todo = [];
    for (const sheet of [...document.styleSheets]) {
      const node = sheet.ownerNode;
      if (node && node.id && node.id.startsWith("forgor-")) continue;
      let count;
      try { count = sheet.cssRules.length; } catch (_) { continue; }
      let done = st.built.get(sheet);
      if (!done || done.palette !== palette || done.count !== count) {
        const t = report ? performance.now() : 0;
        done = { palette, count, el: done && done.el, written: done && done.written, ...buildSheet(sheet, F, material) };
        st.built.set(sheet, done);
        if (report) {
          const ms = performance.now() - t;
          report.sheets.push({ rules: count, ms });
          report.longest = Math.max(report.longest, ms);
        }
      }
      for (const f of done.filters) filters.add(f);
      todo.push([node, done]);
    }
    const live = new Set();
    const written = report ? performance.now() : 0;
    for (const [node, done] of todo) {
      if (!done.text) { if (done.el) { done.el.remove(); done.el = null; done.written = null; } continue; }
      if (!done.el) {
        done.el = document.createElement("style");
        done.el.id = COPY + (st.copyId = (st.copyId || 0) + 1);
        st.copies.push(done.el);
      }
      // The text first, then into place (a sheet that's already in the page is parsed again on each change):
      // right after its sheet, or at the end of <head> for a sheet without an element of its own.
      if (done.written !== done.text) { done.el.textContent = done.text; done.written = done.text; }
      const after = node && node.isConnected ? node : null;
      if (after ? after.nextSibling !== done.el : done.el.parentNode !== (document.head || document.documentElement)) {
        if (after) after.after(done.el); else (document.head || document.documentElement).append(done.el);
      }
      live.add(done.el);
    }
    st.copies = st.copies.filter((el) => live.has(el) || (el.remove(), false));
    if (report) report.longest = Math.max(report.longest, performance.now() - written);
  };

  // Debug builds: what one rebuild cost. `total` = the synchronous work here; `frame` = until
  // the page drew its next frame after it (WebKit applies the new sheets then), when it draws
  // at all (a parked webview may not: then null after a second).
  const sendTiming = (report, t0) => {
    report.total = performance.now() - t0;
    let sent = false;
    const send = (frame) => {
      if (sent) return;
      sent = true;
      const data = {
        reason: report.reason,
        sheets: report.sheets.map((s) => ({ rules: s.rules, ms: Math.round(s.ms * 10) / 10 })),
        totalSheets: document.styleSheets.length,
        totalRules: report.totalRules,
        total: Math.round(report.total * 10) / 10,
        longest: Math.round(report.longest * 10) / 10,
        frame: frame === null ? null : Math.round(frame * 10) / 10,
        visible: document.visibilityState === "visible",
      };
      try {
        const ipc = window.__TAURI_INTERNALS__;
        if (ipc && ipc.invoke) ipc.invoke("plugin:gmail-page|signal", { what: "theme-timing", data }).catch(() => {});
      } catch (_) {}
    };
    requestAnimationFrame(() => setTimeout(() => send(performance.now() - t0), 0));
    setTimeout(() => send(null), 1000);
  };

  // Mail itself (`.a3s`, the sender's HTML) isn't Gmail's styling: in dark mode its dark text
  // would sit on Forgor's dark background. Like dark-mode readers: dark text on a see-through
  // background gets Forgor's text color; parts of the mail with their own background (banners,
  // newsletters) keep their colors, since they were designed together. Undone in light mode or off.
  // Never an inline style (up to Gmail Forgor 1.2.0 it was `style="color:… !important"`): Gmail
  // quotes a mail's HTML in a reply or forward, and the copy went out with Forgor's light text.
  // A bare marker attribute + a rule in our own sheet (`mailCss`), which applies to mail being
  // read only; markers that reach an editor anyway are taken out again (`compose`).
  const MARK = "data-forgor-dark";
  const lum = (v) => (0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]) / 255;
  const inEditor = (el) => !!(el.closest && el.closest(EDITOR)) || el.isContentEditable;
  const fixMail = (el) => {
    const cs = getComputedStyle(el);
    const bg = rgba(cs.backgroundColor);
    if ((bg && bg[3] > 0.5) || (cs.backgroundImage && cs.backgroundImage !== "none")) return;
    // Its own color, not ours: marked ones are measured without the rule (`data-forgor-dark` = dark).
    const c = el.hasAttribute(MARK) ? null : rgba(cs.color);
    if (c && lum(c) < 0.45) el.setAttribute(MARK, "");
    for (const kid of el.children) fixMail(kid);
  };
  const unfixMail = () => {
    for (const el of document.querySelectorAll("[" + MARK + "]")) el.removeAttribute(MARK);
    // Older Forgor's inline colors (a page that was themed before an update): put back.
    for (const el of document.querySelectorAll("[data-forgor-color]")) {
      const [value, prio] = el.getAttribute("data-forgor-color").split("|");
      el.removeAttribute("data-forgor-color");
      if (value) el.style.setProperty("color", value, prio); else el.style.removeProperty("color");
    }
    for (const m of document.querySelectorAll(".a3s[data-forgor-mail]")) m.removeAttribute("data-forgor-mail");
  };
  const mails = () => {
    const t = st.theme;
    const fg = t && t.mode === "dark" && t.colors && t.colors.fg;
    if (!fg) return;
    for (const m of document.querySelectorAll(".a3s")) {
      if (inEditor(m)) continue;
      // Again when the mail changes (quoted text shown, images loaded).
      const sig = String(m.childElementCount) + ":" + m.textContent.length;
      if (m.getAttribute("data-forgor-mail") === sig) continue;
      m.setAttribute("data-forgor-mail", sig);
      fixMail(m);
    }
  };

  // Dark mode's own rules: marked mail text (never inside an editor), and the editors. An editor
  // keeps Gmail's light-mode computed colors exactly (copies skip it, Material variables and the
  // color scheme are Gmail's own again there), so whatever WebKit writes into its HTML is what
  // Gmail itself would write; it's shown dark by inverting it (`filter`, not a color: WebKit never
  // copies a filter into the content), pictures inverted back.
  const INVERT = "invert(1) hue-rotate(180deg)";
  const darkCss = (fg) => {
    const ownVars = [...st.ownVars].map(([k, v]) => k + ":" + v + " !important;").join("");
    const editors = EDITOR.split(", ");
    return (
      ".a3s[" + MARK + "], .a3s [" + MARK + "]:not(" + editors.map((e) => e + " *").join(", ") + "){color:" + fg + "!important}\n" +
      editors.join(",") + "{color-scheme:light!important;color:" + EDITOR_TEXT + "!important;" + ownVars + "filter:" + INVERT + "}\n" +
      editors.flatMap((e) => ["img", "video", "picture", "canvas", "iframe"].map((t) => e + " " + t)).join(",") + "{filter:" + INVERT + "}"
    );
  };
  const compose = () => {
    const t = st.theme;
    const fg = t && t.mode === "dark" && t.colors && t.colors.fg;
    let el = document.getElementById(COMPOSE);
    if (!fg) { if (el) el.remove(); return; }
    // Our markers that reached an editor (a quoted mail) leave it: they'd go out with the mail.
    for (const e of document.querySelectorAll(EDITOR.split(", ").map((x) => x + " [" + MARK + "], " + x + " [data-forgor-mail]").join(", "))) {
      e.removeAttribute(MARK);
      e.removeAttribute("data-forgor-mail");
    }
    const text = darkCss(fg);
    el = styleEl(COMPOSE);
    if (el.textContent !== text) el.textContent = text;
  };
  // Copying (or dragging) from a mail being read: WebKit puts the computed, recolored (light)
  // colors in the clipboard, and pasted into a compose window they'd go out as white text. In
  // dark mode the clipboard gets the selection's own HTML instead, without our markers.
  const cleanTransfer = (e, data) => {
    const t = st.theme;
    if (!t || t.mode !== "dark" || !data) return;
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const node = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
    const focus = sel.focusNode && (sel.focusNode.nodeType === 1 ? sel.focusNode : sel.focusNode.parentElement);
    if (!node || !focus || inEditor(node) || inEditor(focus)) return;
    const box = document.createElement("div");
    for (let i = 0; i < sel.rangeCount; i++) box.append(sel.getRangeAt(i).cloneContents());
    for (const el of box.querySelectorAll("[" + MARK + "], [data-forgor-mail], [data-forgor-color]")) {
      el.removeAttribute(MARK);
      el.removeAttribute("data-forgor-mail");
      el.removeAttribute("data-forgor-color");
    }
    try {
      data.setData("text/html", box.innerHTML);
      data.setData("text/plain", sel.toString());
      if (e.type === "copy") e.preventDefault();
    } catch (_) {}
  };
  if (!st.copyHook) {
    st.copyHook = true;
    document.addEventListener("copy", (e) => cleanTransfer(e, e.clipboardData), true);
    document.addEventListener("dragstart", (e) => { if (e.target && e.target.nodeType === 3) cleanTransfer(e, e.dataTransfer); }, true);
  }

  // The icon filters: one per color, `sRGB` so the color comes out exactly; alpha = the picture's.
  const icons = (colors) => {
    let svg = document.getElementById(ICONS);
    if (!colors || !colors.size) { if (svg) svg.remove(); return; }
    const NS = "http://www.w3.org/2000/svg";
    if (!svg) {
      svg = document.createElementNS(NS, "svg");
      svg.id = ICONS;
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("style", "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none");
    }
    if (svg.parentNode !== document.documentElement) document.documentElement.append(svg);
    // Unchanged: leave the filters alone (replacing them repaints every icon).
    const sig = [...colors].sort().join(" ");
    if (svg.getAttribute("data-colors") === sig) return;
    svg.setAttribute("data-colors", sig);
    svg.replaceChildren();
    for (const c of colors) {
      const v = rgba(c);
      const f = document.createElementNS(NS, "filter");
      f.id = filterId(c);
      f.setAttribute("color-interpolation-filters", "sRGB");
      const m = document.createElementNS(NS, "feColorMatrix");
      m.setAttribute("type", "matrix");
      m.setAttribute("values", [0, 1, 2].map((i) => "0 0 0 0 " + (v[i] / 255).toFixed(4)).join(" ") + " 0 0 0 " + v[3] + " 0");
      f.append(m);
      svg.append(f);
    }
  };

  const styleEl = (id) => {
    let el = document.getElementById(id);
    if (!el) { el = document.createElement("style"); el.id = id; }
    const parent = document.head || document.documentElement;
    if (el.parentNode !== parent || (el.nextSibling && !(el.nextSibling.id || "").startsWith("forgor-"))) parent.append(el);
    return el;
  };
  const place = (trigger) => {
    const t = st.theme;
    if (!t) {
      for (const id of [VARS, RULES, COMPOSE, ICONS]) { const el = document.getElementById(id); if (el) el.remove(); }
      removeCopies();
      st.key = "";
      unfixMail();
      return;
    }
    const vars = styleEl(VARS);
    if (vars.textContent !== t.css) vars.textContent = t.css;
    const rules = styleEl(RULES);
    const c = t.colors || {};
    // Red, green, blue only: the alpha comes from Gmail's own color (a 6% hover stays 6%).
    const rgb = (x) => { const v = rgba(x || ""); return v && v.slice(0, 3); };
    const F = { bg: rgb(c.bg), fg: rgb(c.fg), primary: rgb(c.primary), key: JSON.stringify(c) + JSON.stringify(t.vars || {}) };
    if (!F.bg || !F.fg || !F.primary) return;
    let rulesNow = 0;
    for (const sheet of document.styleSheets) {
      const node = sheet.ownerNode;
      if (node && node.id && node.id.startsWith("forgor-")) continue;
      try { rulesNow += sheet.cssRules.length; } catch (_) {}
    }
    const key = JSON.stringify(t.colors) + "|" + document.styleSheets.length + "|" + rulesNow;
    if (key !== st.key) {
      const t0 = timing ? performance.now() : 0;
      const report = timing ? { reason: !st.key ? "first" : st.key.split("|")[0] !== key.split("|")[0] ? "palette" : trigger || "theme", sheets: [], longest: 0, totalRules: rulesNow } : null;
      // Other colors or mode: mail is looked at again.
      if (st.key.split("|")[0] !== key.split("|")[0]) unfixMail();
      st.key = key;
      // Gmail's logo is a picture with grey text: its own dark-theme version in dark mode.
      const logo = t.mode === "dark" ? '\nimg[src*="/logo_gmail_lockup_default_"]{content:url("https://ssl.gstatic.com/ui/v1/icons/mail/rfr/logo_gmail_lockup_dark_2x_r7.png")}' : "";
      const filters = new Set();
      build(F, t.vars || {}, F.key, filters, report);
      // RULES now only holds the logo; the recolored rules sit next to Gmail's sheets (`build`).
      if (rules.textContent !== logo) rules.textContent = logo;
      icons(filters);
      mails();
      compose();
      if (report) sendTiming(report, t0);
    }
  };
  place("theme");
  if (!document.head) document.addEventListener("DOMContentLoaded", () => place("dom-ready"), { once: true });
  // Gmail adds its own styles as it goes: recolor those too and stay last.
  if (!st.observer) {
    st.observer = new MutationObserver(() => {
      clearTimeout(st.timer);
      st.timer = setTimeout(() => place("head"), 150);
    });
    const watch = () => document.head && st.observer.observe(document.head, { childList: true });
    if (document.head) watch(); else document.addEventListener("DOMContentLoaded", watch, { once: true });
    addEventListener("load", () => setTimeout(() => place("load"), 0));
    // Gmail also adds stylesheets later and outside <head> (the Out of Office bar's): look again
    // whenever the number of stylesheets changed (cheap; `place` does nothing otherwise).
    setInterval(() => { if (st.theme) place("check-3s"); }, 3000);
    // An opened mail: soon, not at the next 3 s look.
    const MAILISH = '.a3s, [g_editable="true"]';
    const touchesMail = (list) => list.some((m) => {
      const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (el && el.closest(MAILISH)) return true;
      for (const n of m.addedNodes) if (n.nodeType === 1 && (n.matches(MAILISH) || n.querySelector(MAILISH))) return true;
      return false;
    });
    // Right away, in the observer's callback: it runs before the page is drawn, so an opened mail shows
    // in its final colors in its first frame. Up to Dec 2026 this waited 250 ms and the mail's own dark
    // text showed first. At most once a frame; changes later in the same frame get the next one.
    let ranAt = -1;
    const frameNow = () => Math.floor(performance.now() / 16);
    st.mailObserver = new MutationObserver((list) => {
      if (!st.theme || st.theme.mode !== "dark" || !touchesMail(list)) return;
      if (frameNow() !== ranAt) {
        ranAt = frameNow();
        mails();
        compose();
      } else if (!st.mailTimer) {
        st.mailTimer = requestAnimationFrame(() => { st.mailTimer = 0; ranAt = frameNow(); mails(); compose(); });
      }
    });
    const watchBody = () => document.body && st.mailObserver.observe(document.body, { childList: true, subtree: true });
    if (document.body) watchBody(); else document.addEventListener("DOMContentLoaded", watchBody, { once: true });
  }
})
"##;

/// Gmail's variables Forgor may set: Google's Material 3 tokens (`gm3-…`) and
/// our own (`forgor-…`). Checked against Gmail's page in the theme spike.
fn valid_var(name: &str) -> bool {
    let rest = name.strip_prefix("gm3-").or_else(|| name.strip_prefix("forgor-"));
    rest.is_some_and(|r| !r.is_empty() && r.len() <= 64 && r.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'))
}

fn parse_color(value: &str) -> Option<String> {
    crate::access::hex_color(value, true).map(|hex| format!("#{}", hex.to_ascii_lowercase()))
}

/// The stylesheet from what the page sent: known kinds of names and plain colors only.
fn build_css(appearance: &str, vars: &std::collections::HashMap<String, String>) -> Result<GmailTheme, String> {
    let mode = match appearance {
        "light" => "light",
        "dark" => "dark",
        _ => return Err("Unknown appearance.".into()),
    };
    if vars.is_empty() || vars.len() > 300 {
        return Err("Not a theme.".into());
    }
    let mut names: Vec<&String> = vars.keys().collect();
    names.sort();
    let mut body = String::new();
    let mut material = std::collections::BTreeMap::new();
    for name in names {
        let color = parse_color(&vars[name]).filter(|_| valid_var(name)).ok_or("Not a theme.")?;
        body.push_str(&format!("--{name}:{color} !important;"));
        if name.starts_with("gm3-") {
            material.insert(name.clone(), color);
        }
    }
    // Gmail's fixed colors are recolored in the page from these (THEME_SCRIPT).
    let mut colors = std::collections::BTreeMap::new();
    for (name, key) in [("forgor-bg", "bg"), ("forgor-fg", "fg"), ("forgor-primary", "primary")] {
        let color = vars.get(name).and_then(|v| parse_color(v)).filter(|c| c.len() == 7).ok_or("Not a theme.")?;
        colors.insert(key, color);
    }
    Ok(GmailTheme { mode, css: format!(":root,body,[style*=\"--gm3-\"]{{{body}}}:root{{color-scheme:{mode};}}"), colors, vars: material })
}

fn apply_theme(view: &Webview) {
    let theme = THEME.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let Some(theme) = theme else { return };
    let payload = serde_json::to_string(&theme).unwrap_or_else(|_| "null".into());
    let _ = view.eval(format!("{}({payload})", THEME_SCRIPT.trim()));
}

/// Forgor's current theme for Gmail (`appearance` and Gmail's CSS variables
/// without `--`, as `#rrggbb(aa)`), or none for Gmail's own.
#[tauri::command]
pub async fn gmail_view_theme(
    app: AppHandle,
    webview: Webview,
    appearance: Option<String>,
    vars: Option<std::collections::HashMap<String, String>>,
) -> Result<(), String> {
    only_main(&webview)?;
    let theme = match (appearance, vars) {
        (Some(a), Some(v)) => Some(build_css(&a, &v)?),
        _ => None,
    };
    *THEME.lock().unwrap_or_else(|e| e.into_inner()) = Some(theme);
    if let Some(view) = app.get_webview(LABEL) {
        apply_theme(&view);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn theme_timing_lines_hold_numbers_only() {
        let data = serde_json::json!({ "reason": "head", "sheets": [{ "rules": 29512, "ms": 118.04 }], "totalSheets": 41, "totalRules": 61000, "total": 125.3, "longest": 118.0, "frame": null, "visible": true });
        assert_eq!(
            theme_timing_line(&data).unwrap(),
            "reason=head rebuilt=1 [29512r/118.0ms] sheets=41 rules=61000 total=125.3ms longest=118.0ms frame=none visible=true"
        );
        assert!(theme_timing_line(&serde_json::json!({ "reason": "<script>", "sheets": [], "total": 1, "longest": 1 })).is_none());
        assert!(theme_timing_line(&serde_json::json!({ "reason": "head", "sheets": [], "total": -1, "longest": 1 })).is_none());
    }

    #[test]
    fn gmail_links() {
        let ok = |u: &str| super::is_gmail_link(&url::Url::parse(u).unwrap());
        assert!(ok("https://mail.google.com/mail/u/0/#inbox/FMfcgzQ"));
        assert!(!ok("https://mail.google.com/chat/"));
        assert!(!ok("https://mail.google.com.evil.example/mail/"));
        assert!(!ok("http://mail.google.com/mail/"));
    }

    #[test]
    fn the_tab_only_shows_gmail_and_sign_in() {
        let ok = |u: &str, after: bool| page_allowed(&Url::parse(u).unwrap(), after);
        assert_eq!(ok("https://mail.google.com/mail/u/0/#inbox", false), (true, false));
        assert_eq!(ok("https://accounts.google.com/v3/signin/identifier", false), (true, true));
        assert_eq!(ok("https://www.google.com/accounts/SetSID", false), (true, true));
        // A company's own sign-in page, only when Google's sign-in sent you there.
        assert_eq!(ok("https://sso.example.com/saml", true), (true, true));
        assert_eq!(ok("https://sso.example.com/saml", false).0, false);
        // Google's other apps and anything else open in the browser.
        assert_eq!(ok("https://drive.google.com/drive/u/0/", false).0, false);
        assert_eq!(ok("https://drive.google.com/drive/u/0/", true).0, false);
        assert_eq!(ok("https://calendar.google.com/", false).0, false);
        assert_eq!(ok("https://www.google.com/search?q=x", false).0, false);
        assert_eq!(ok("https://example.com/", false).0, false);
        assert_eq!(ok("about:blank", false), (true, false));
    }

    use super::*;

    #[test]
    fn theme_takes_only_known_names_and_plain_colors() {
        let vars = |pairs: &[(&str, &str)]| pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect::<std::collections::HashMap<_, _>>();
        let base = [("forgor-bg", "#131316"), ("forgor-fg", "#ECECEF"), ("forgor-primary", "#7c6cf0")];
        let with = |extra: &[(&str, &str)]| vars(&[&base[..], extra].concat());
        let theme = build_css("dark", &with(&[("gm3-sys-color-surface", "#131316"), ("forgor-hover", "#1A1A1EFF")])).unwrap();
        assert!(theme.css.contains("--gm3-sys-color-surface:#131316 !important;"));
        assert!(theme.css.contains("--forgor-hover:#1a1a1eff !important;"));
        assert_eq!(theme.colors.get("fg").map(String::as_str), Some("#ececef"));
        assert_eq!(theme.vars.get("gm3-sys-color-surface").map(String::as_str), Some("#131316"));
        assert!(!theme.vars.contains_key("forgor-bg"));
        // The colors Gmail's own rules are recolored from must be there, solid.
        assert!(build_css("dark", &vars(&[("gm3-a", "#131316")])).is_err());
        assert!(build_css("dark", &vars(&[("forgor-bg", "#13131680"), ("forgor-fg", "#ffffff"), ("forgor-primary", "#ffffff")])).is_err());
        for bad in [
            with(&[("gm3-sys-color-surface", "red")]),
            with(&[("gm3-sys-color-surface", "#131316;}body{background:url(https://x)")]),
            with(&[("gm3-x;}*{x", "#131316")]),
            with(&[("background", "#131316")]),
            vars(&[]),
        ] {
            assert!(build_css("dark", &bad).is_err(), "{bad:?}");
        }
        assert!(build_css("sepia", &with(&[])).is_err());
    }

    #[test]
    fn threads_open_for_their_account() {
        assert_eq!(thread_url("someone@example.com", "18c2f0a9"), "https://mail.google.com/mail/?authuser=someone@example.com#inbox/18c2f0a9");
    }
}
