//! Slack Forgor: Slack's own web client (app.slack.com) shown inside the main
//! window as a child webview, like the T3 Code page (code_view.rs).
//!
//! Safety:
//! - Slack's page is remote: it gets none of Forgor's capabilities, and the
//!   main page can't script it (other page, other origin).
//! - Every command here only answers the main webview.
//! - What the page tells us (notifications, its title) is text written by
//!   anyone in the user's Slack: capped, stripped of control characters, and
//!   only ever shown as text.
//!
//! Notifications: the macOS webview has no web Notification API, so
//! `NOTIFY_SCRIPT` puts one in that always says "granted". Slack then calls it
//! for every message it would notify about (with the user's own Slack
//! settings: DND, muted channels, mentions only…). The page has no Tauri
//! access except one command (`plugin:slack-page|signal`, see `plugin()`),
//! which forwards to the main page as `slack://event`. (Signalling by
//! navigating to a made-up scheme, as T3's page does for shortcuts, replaced
//! Slack's own redirects: its sign-in never loaded.)
//!
//! The webview is made when the plugin starts and kept (hidden, at the
//! window's size) while the plugin is on, so notifications and the unread
//! count come in without the page being open.
//!
//! Huddles: Slack only offers them to a browser it takes for Chrome
//! (`user_agent`), opens them in a pop-out window (`pop_out`, centred, closed
//! when Slack closes it), and `NOTIFY_SCRIPT` makes WebKit's microphone/camera
//! answers look like Chrome's (see there).

use serde::Serialize;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewBuilder, WebviewUrl};

const LABEL: &str = "slack";
const HOME: &str = "https://app.slack.com/client";

/// Chrome's (macOS): Slack only offers huddles in the channel header to
/// browsers it takes for Chrome; with Safari's user agent the button wasn't
/// there at all (the webview itself is the same either way). WKWebView's
/// default (no browser name) got "browser not supported". Huddles, the
/// camera, devices and messages were checked working with this in Dec 2026.
/// WebView2's default (Edge, also Chromium) is fine.
#[cfg(target_os = "macos")]
fn user_agent() -> Option<String> {
    Some(CHROME_UA.into())
}
#[cfg(not(target_os = "macos"))]
fn user_agent() -> Option<String> {
    None
}

/// Keep the major version recent: Slack refuses browsers it thinks are old.
#[cfg(target_os = "macos")]
const CHROME_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

fn only_main(caller: &Webview) -> Result<(), String> {
    if caller.label() == "main" { Ok(()) } else { Err("Not allowed from this page.".into()) }
}

