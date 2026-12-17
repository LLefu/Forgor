//! Hubspot (plugin `hubspot`): a browser tab for HubSpot work, as a child
//! webview like Slack Forgor's and Gmail Forgor's (slack_view.rs explains the
//! safety model: a remote page with no capabilities, commands that only answer
//! the main webview). Unlike those it isn't held to one site: HubSpot's app,
//! the clients' live sites, preview links and the local dev server
//! (hslocal.net) all open here, so pages are only kept to http(s).
//!
//! HubSpot's app (app.hubspot.com, app-eu1…) may call one command,
//! `plugin:hubspot-page|signal`, for Forgor's shortcuts pressed there
//! (capabilities/hubspot.json); other sites get nothing.
//!
//! On macOS the tab also asks "Leave this page?" when a page with unsaved
//! changes is left (HubSpot's editors), asks for a user name and password on
//! password-protected sites (clients' staging sites), both as native sheets,
//! and reports pages that didn't load (the page shows an error page):
//! page_dialogs.rs's `attach_extras`.
use serde::Serialize;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewBuilder, WebviewUrl};
use crate::access::only_main;

use crate::slack_view::user_agent;

const LABEL: &str = "hubspot";
const HOME: &str = "https://app.hubspot.com/";

/// HubSpot's own app, where Forgor's shortcuts are passed on.
fn is_hubspot_app(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|h| h == "app.hubspot.com" || (h.starts_with("app-") && h.ends_with(".hubspot.com")))
}

/// Forgor shortcuts HubSpot's app doesn't use itself, sent to Forgor (`signal`
/// "shortcut"), like Gmail's: above all ⌘W / Ctrl+W, which closes the tab.
const SHORTCUT_SCRIPT: &str = r#"
(() => {
  if (window.top !== window || !/^app(-[a-z0-9]+)?\.hubspot\.com$/.test(location.hostname)) return;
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
      if (ipc && ipc.invoke) ipc.invoke("plugin:hubspot-page|signal", { what: "shortcut", data: { id } }).catch(() => {});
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

/// ⌘F / Ctrl+F on any page in the tab (also in frames, like the editor's
/// preview) asks Forgor for its find bar, and `__forgorFind` (run by
/// `hubspot_view_find`) searches with the page's own `window.find`. Any page
/// may load here, and only HubSpot's app has `signal`, so the page tells
/// Forgor by trying to open a `forgor-hubspot:` address, which
/// `navigation_allowed` cancels and turns into an event.
const FIND_SCRIPT: &str = r#"
(() => {
  const mac = /Mac/.test(navigator.platform);
  const tell = (what) => {
    if (window.top !== window) return window.top.postMessage({ forgorHubspot: what }, "*");
    try { location.href = "forgor-hubspot://" + what; } catch (_) {}
  };
  if (window.top === window) {
    window.addEventListener("message", (e) => {
      const what = e.data && e.data.forgorHubspot;
      if (what === "find" || what === "search") tell(what);
    });
  }
  window.addEventListener("keydown", (e) => {
    const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (mod && !e.altKey && e.code === "KeyF") {
      e.preventDefault();
      e.stopImmediatePropagation();
      // ⇧⌘F: Forgor's search popup (any site loads here, so not only through HubSpot's app's `signal`).
      tell(e.shiftKey ? "search" : "find");
    } else if (mod && !e.altKey && e.code === "KeyG") {
      e.preventDefault();
      e.stopImmediatePropagation();
      tell(e.shiftKey ? "find-previous" : "find-next");
    }
  }, true);
  if (window.top !== window) return;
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
      return tell("found?count=0&index=0");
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
    tell("found?count=" + total + "&index=" + Math.min(index, total));
  };
})();
"#;

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum HubspotEvent {
    Shortcut { id: String },
    /// A page started loading or finished (the address bar follows).
    Page { url: String, loading: bool },
    /// ⌘F (or ⌘G / ⇧⌘G) in the page: Forgor's find bar.
    Find { to: String },
    /// What the find bar found: `index` of `count` (0: none).
    Found { count: u32, index: u32 },
    /// A page didn't load: the tab shows an error page until a page loads.
    Error { error: crate::page_dialogs::LoadError },
}

/// page_dialogs.rs tells this when a page in the tab didn't load.
fn load_failed(app: &AppHandle, error: crate::page_dialogs::LoadError) {
    let _ = app.emit_to("main", "hubspot://event", HubspotEvent::Error { error });
}

/// A `forgor-hubspot://…` address from FIND_SCRIPT → the event it means.
fn find_event(url: &Url) -> Option<HubspotEvent> {
    match url.host_str()? {
        "find" => Some(HubspotEvent::Find { to: "open".into() }),
        "search" => Some(HubspotEvent::Shortcut { id: "search".into() }),
        "find-next" => Some(HubspotEvent::Find { to: "next".into() }),
        "find-previous" => Some(HubspotEvent::Find { to: "previous".into() }),
        "found" => {
            let num = |key: &str| url.query_pairs().find(|(k, _)| k == key).and_then(|(_, v)| v.parse::<u32>().ok()).unwrap_or(0).min(100_000);
            Some(HubspotEvent::Found { count: num("count"), index: num("index") })
        }
        _ => None,
    }
}

/// The inline plugin with the one command HubSpot's app may call (build.rs,
/// capabilities/hubspot.json: the `hubspot` webview on HubSpot's app only).
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("hubspot-page").invoke_handler(tauri::generate_handler![signal]).build()
}