/// Runs in every frame before the page's own scripts; only acts in the top
/// frame on slack.com.
const NOTIFY_SCRIPT: &str = r#"
(() => {
  if (window.top !== window || !/(^|\.)slack\.com$/.test(location.hostname)) return;
  // Signals go to Forgor through Tauri's IPC, to the one command the
  // `slack-page` capability allows here (capabilities/slack.json). Looked up
  // per call: Tauri's internals may come after this script.
  const send = (what, data) => {
    try {
      const ipc = window.__TAURI_INTERNALS__;
      if (ipc && ipc.invoke) ipc.invoke("plugin:slack-page|signal", { what, data }).catch(() => {});
    } catch (_) {}
  };
  const text = (v) => (typeof v === "string" ? v : v == null ? "" : String(v)).slice(0, 2000);
  const shown = new Map();
  let next = 0;
  const notify = (title, opts, target) => {
    const id = String(++next);
    shown.set(id, target);
    if (shown.size > 200) shown.delete(shown.keys().next().value);
    send("notify", { id, title: text(title), body: text(opts && opts.body), tag: text(opts && opts.tag), url: location.pathname });
  };

  class ForgorNotification extends EventTarget {
    static get permission() { return "granted"; }
    static requestPermission(cb) {
      if (typeof cb === "function") cb("granted");
      return Promise.resolve("granted");
    }
    static get maxActions() { return 0; }
    constructor(title, opts = {}) {
      super();
      this.title = title;
      this.body = opts.body || "";
      this.tag = opts.tag || "";
      this.icon = opts.icon || "";
      this.data = opts.data;
      this.onclick = this.onclose = this.onerror = this.onshow = null;
      notify(title, opts, this);
      setTimeout(() => { const e = new Event("show"); this.dispatchEvent(e); this.onshow && this.onshow(e); }, 0);
    }
    close() {}
  }
  // Tauri's notification plugin puts its own Notification into every webview
  // (it asks Forgor's IPC, which refuses Slack's page): ours must stay. A
  // setter that ignores writes and a frozen class make its script stop at its
  // first write, whichever of the two runs first.
  Object.freeze(ForgorNotification);
  Object.defineProperty(window, "Notification", { get: () => ForgorNotification, set() {}, configurable: false, enumerable: true });

  // Some code asks the Permissions API instead. Microphone and camera too:
  // the webview grants every request (wry), but WebKit answers "prompt"
  // forever, and Slack then showed "Allow microphone access" during calls
  // that worked fine.
  const ALWAYS = ["notifications", "microphone", "camera"];
  if (navigator.permissions && navigator.permissions.query) {
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (d) =>
      d && ALWAYS.includes(d.name)
        ? Promise.resolve({ name: d.name, state: "granted", status: "granted", onchange: null, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } })
        : query(d);
  }

  // WebKit only shows a page its devices (ids, names, speakers) once that
  // page itself has used them, and Slack's call runs in the pop-out: the main
  // page kept seeing nameless devices, which Slack (thinking it's Chrome)
  // reads as "not allowed" ("Allow microphone access", "Unknown Device").
  // Opening a huddle, the main page briefly asks too and stops right away.
  let unlocked = false;
  const unlockDevices = () => {
    if (unlocked || !navigator.mediaDevices) return;
    unlocked = true;
    navigator.mediaDevices.getUserMedia({ audio: true, video: true })
      .catch(() => navigator.mediaDevices.getUserMedia({ audio: true }))
      .then((s) => s.getTracks().forEach((t) => t.stop()), () => { unlocked = false; });
  };
  const nativeOpen = window.open.bind(window);
  window.open = function (...args) {
    if (/huddle/i.test(String(args[2] || ""))) unlockDevices();
    const w = nativeOpen(...args);
    // Slack's pop-outs (huddles) close themselves with close(), which the
    // webview ignores (wry doesn't handle it): it left an empty window. Our
    // close() navigates the pop-out to forgor-close:, which its own navigation
    // handler (pop_out in Rust) answers by closing that window.
    if (w) {
      const close = () => { try { w.location.href = "forgor-close:"; } catch (_) {} };
      try { w.close = close; } catch (_) {}
      // Slack may also call close() from inside the pop-out's own document.
      try { w.addEventListener("DOMContentLoaded", () => { try { w.close = close; } catch (_) {} }); } catch (_) {}
    }
    return w;
  };
  // And notifications through a service worker registration.
  if (window.ServiceWorkerRegistration && ServiceWorkerRegistration.prototype) {
    ServiceWorkerRegistration.prototype.showNotification = function (title, opts) {
      notify(title, opts || {}, null);
      return Promise.resolve();
    };
  }

  // Forgor clicked a notification in its history: do what Slack wanted.
  window.__forgorSlackClick = (id) => {
    const n = shown.get(String(id));
    if (!n) return false;
    const e = new Event("click", { cancelable: true });
    n.dispatchEvent(e);
    if (typeof n.onclick === "function") n.onclick(e);
    return true;
  };

  // Unread state. Exact: Slack's own `client.counts` (every conversation,
  // also ones its sidebar hasn't drawn: the sidebar is a virtual list, and
  // collapsed sections aren't drawn either), asked with the session of the
  // page it runs in; the token never leaves the page. Muted channels left
  // out (`users.prefs.get`). Fallback when Slack changes that internal API:
  // the sidebar's unread (bold) rows and their number badges.
  // Asked when the title changes (it does on every new or read message), at
  // most every 5 s, and every minute.
  const teams = () => {
    try {
      const cfg = JSON.parse(localStorage.getItem("localConfig_v2") || "{}");
      return Object.values(cfg.teams || {}).filter((t) => t && typeof t.token === "string");
    } catch (_) { return []; }
  };
  const api = async (team, method) => {
    const body = new FormData();
    body.append("token", team.token);
    const r = await fetch("/api/" + method, { method: "POST", body, credentials: "include" });
    const j = await r.json();
    if (!j || !j.ok) throw new Error((j && j.error) || "HTTP " + r.status);
    return j;
  };
  const muted = new Map(); // team id → { ids, at }
  const mutedIds = async (team) => {
    const known = muted.get(team.id);
    if (known && Date.now() - known.at < 10 * 60_000) return known.ids;
    const ids = new Set();
    try {
      const prefs = (await api(team, "users.prefs.get")).prefs || {};
      if (typeof prefs.muted_channels === "string") prefs.muted_channels.split(",").filter(Boolean).forEach((id) => ids.add(id));
      const all = typeof prefs.all_notifications_prefs === "string" ? JSON.parse(prefs.all_notifications_prefs) : prefs.all_notifications_prefs;
      Object.entries((all && all.channels) || {}).forEach(([id, p]) => { if (p && p.muted) ids.add(id); });
    } catch (_) {}
    muted.set(team.id, { ids, at: Date.now() });
    return ids;
  };
  // DMs Slack itself doesn't count (it shows Slackbot's unreads as a faint
  // dot, and closed DMs aren't in the sidebar): looked up once per DM.
  const ignoredDm = new Map(); // DM id → true/false
  const ignoreDm = async (team, id) => {
    if (ignoredDm.has(id)) return ignoredDm.get(id);
    let ignore = false;
    try {
      const info = (await api(team, "conversations.info?channel=" + encodeURIComponent(id))).channel || {};
      ignore = info.user === "USLACKBOT" || info.is_open === false || info.is_user_deleted === true;
      ignoredDm.set(id, ignore);
    } catch (_) {}
    return ignore;
  };
  const fromApi = async () => {
    const list = teams();
    if (!list.length) throw new Error("no teams");
    let conversations = 0, mentions = 0, dms = 0;
    for (const team of list) {
      const c = await api(team, "client.counts");
      const skip = await mutedIds(team);
      for (const kind of ["channels", "mpims", "ims"]) {
        for (const x of c[kind] || []) {
          if (!x || !x.has_unreads && !x.mention_count) continue;
          if (kind === "channels" && skip.has(x.id) && !x.mention_count) continue;
          if (kind === "ims" && !x.mention_count && await ignoreDm(team, x.id)) continue;
          conversations += 1;
          mentions += x.mention_count || 0;
          if (kind !== "channels" && x.has_unreads) dms += 1;
        }
      }
      mentions += (c.threads && c.threads.mention_count) || 0;
    }
    return { conversations, mentions, dms };
  };
  const fromSidebar = () => {
    const rows = new Map();
    for (const row of document.querySelectorAll(".p-channel_sidebar__channel--unread")) {
      const id = row.closest("[data-qa-channel-sidebar-channel-id]")?.getAttribute("data-qa-channel-sidebar-channel-id") || row.textContent.trim();
      let n = 0;
      for (const b of row.querySelectorAll("[class*='badge'],[data-qa*='badge'],[class*='mention']")) {
        const v = parseInt(b.textContent.trim(), 10);
        if (v > 0) n = Math.max(n, v);
      }
      rows.set(id, n);
    }
    let mentions = 0;
    rows.forEach((n) => { mentions += n; });
    return { conversations: rows.size, mentions, dms: 0 };
  };
  let lastTitle = null, lastUnread = null, lastAsked = 0, pending = 0, asking = false;
  const ask = async () => {
    pending = 0;
    if (asking) return;
    asking = true;
    lastAsked = Date.now();
    let unread;
    try { unread = await fromApi(); } catch (_) { unread = fromSidebar(); }
    asking = false;
    const key = unread.conversations + "/" + unread.mentions + "/" + unread.dms;
    if (key !== lastUnread) {
      lastUnread = key;
      send("unread", unread);
    }
  };
  const askSoon = () => {
    if (pending) return;
    pending = setTimeout(ask, Math.max(0, 5000 - (Date.now() - lastAsked)));
  };
  new MutationObserver(() => {
    if (document.title === lastTitle) return;
    lastTitle = document.title;
    send("title", { title: text(document.title) });
    askSoon();
  }).observe(document, { subtree: true, childList: true, characterData: true });
  addEventListener("load", () => setTimeout(ask, 3000));
  setInterval(askSoon, 60_000);
})();
"#;

/// Cuts text from the page to `max` characters without control characters.
fn clean(v: Option<&serde_json::Value>, max: usize) -> String {
    let s = v.and_then(|v| v.as_str()).unwrap_or_default();
    s.chars().filter(|c| !c.is_control() || *c == '\n').take(max).collect()
}

/// A count from the page, within reason.
fn count(v: Option<&serde_json::Value>) -> u32 {
    v.and_then(|v| v.as_u64()).unwrap_or(0).min(9999) as u32
}

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum SlackEvent {
    Notify { id: String, title: String, body: String, tag: String, url: String },
    Title { title: String },
    Unread { conversations: u32, mentions: u32, dms: u32 },
    /// A file Slack downloads (to the Downloads folder): started, or failed.
    Download { name: String, failed: bool },
}

/// The inline plugin with the one command Slack's page may call (build.rs
/// declares it, capabilities/slack.json grants it to the `slack` webview on
/// app.slack.com only). A plugin, not an app command: one permissioned app
/// command would make Tauri check permissions for all of Forgor's.
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("slack-page").invoke_handler(tauri::generate_handler![signal]).build()
}

/// What Slack's page reports (notifications, its title).
#[tauri::command]
fn signal(app: AppHandle, webview: Webview, what: String, data: serde_json::Value) -> Result<(), String> {
    let from_slack = webview.label() == LABEL && webview.url().is_ok_and(|u| u.scheme() == "https" && u.host_str() == Some("app.slack.com"));
    if !from_slack {
        return Err("Not allowed from this page.".into());
    }
    let event = match what.as_str() {
        "notify" => SlackEvent::Notify {
            id: clean(data.get("id"), 20),
            title: clean(data.get("title"), 200),
            body: clean(data.get("body"), 1000),
            tag: clean(data.get("tag"), 200),
            url: clean(data.get("url"), 300),
        },
        "title" => SlackEvent::Title { title: clean(data.get("title"), 300) },
        "unread" => SlackEvent::Unread {
            conversations: count(data.get("conversations")),
            mentions: count(data.get("mentions")),
            dms: count(data.get("dms")),
        },
        _ => return Ok(()),
    };
    app.emit_to("main", "slack://event", event).map_err(|e| e.to_string())
}