#[tauri::command]
fn signal(app: AppHandle, webview: Webview, what: String, data: serde_json::Value) -> Result<(), String> {
    if webview.label() != LABEL || !webview.url().is_ok_and(|u| is_hubspot_app(&u)) {
        return Err("Not allowed from this page.".into());
    }
    match (what.as_str(), data.get("id").and_then(|v| v.as_str())) {
        ("shortcut", Some(id)) if PASSED_SHORTCUTS.contains(&id) => app.emit_to("main", "hubspot://event", HubspotEvent::Shortcut { id: id.into() }).map_err(|e| e.to_string()),
        _ => Ok(()),
    }
}

/// Web pages load here; other schemes (mailto, an app's link…) open outside (app links ask first: app_links.rs).
fn navigation_allowed(app: &AppHandle, url: &Url) -> bool {
    if crate::middle_click::handle(app, LABEL, url) {
        return false;
    }
    match url.scheme() {
        "https" | "http" | "about" | "blob" | "data" => true,
        "forgor-hubspot" => {
            if let Some(event) = find_event(url) {
                // The find bar is in Forgor's page: it gets the keys.
                if matches!(event, HubspotEvent::Find { .. } | HubspotEvent::Shortcut { .. }) {
                    if let Some(main) = app.get_webview("main") {
                        let _ = main.set_focus();
                    }
                }
                let _ = app.emit_to("main", "hubspot://event", event);
            }
            false
        }
        _ => {
            crate::app_links::elsewhere(app, LABEL, None, url);
            false
        }
    }
}

static CREATING: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Makes the webview (hidden) when it doesn't exist yet.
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
        // The inspector button (`hubspot_view_devtools`); every other webview has it only in debug builds.
        .devtools(true)
        .disable_drag_drop_handler()
        .initialization_script(SHORTCUT_SCRIPT)
        // Trackpad swipes: this tab's own pages, on every site it shows (swipe.rs).
        .initialization_script(&crate::swipe::page_history())
        .initialization_script_for_all_frames(FIND_SCRIPT)
        .initialization_script_for_all_frames(&crate::middle_click::script(false))
        .initialization_script_for_all_frames(crate::reload_key::SCRIPT)
        .on_page_load(move |_, payload| {
            let loading = matches!(payload.event(), tauri::webview::PageLoadEvent::Started);
            let _ = page_app.emit_to("main", "hubspot://event", HubspotEvent::Page { url: payload.url().to_string(), loading });
        })
        .on_navigation(move |url| navigation_allowed(&nav_app, url))
        .on_download(crate::downloads::handler(app.clone(), "Hubspot"))
        // The page's own alert/confirm/prompt (Tauri's dialog plugin answered confirm with yes).
        .initialization_script(crate::page_dialogs::NATIVE_DIALOGS_SCRIPT)
        // HubSpot opens previews and live pages in a new tab: here they open in this one.
        .on_new_window(move |url, _| {
            match popup_app.get_webview(LABEL) {
                Some(view) if matches!(url.scheme(), "http" | "https") => {
                    tauri::async_runtime::spawn(async move {
                        let _ = view.navigate(url);
                    });
                }
                _ => crate::app_links::elsewhere(&popup_app, LABEL, None, &url),
            }
            tauri::webview::NewWindowResponse::Deny
        });
    // Chrome's on macOS: Google's sign-in (HubSpot's "Sign in with Google") refuses browsers it doesn't know.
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
    crate::page_dialogs::attach(&view, "Hubspot");
    // "Leave this page?", sign-in for password-protected sites, and load errors (macOS).
    crate::page_dialogs::attach_extras(&view, crate::page_dialogs::Extras { leave: true, sign_in: true, load_failed: Some(load_failed) });
    crate::browser_fill::attach_view(&view);
    crate::inspector::prepare_soon(&view);
    crate::code_view::park(&view)?;
    Ok(view)
}

#[tauri::command]
pub async fn hubspot_view_start(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    ensure(&app).map(|_| ())
}