/// Slack and whatever it signs in through (Google, Okta, Microsoft…) stay in
/// the webview; the page's signals go to the app; other schemes (mailto…)
/// open outside, except `slack://` (it would start Slack's own app).
fn navigation_allowed(app: &AppHandle, url: &Url) -> bool {
    match url.scheme() {
        "https" | "about" | "blob" | "data" => true,
        "slack" => false,
        _ => {
            open_outside(app, url);
            false
        }
    }
}

fn open_outside(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        use tauri_plugin_opener::OpenerExt;
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

fn top_offset(window: &tauri::Window, viewport: f64) -> f64 {
    if !cfg!(target_os = "macos") || viewport <= 0.0 {
        return 0.0;
    }
    let (Ok(inner), Ok(scale)) = (window.inner_size(), window.scale_factor()) else {
        return 0.0;
    };
    (inner.height as f64 / scale - viewport).max(0.0)
}

/// Held while making the webview: the plugin's start and the page's first
/// placement come at the same moment, and the second `add_child` failed with
/// "a webview with label `slack` already exists".
static CREATING: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Slack's own pop-out windows (a huddle: `window.open("about:blank")`, then
/// Slack draws into it); every other new window is a link for the browser.
fn is_slack_popup(url: &Url) -> bool {
    url.as_str() == "about:blank" || (url.scheme() == "https" && url.host_str().is_some_and(|h| h == "slack.com" || h.ends_with(".slack.com")))
}

/// A window of its own for a Slack pop-out, made with the settings WebKit
/// hands us (`features`), so Slack keeps its handle on it and can draw into
/// it. Remote like the Slack webview: no capabilities (its label matches none).
fn pop_out(app: &AppHandle, features: tauri::webview::NewWindowFeatures) -> Result<tauri::WebviewWindow, String> {
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);
    let label = format!("slack-pop-out-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    let nav_app = app.clone();
    let link_app = app.clone();
    let own = label.clone();
    let mut builder = tauri::WebviewWindowBuilder::new(app, label, WebviewUrl::External("about:blank".parse().map_err(|e: url::ParseError| e.to_string())?))
        .window_features(features)
        .title("Slack")
        .disable_drag_drop_handler()
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .on_navigation(move |url| {
            // Slack closed it (NOTIFY_SCRIPT's close()).
            if url.scheme() == "forgor-close" {
                let (app, own) = (nav_app.clone(), own.clone());
                std::thread::spawn(move || {
                    if let Some(window) = app.get_webview_window(&own) {
                        let _ = window.close();
                    }
                });
                return false;
            }
            navigation_allowed(&nav_app, url)
        })
        .on_new_window(move |url, _| {
            open_outside(&link_app, &url);
            tauri::webview::NewWindowResponse::Deny
        })
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(if title.trim().is_empty() { "Slack" } else { &title });
        });
    if let Some(ua) = user_agent() {
        builder = builder.user_agent(&ua);
    }
    let window = builder.build().map_err(|e| e.to_string())?;
    // Slack places it from where it thinks its browser window is, which in a
    // webview inside Forgor came out at the bottom right of the screen.
    let _ = window.center();
    // WebKit may apply Slack's position after this: centre again once it's up.
    let later = window.clone();
    std::thread::spawn(move || {
        for wait in [150, 600] {
            std::thread::sleep(std::time::Duration::from_millis(wait));
            let _ = later.center();
        }
    });
    Ok(window)
}

/// Makes the Slack webview (hidden) when it doesn't exist yet.
fn ensure(app: &AppHandle) -> Result<Webview, String> {
    let _creating = CREATING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(view) = app.get_webview(LABEL) {
        return Ok(view);
    }
    let window = app.get_window("main").ok_or("No main window.")?;
    let home: Url = HOME.parse().map_err(|e: url::ParseError| e.to_string())?;
    let nav_app = app.clone();
    let popup_app = app.clone();
    let download_app = app.clone();
    let mut builder = WebviewBuilder::new(LABEL, WebviewUrl::External(home))
        .disable_drag_drop_handler()
        .initialization_script(NOTIFY_SCRIPT)
        // Hidden most of the time, and it must keep receiving messages.
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .on_navigation(move |url| navigation_allowed(&nav_app, url))
        // Files: wry puts them in Downloads (adding " (1)" when the name is
        // taken); without a handler WebKit cancels every download.
        .on_download(move |_, event| {
            match event {
                tauri::webview::DownloadEvent::Requested { destination, .. } => {
                    let name = destination.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                    let _ = download_app.emit_to("main", "slack://event", SlackEvent::Download { name, failed: false });
                }
                tauri::webview::DownloadEvent::Finished { success: false, path, .. } => {
                    let name = path.and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned())).unwrap_or_default();
                    let _ = download_app.emit_to("main", "slack://event", SlackEvent::Download { name, failed: true });
                }
                _ => {}
            }
            true
        })
        .on_new_window(move |url, features| {
            if is_slack_popup(&url) {
                match pop_out(&popup_app, features) {
                    Ok(window) => return tauri::webview::NewWindowResponse::Create { window },
                    Err(e) => eprintln!("Slack Forgor: couldn't open Slack's window: {e}"),
                }
            }
            open_outside(&popup_app, &url);
            tauri::webview::NewWindowResponse::Deny
        });
    if let Some(ua) = user_agent() {
        builder = builder.user_agent(&ua);
    }
    // Hidden, but at a real size: at 1×1 Slack drew its narrow layout,
    // without the sidebar whose unread rows Forgor counts.
    let size = window
        .inner_size()
        .ok()
        .zip(window.scale_factor().ok())
        .map(|(s, f)| LogicalSize::new(s.width as f64 / f, s.height as f64 / f))
        .unwrap_or(LogicalSize::new(1200.0, 800.0));
    let view = window.add_child(builder, LogicalPosition::new(0.0, 0.0), size).map_err(|e| e.to_string())?;
    view.hide().map_err(|e| e.to_string())?;
    Ok(view)
}