#[tauri::command]
pub async fn hubspot_view_stop(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        crate::windows::close_webview(&view).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn hubspot_view_place(
    app: AppHandle,
    webview: Webview,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    viewport: f64,
    window: Option<String>,
    area_x: Option<f64>,
    area_width: Option<f64>,
) -> Result<(), String> {
    only_main(&webview)?;
    let area = area_x.zip(area_width);
    *PLACED.lock().unwrap_or_else(|e| e.into_inner()) = Some(Placed { x, y, width, height, viewport, window: window.clone(), area });
    let host = crate::windows::host(&app, window.as_deref())?;
    let view = ensure(&app)?;
    crate::windows::place_in(&view, &host, x, y, width, height, viewport, area)
}

/// Where the page last put the tab, so it can be put back after the inspector moved it.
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

static PLACED: std::sync::Mutex<Option<Placed>> = std::sync::Mutex::new(None);

/// Puts the tab back where the page last placed it.
fn place_again(app: &AppHandle) {
    let Some(p) = PLACED.lock().unwrap_or_else(|e| e.into_inner()).clone() else { return };
    let (Some(view), Ok(host)) = (app.get_webview(LABEL), crate::windows::host(app, p.window.as_deref())) else { return };
    let _ = crate::windows::place_in(&view, &host, p.x, p.y, p.width, p.height, p.viewport, p.area);
}

#[tauri::command]
pub async fn hubspot_view_hide(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        crate::code_view::park(&view)?;
        crate::windows::focus_page(&app, &view);
    }
    Ok(())
}

/// Opens an address (http/https only).
#[tauri::command]
pub async fn hubspot_view_open(app: AppHandle, webview: Webview, url: String) -> Result<(), String> {
    only_main(&webview)?;
    let url: Url = url.trim().parse().map_err(|_| format!("“{url}” isn't an address."))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Only web addresses open here.".into());
    }
    ensure(&app)?.navigate(url).map_err(|e| e.to_string())
}

/// The address shown now (also after HubSpot's app moved without loading a page).
#[tauri::command]
pub async fn hubspot_view_url(app: AppHandle, webview: Webview) -> Result<Option<String>, String> {
    only_main(&webview)?;
    Ok(app.get_webview(LABEL).and_then(|v| crate::windows::url_of(&v)).map(|u| u.to_string()))
}

/// Back, forward or reload.
#[tauri::command]
pub async fn hubspot_view_go(app: AppHandle, webview: Webview, to: String) -> Result<(), String> {
    only_main(&webview)?;
    let view = app.get_webview(LABEL).ok_or("HubSpot isn't open.")?;
    match to.as_str() {
        "back" => view.eval("history.back()").map_err(|e| e.to_string()),
        "forward" => view.eval("history.forward()").map_err(|e| e.to_string()),
        "reload" => view.reload().map_err(|e| e.to_string()),
        _ => Err("Unknown direction.".into()),
    }
}

/// Gives the HubSpot tab the keys again (the find bar closed).
#[tauri::command]
pub async fn hubspot_view_focus(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        view.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The width of the system's scrollbar in points, 0 when macOS shows overlay
/// scrollbars (a trackpad, "Show scroll bars: automatically"). With always
/// visible ones the page's media queries leave it out, so Tablet / Phone add it
/// to the webview to give the page its full 776 / 375 px.
#[tauri::command]
pub async fn hubspot_scrollbar_width(app: AppHandle, webview: Webview) -> Result<f64, String> {
    only_main(&webview)?;
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(scrollbar_width());
    })
    .map_err(|e| e.to_string())?;
    rx.recv_timeout(std::time::Duration::from_secs(2)).map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
fn scrollbar_width() -> f64 {
    use objc2::runtime::AnyClass;
    let Some(scroller) = AnyClass::get(c"NSScroller") else { return 0.0 };
    // SAFETY: public AppKit class methods, called on the main thread.
    unsafe {
        let style: isize = objc2::msg_send![scroller, preferredScrollerStyle];
        if style != 0 {
            return 0.0; // NSScrollerStyleOverlay: drawn over the page, takes no width
        }
        let width: f64 = objc2::msg_send![scroller, scrollerWidthForControlSize: 0usize, scrollerStyle: 0isize];
        if width.is_finite() && (0.0..=40.0).contains(&width) { width } else { 0.0 }
    }
}

#[cfg(not(target_os = "macos"))]
fn scrollbar_width() -> f64 {
    0.0
}