/// Starts Slack in the background (the plugin's `start`), so it can notify.
#[tauri::command]
pub async fn slack_view_start(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    ensure(&app).map(|_| ())
}

/// Closes it (the plugin was switched off): no more notifications.
#[tauri::command]
pub async fn slack_view_stop(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        view.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Shows the Slack webview at this rectangle (logical pixels of the page;
/// `viewport` is the page's height in the same pixels).
#[tauri::command]
pub async fn slack_view_place(app: AppHandle, webview: Webview, x: f64, y: f64, width: f64, height: f64, viewport: f64) -> Result<(), String> {
    only_main(&webview)?;
    let window = app.get_window("main").ok_or("No main window.")?;
    let view = ensure(&app)?;
    view.set_position(LogicalPosition::new(x, y + top_offset(&window, viewport))).map_err(|e| e.to_string())?;
    view.set_size(LogicalSize::new(width.max(1.0), height.max(1.0))).map_err(|e| e.to_string())?;
    view.show().map_err(|e| e.to_string())
}

/// Hides it (it keeps running, so notifications keep coming).
#[tauri::command]
pub async fn slack_view_hide(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        view.hide().map_err(|e| e.to_string())?;
        let _ = webview.set_focus();
    }
    Ok(())
}

#[tauri::command]
pub async fn slack_view_reload(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        view.reload().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// A notification was clicked in Forgor: let Slack's page handle the click
/// (it opens the conversation), or else open that page.
#[tauri::command]
pub async fn slack_view_click(app: AppHandle, webview: Webview, id: String, url: String) -> Result<(), String> {
    only_main(&webview)?;
    let view = ensure(&app)?;
    let id: u64 = id.parse().map_err(|_| "Unknown notification.")?;
    // Only Slack's own client paths.
    let path = if url.starts_with("/client/") && url.chars().all(|c| c.is_ascii_alphanumeric() || "/-_".contains(c)) { url } else { "/client".into() };
    let path = serde_json::to_string(&path).map_err(|e| e.to_string())?;
    // Unknown to the page (it was reloaded since): move Slack's own router there
    // instead of reloading the whole client.
    view.eval(format!(
        "window.__forgorSlackClick && window.__forgorSlackClick({id}) || (location.pathname !== {path} && (history.pushState(null, '', {path}), dispatchEvent(new PopStateEvent('popstate'))));"
    ))
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_text_is_capped_and_plain() {
        let v = serde_json::json!("hi\u{7}\u{1b}[31m there\nnext");
        assert_eq!(clean(Some(&v), 100), "hi[31m there\nnext");
        assert_eq!(clean(Some(&serde_json::json!("abcdef")), 3), "abc");
        assert_eq!(clean(Some(&serde_json::json!(3)), 3), "");
    }
}