/// Opens or closes the Web Inspector for the page in the tab (the inspector button).
#[tauri::command]
pub async fn hubspot_view_devtools(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    let view = app.get_webview(LABEL).ok_or("The HubSpot tab isn't open.")?;
    if view.is_devtools_open() {
        view.close_devtools();
        return Ok(());
    }
    // Docked, the inspector stays inside the tab's area (inspector.rs).
    if crate::inspector::prepare(&view) {
        view.open_devtools();
        return Ok(());
    }
    view.open_devtools();
    // Where it can't: `show` opens the inspector asynchronously (its own web process), so a
    // `detach` right after it is ignored: wait until it's visible, then detach
    // it and put the tab back where the page had it.
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let done = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        for _ in 0..40 {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            let Some(view) = app.get_webview(LABEL) else { return };
            let flag = done.clone();
            let _ = detach_inspector(&view, flag);
            if done.load(std::sync::atomic::Ordering::SeqCst) {
                break;
            }
        }
        // Detaching gives the webview its old frame back a moment later.
        for wait in [50, 300, 800] {
            tokio::time::sleep(std::time::Duration::from_millis(wait)).await;
            let again = app.clone();
            let _ = app.run_on_main_thread(move || place_again(&again));
        }
    });
    Ok(())
}

/// Docked, WebKit puts the inspector in the webview's superview (Forgor's whole
/// window) and resizes the webview to make room, ignoring where Forgor placed
/// it: once the inspector is visible, move it to a window of its own. Sets
/// `done` once it's visible (detached or not).
#[cfg(target_os = "macos")]
pub(crate) fn detach_inspector(view: &Webview, done: std::sync::Arc<std::sync::atomic::AtomicBool>) -> Result<(), String> {
    crate::windows::with_webview(&view, move |wv| {
        use objc2::rc::Retained;
        use objc2::runtime::AnyObject;
        // SAFETY: on macOS `inner()` is the WKWebView, this runs on the main thread, and
        // `_inspector` / `isVisible` / `detach` are WebKit's _WKInspector
        // (wry's own open_devtools uses `_inspector` and `show`).
        unsafe {
            // Private API: ask before every call (an unknown selector throws an
            // Objective-C exception, which aborts the app).
            let answers = |obj: &AnyObject, sel: objc2::runtime::Sel| -> bool { objc2::msg_send![obj, respondsToSelector: sel] };
            let web = &*(wv.inner() as *const AnyObject);
            if !answers(web, objc2::sel!(_inspector)) {
                done.store(true, std::sync::atomic::Ordering::SeqCst);
                return;
            }
            let inspector: Option<Retained<AnyObject>> = objc2::msg_send![web, _inspector];
            let Some(inspector) = inspector else { return };
            if !answers(&inspector, objc2::sel!(isVisible)) || !answers(&inspector, objc2::sel!(detach)) {
                eprintln!("Hubspot: WebKit's inspector can't be detached here");
                done.store(true, std::sync::atomic::Ordering::SeqCst);
                return;
            }
            let visible: bool = objc2::msg_send![&*inspector, isVisible];
            if !visible {
                return;
            }
            let () = objc2::msg_send![&*inspector, detach];
            done.store(true, std::sync::atomic::Ordering::SeqCst);
        }
    })
    .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn detach_inspector(_view: &Webview, done: std::sync::Arc<std::sync::atomic::AtomicBool>) -> Result<(), String> {
    done.store(true, std::sync::atomic::Ordering::SeqCst);
    Ok(())
}

/// Searches the page for `text` (the find bar): `fresh` = the text changed.
#[tauri::command]
pub async fn hubspot_view_find(app: AppHandle, webview: Webview, text: String, backwards: bool, fresh: bool) -> Result<(), String> {
    only_main(&webview)?;
    let view = app.get_webview(LABEL).ok_or("HubSpot isn't open.")?;
    let text: String = text.chars().take(500).collect();
    let arg = serde_json::to_string(&text).map_err(|e| e.to_string())?;
    view.eval(format!("window.__forgorFind && window.__forgorFind({arg}, {backwards}, {fresh})")).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn find_addresses_become_events() {
        let ev = |u: &str| find_event(&u.parse().unwrap());
        assert!(matches!(ev("forgor-hubspot://find"), Some(HubspotEvent::Find { to }) if to == "open"));
        assert!(matches!(ev("forgor-hubspot://found?count=12&index=3"), Some(HubspotEvent::Found { count: 12, index: 3 })));
        assert!(ev("forgor-hubspot://elsewhere").is_none());
    }

    #[test]
    fn only_hubspots_app_may_signal() {
        for (url, ok) in [
            ("https://app.hubspot.com/design-manager/1", true),
            ("https://app-eu1.hubspot.com/pages/1/editor/2/content", true),
            ("http://app.hubspot.com/", false),
            ("https://app.hubspot.com.evil.com/", false),
            ("https://www.hubspot.com/", false),
            ("https://www.lucanet.com/", false),
        ] {
            assert_eq!(is_hubspot_app(&url.parse().unwrap()), ok, "{url}");
        }
    }
}
