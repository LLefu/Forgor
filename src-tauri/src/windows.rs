//! Forgor's extra windows (tabs on a second monitor, app/windows.tsx).
//!
//! They are not pages of their own: the main page opens them with
//! `window.open("")` and draws into them itself (React portals), like
//! Obsidian's pop-out windows, so there is still one app state, one plugin
//! runtime and one database connection. WebKit / WebView2 ask the main
//! webview's `on_new_window` (built here, `main_window`) for the window, which
//! hands back one made with the opener's settings (`window_features`): that
//! keeps the main page's handle on it. A `window.open` the page didn't
//! announce first (`app_window_prepare`) is a link: it opens in the browser.
//!
//! Their webviews get no capabilities (labels `w-<id>` match none) and never
//! load anything: every navigation is refused (links open in the browser).
//! Child webviews (T3 Code, Slack, Gmail, HubSpot) move into the window their
//! tab is in (`place`) and back to the main window before one closes.

use std::collections::VecDeque;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition, Url, Webview, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use crate::access::only_main;

/// Label prefix of these windows; the rest is the page's window id.
const PREFIX: &str = "w-";
/// The size of a new window, when it has none saved.
const DEFAULT_SIZE: (f64, f64) = (960.0, 720.0);

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

struct Pending {
    id: String,
    bounds: Option<Bounds>,
    at_cursor: bool,
}

/// Windows the page announced and is about to open, oldest first.
static PENDING: Mutex<VecDeque<Pending>> = Mutex::new(VecDeque::new());

/// Window ids are the page's own (`newId`: letters and digits).
fn label_of(id: &str) -> Result<String, String> {
    if id.is_empty() || id.len() > 40 || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("Not a window id.".into());
    }
    Ok(format!("{PREFIX}{id}"))
}

fn id_of(label: &str) -> Option<&str> {
    label.strip_prefix(PREFIX)
}

/// The main window, made here instead of from the config (`create: false`
/// there) so its webview can answer `window.open`.
pub fn main_window(app: &tauri::App) -> tauri::Result<()> {
    let config = app.config().app.windows.iter().find(|w| w.label == "main").cloned().expect("tauri.conf.json has a main window");
    let handle = app.handle().clone();
    overlay_title_bar(WebviewWindowBuilder::from_config(app.handle(), &config)?)
        // Web Inspector: only the HubSpot tab has it in release builds (Cargo feature `devtools`).
        .devtools(cfg!(debug_assertions))
        .on_new_window(move |url, features| {
            let pending = PENDING.lock().unwrap_or_else(|e| e.into_inner()).pop_front();
            match pending {
                Some(p) if url.scheme() == "about" => match create(&handle, p, features) {
                    Ok(window) => tauri::webview::NewWindowResponse::Create { window },
                    Err(e) => {
                        eprintln!("Couldn't open a window: {e}");
                        tauri::webview::NewWindowResponse::Deny
                    }
                },
                _ => {
                    open_outside(&handle, &url);
                    tauri::webview::NewWindowResponse::Deny
                }
            }
        })
        .build()?;
    #[cfg(target_os = "macos")]
    shared_scripts::save(app.handle());
    if let Some(main) = app.get_window("main") {
        place_traffic_lights(&main);
    }
    Ok(())
}

/// macOS's window buttons: the first one's left edge, and the height of the
/// row they're centred in (the sidebar header and the first tab bar, which
/// sits in its card 8px down: app/titleBar.ts). Tauri's own
/// `traffic_light_position` no longer moves them on current macOS.
#[cfg(target_os = "macos")]
const TRAFFIC_LIGHTS_X: f64 = 14.0;
#[cfg(target_os = "macos")]
const TRAFFIC_LIGHTS_ROW: f64 = 52.0;

/// macOS: no title bar row. The page reaches the window's top, the window
/// buttons float over its top-left corner and the page's own bars move the
/// window (`app_window_drag`). Windows keeps its native title bar.
fn overlay_title_bar<'a, R: tauri::Runtime, M: Manager<R>>(builder: WebviewWindowBuilder<'a, R, M>) -> WebviewWindowBuilder<'a, R, M> {
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    builder
}

/// Puts macOS's window buttons where the page leaves room for them. AppKit
/// lays them out again now and then (resizing, focus, full screen), so this
/// runs after those too (`on_event`).
#[cfg(target_os = "macos")]
pub(crate) fn place_traffic_lights(window: &tauri::Window) {
    use objc2::runtime::AnyObject;
    use objc2_foundation::{NSPoint, NSRect};
    let Ok(ns) = window.ns_window() else { return };
    // SAFETY: the window's NSWindow, on the main thread (window events and setup run there); AppKit getters/setters.
    unsafe {
        let ns = &*(ns as *const AnyObject);
        // NSWindowStyleMaskFullScreen: the buttons live in the menu bar's drop-down then.
        let mask: usize = objc2::msg_send![ns, styleMask];
        if mask & (1 << 14) != 0 {
            return;
        }
        let buttons: Vec<*mut AnyObject> = (0usize..3).map(|i| objc2::msg_send![ns, standardWindowButton: i]).collect();
        if buttons.iter().any(|b| b.is_null()) {
            return;
        }
        let bar: *mut AnyObject = objc2::msg_send![&*buttons[0], superview];
        if bar.is_null() {
            return;
        }
        let container: *mut AnyObject = objc2::msg_send![&*bar, superview];
        if container.is_null() {
            return;
        }
        // The title bar's container: as tall as the row, at the window's top.
        let window_frame: NSRect = objc2::msg_send![ns, frame];
        let mut frame: NSRect = objc2::msg_send![&*container, frame];
        frame.size.height = TRAFFIC_LIGHTS_ROW;
        frame.origin.y = window_frame.size.height - TRAFFIC_LIGHTS_ROW;
        let () = objc2::msg_send![&*container, setFrame: frame];
        let mut bar_frame: NSRect = objc2::msg_send![&*bar, frame];
        bar_frame.origin.y = 0.0;
        bar_frame.size.height = TRAFFIC_LIGHTS_ROW;
        let () = objc2::msg_send![&*bar, setFrame: bar_frame];
        let first: NSRect = objc2::msg_send![&*buttons[0], frame];
        let second: NSRect = objc2::msg_send![&*buttons[1], frame];
        let step = second.origin.x - first.origin.x;
        // The buttons' x is in their bar's coordinates, and the bar doesn't
        // start at the window's left edge on every macOS version (the buttons
        // then landed on the sidebar's back/forward arrows): measure it.
        let bounds: NSRect = objc2::msg_send![&*bar, bounds];
        let nil: *mut AnyObject = std::ptr::null_mut();
        let in_window: NSRect = objc2::msg_send![&*bar, convertRect: bounds, toView: nil];
        let left = TRAFFIC_LIGHTS_X - in_window.origin.x;
        for (i, button) in buttons.iter().enumerate() {
            let size: NSRect = objc2::msg_send![&**button, frame];
            // Centred, so the same whether the bar counts y up or down.
            let origin = NSPoint::new(left + i as f64 * step, ((TRAFFIC_LIGHTS_ROW - size.size.height) / 2.0).round());
            let () = objc2::msg_send![&**button, setFrameOrigin: origin];
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn place_traffic_lights(_window: &tauri::Window) {}

use crate::outside::open_outside;

fn create(app: &AppHandle, p: Pending, features: tauri::webview::NewWindowFeatures) -> Result<tauri::WebviewWindow, String> {
    let label = label_of(&p.id)?;
    if let Some(old) = app.get_window(&label) {
        let _ = old.destroy();
    }
    let nav_app = app.clone();
    let link_app = app.clone();
    let (width, height) = p.bounds.map(|b| (b.width, b.height)).unwrap_or(DEFAULT_SIZE);
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External("about:blank".parse().map_err(|e: url::ParseError| e.to_string())?)).window_features(features);
    let window = overlay_title_bar(builder)
        .title("Forgor")
        // Web Inspector: only the HubSpot tab has it in release builds (Cargo feature `devtools`).
        .devtools(cfg!(debug_assertions))
        .inner_size(width, height)
        .min_inner_size(480.0, 320.0)
        .disable_drag_drop_handler()
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        // The page draws into the blank document; nothing ever loads here.
        .on_navigation(move |url| {
            if url.scheme() == "about" {
                return true;
            }
            open_outside(&nav_app, url);
            false
        })
        .on_new_window(move |url, _| {
            open_outside(&link_app, &url);
            tauri::webview::NewWindowResponse::Deny
        })
        .build()
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    shared_scripts::restore(app);
    place_traffic_lights(&window.as_ref().window());
    if let Some(b) = p.bounds {
        let _ = window.set_position(LogicalPosition::new(b.x, b.y));
    } else if p.at_cursor {
        // A tab dragged out: the window's title bar under the pointer.
        if let Ok(cursor) = app.cursor_position() {
            let scale = window.scale_factor().unwrap_or(1.0);
            let _ = window.set_position(PhysicalPosition::new(cursor.x - 120.0 * scale, cursor.y - 16.0 * scale));
        }
    } else {
        let _ = window.center();
    }
    Ok(window)
}

/// The main webview's user scripts (Tauri's own and its plugins'), as they
/// were when it was made. A new window's webview must be made with the
/// opener's configuration, whose script list it shares with the main webview,
/// and each one made added another copy of Tauri's scripts to it, all run on
/// the main page's next load (the notification plugin's then threw "Readonly
/// property"). The list is put back after every window.
#[cfg(target_os = "macos")]
mod shared_scripts {
    use objc2::rc::Retained;
    use objc2_web_kit::{WKUserContentController, WKUserScript, WKWebView};
    use std::cell::RefCell;
    use tauri::{AppHandle, Manager};

    struct Saved {
        controller: Retained<WKUserContentController>,
        /// A copy: `userScripts()` hands out the controller's own array, which grows with it.
        scripts: Vec<Retained<WKUserScript>>,
    }

    thread_local! {
        /// Main thread only (WebKit's objects).
        static SAVED: RefCell<Option<Saved>> = const { RefCell::new(None) };
    }

    /// Takes note of the main webview's scripts (after it's made).
    pub fn save(app: &AppHandle) {
        let Some(main) = app.get_webview_window("main") else { return };
        let _ = crate::windows::with_webview(main.as_ref(), |webview| {
            // SAFETY: wry's WKWebView, on the main thread (with_webview runs there); plain getters.
            unsafe {
                let view: &WKWebView = &*webview.inner().cast();
                let controller = view.configuration().userContentController();
                let scripts = controller.userScripts().to_vec();
                SAVED.with(|s| *s.borrow_mut() = Some(Saved { controller, scripts }));
            }
        });
    }

    /// Puts the list back, now and a little later (the copies may come after `build()` returns).
    pub fn restore(app: &AppHandle) {
        let app = app.clone();
        let _ = app.run_on_main_thread(put_back);
        std::thread::spawn(move || {
            for wait in [300, 2000] {
                std::thread::sleep(std::time::Duration::from_millis(wait));
                let _ = app.run_on_main_thread(put_back);
            }
        });
    }

    fn put_back() {
        SAVED.with(|s| {
            let Some(saved) = &*s.borrow() else { return };
            // SAFETY: main thread; the scripts are retained since `save`.
            unsafe {
                let now = saved.controller.userScripts();
                let same = now.count() == saved.scripts.len()
                    && now.iter().zip(saved.scripts.iter()).all(|(a, b)| Retained::as_ptr(&a) == Retained::as_ptr(&b));
                if same {
                    return;
                }
                saved.controller.removeAllUserScripts();
                for script in &saved.scripts {
                    saved.controller.addUserScript(&script);
                }
            }
        });
    }
}

/// Announces a window the page opens next (`window.open("")`), with where it goes.
#[tauri::command]
pub fn app_window_prepare(webview: Webview, id: String, bounds: Option<Bounds>, at_cursor: bool) -> Result<(), String> {
    only_main(&webview)?;
    label_of(&id)?;
    let mut pending = PENDING.lock().unwrap_or_else(|e| e.into_inner());
    // One that never came (the open failed) mustn't take the next one's place.
    pending.clear();
    pending.push_back(Pending { id, bounds: bounds.filter(|b| b.width >= 200.0 && b.height >= 150.0), at_cursor });
    Ok(())
}

/// Closes a window (its tabs went back to the main window). Child webviews in
/// it go back to the main window first: closing would destroy them.
#[tauri::command]
pub fn app_window_close(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    only_main(&webview)?;
    close(&app, &label_of(&id)?);
    Ok(())
}

/// `Webview::with_webview`, without its leak: on macOS Tauri hands the
/// WKWebView, its user content controller and its NSWindow to `f` with a
/// retain it never gives back (`Retained::into_raw`, tauri-runtime-wry 2.11),
/// so every call kept one more on each. The watchers call it every 200 ms, and
/// a window that ever held a child webview could never be freed: closed
/// windows stayed behind hidden (Dec 2026). This gives the three back after
/// `f`. Always use this, never `.with_webview` (config.test.ts), and never
/// keep the pointers past `f` without retaining them.
pub(crate) fn with_webview<R: tauri::Runtime, F: FnOnce(tauri::webview::PlatformWebview) + Send + 'static>(view: &Webview<R>, f: F) -> tauri::Result<()> {
    view.with_webview(move |w| {
        #[cfg(target_os = "macos")]
        let lent = [w.inner(), w.controller(), w.ns_window()];
        f(w);
        #[cfg(target_os = "macos")]
        for p in lent {
            // SAFETY: each came with a +1 from Tauri's `Retained::into_raw`; main thread (with_webview runs there).
            drop(unsafe { objc2::rc::Retained::from_raw(p as *mut objc2::runtime::AnyObject) });
        }
    })
}

/// Closes a child webview for good. wry's `Drop` retains every closed WKWebView
/// (wry 0.55 `InnerWebView::drop`), so without this its page, and the WebKit
/// process running it, stayed alive forever: each close + re-create (plugins'
/// stop/start, StrictMode, page reloads) left a WebContent process behind.
/// Always close webviews through this (or `close_webview_window`), never `.close()`.
pub fn close_webview(view: &Webview) -> tauri::Result<()> {
    // Its last picture (a menu covered it once) would otherwise stay in memory (browser tabs forgot theirs already).
    crate::snapshot::forget(view.label());
    #[cfg(target_os = "macos")]
    let _ = with_webview(&view, |w| end_page(w.inner()));
    view.close()
}

/// The same for a window with its own webview (pop-outs, pop-ups).
pub fn close_webview_window(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    let _ = with_webview(window.as_ref(), |w| end_page(w.inner()));
    window.close()
}

/// Closes the WKWebView's page (WebKit's private `_close`, what its dealloc does),
/// which ends its WebContent process once no other page uses it.
#[cfg(target_os = "macos")]
fn end_page(web: *mut std::ffi::c_void) {
    use objc2::runtime::AnyObject;
    use objc2::{msg_send, sel};
    if web.is_null() {
        return;
    }
    // SAFETY: wry's WKWebView, on the main thread (with_webview runs there); the
    // private selector is checked first (an unknown one would throw).
    unsafe {
        let web: &AnyObject = &*web.cast();
        let can: bool = msg_send![web, respondsToSelector: sel!(_close)];
        if can {
            let _: () = msg_send![web, _close];
        }
    }
}

fn close(app: &AppHandle, label: &str) {
    let Some(window) = app.get_window(label) else { return };
    #[cfg(target_os = "macos")]
    if let Some(own) = app.get_webview(label) {
        let _ = with_webview(&own, |w| end_page(w.inner()));
    }
    if let Some(main) = app.get_window("main") {
        for view in window.webviews() {
            if view.label() != label {
                let _ = view.reparent(&main);
                let _ = crate::code_view::park(&view);
            }
        }
    }
    let _ = window.destroy();
}

/// Every extra window closed (the main page loaded again: nobody draws into them any more).
pub fn close_all(app: &AppHandle) {
    let labels: Vec<String> = app.windows().keys().filter(|l| id_of(l).is_some()).cloned().collect();
    for label in labels {
        close(app, &label);
    }
}

/// Brings a window to the front: a view shown in a window other than the one in
/// use (a notification, the search popup, a link to a tab that lives there).
/// Only while Forgor is the app in front: a page navigating by itself must not
/// pull Forgor over another app.
#[tauri::command]
pub fn app_window_focus(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    only_main(&webview)?;
    if !app.windows().values().any(|w| w.is_focused().unwrap_or(false)) {
        return Ok(());
    }
    if id == "main" {
        crate::show_main(&app);
        return Ok(());
    }
    // `get_window`: `get_webview_window` finds nothing once a child webview (a browser tab…) is in it.
    if let Some(window) = app.get_window(&label_of(&id)?) {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    Ok(())
}

/// Moves a window with the mouse (pressed on the page's top bar: macOS has no
/// title bar of its own there). Runs while the button is held.
#[tauri::command]
pub fn app_window_drag(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    only_main(&webview)?;
    host(&app, Some(&id))?.start_dragging().map_err(|e| e.to_string())
}

/// A double click on the page's top bar: what a title bar does (zoom).
#[tauri::command]
pub fn app_window_toggle_zoom(app: AppHandle, webview: Webview, id: String) -> Result<(), String> {
    only_main(&webview)?;
    let window = host(&app, Some(&id))?;
    if window.is_maximized().unwrap_or(false) { window.unmaximize() } else { window.maximize() }.map_err(|e| e.to_string())
}

/// Whether the pointer is outside every visible Forgor window: a tab let go
/// there (HTML5 drag, no drop target) becomes a window of its own.
#[tauri::command]
pub fn app_window_pointer_outside(app: AppHandle, webview: Webview) -> Result<bool, String> {
    only_main(&webview)?;
    pointer_outside(&app)
}

/// A window's place on screen, for `pointer_outside`.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Frame {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Whether `point` is in one of `frames` (all in the same screen space; edges count as inside).
fn inside_any(point: (f64, f64), frames: &[Frame]) -> bool {
    let (px, py) = point;
    frames.iter().any(|f| px >= f.x && py >= f.y && px <= f.x + f.width && py <= f.y + f.height)
}

/// macOS: the pointer and every shown window straight from AppKit, all in global points with
/// the primary screen's bottom-left as origin (`NSEvent.mouseLocation`, `NSWindow.frame`): no
/// conversions in between. tao turns the cursor into pixels with the *primary* screen's scale and
/// a window's frame with *its own* screen's, and flips y against the main display; any mismatch
/// there (a Retina laptop next to a 1× monitor, a bigger monitor set up as another screen) made a
/// tab let go inside a window count as outside every window, and it got a window of its own.
#[cfg(target_os = "macos")]
fn pointer_outside(app: &AppHandle) -> Result<bool, String> {
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2_foundation::{NSPoint, NSRect};
    let (tx, rx) = std::sync::mpsc::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let mut frames = Vec::new();
        for w in handle.windows().values() {
            let Ok(ns) = w.ns_window() else { continue };
            // SAFETY: the window's NSWindow, read on the main thread.
            unsafe {
                let ns = &*(ns as *const AnyObject);
                let visible: Bool = objc2::msg_send![ns, isVisible];
                let minimized: Bool = objc2::msg_send![ns, isMiniaturized];
                if !visible.as_bool() || minimized.as_bool() {
                    continue;
                }
                let f: NSRect = objc2::msg_send![ns, frame];
                frames.push(Frame { x: f.origin.x, y: f.origin.y, width: f.size.width, height: f.size.height });
            }
        }
        let Some(event) = AnyClass::get(c"NSEvent") else { return };
        // SAFETY: a class method returning a plain struct.
        let p: NSPoint = unsafe { objc2::msg_send![event, mouseLocation] };
        let _ = tx.send(((p.x, p.y), frames));
    })
    .map_err(|e| e.to_string())?;
    let (point, frames) = rx.recv_timeout(std::time::Duration::from_secs(2)).map_err(|_| "Couldn't read where the pointer is.".to_string())?;
    Ok(!inside_any(point, &frames))
}

/// Elsewhere tao's cursor and window frames are both in the same physical pixels.
#[cfg(not(target_os = "macos"))]
fn pointer_outside(app: &AppHandle) -> Result<bool, String> {
    let cursor = app.cursor_position().map_err(|e| e.to_string())?;
    let frames: Vec<Frame> = app
        .windows()
        .values()
        .filter(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
        .filter_map(|w| {
            let (pos, size) = (w.outer_position().ok()?, w.outer_size().ok()?);
            Some(Frame { x: pos.x as f64, y: pos.y as f64, width: size.width as f64, height: size.height as f64 })
        })
        .collect();
    Ok(!inside_any((cursor.x, cursor.y), &frames))
}

/// The tab drag being watched (a newer one stops the older watch).
static DRAG_WATCH: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Watches a tab drag for the mouse button's release (macOS). Let go where
/// nothing takes it, macOS first slides the drag picture back to the tab
/// (~0.7 s) and only then tells the page the drag ended: the release is
/// sent as `app-window://drag-released` (`true` = outside every window) right
/// away instead. Returns whether it watches; elsewhere the page waits for
/// `dragend` as before.
#[tauri::command]
pub fn app_window_watch_drag(app: AppHandle, webview: Webview) -> Result<bool, String> {
    only_main(&webview)?;
    #[cfg(target_os = "macos")]
    {
        use std::sync::atomic::Ordering;
        #[link(name = "CoreGraphics", kind = "framework")]
        extern "C" {
            fn CGEventSourceButtonState(state: i32, button: u32) -> bool;
        }
        // kCGEventSourceStateCombinedSessionState, kCGMouseButtonLeft
        let pressed = || unsafe { CGEventSourceButtonState(0, 0) };
        let me = DRAG_WATCH.fetch_add(1, Ordering::SeqCst) + 1;
        std::thread::spawn(move || {
            let until = std::time::Instant::now() + std::time::Duration::from_secs(120);
            while pressed() {
                if DRAG_WATCH.load(Ordering::SeqCst) != me || std::time::Instant::now() > until {
                    return;
                }
                std::thread::sleep(std::time::Duration::from_millis(8));
            }
            if DRAG_WATCH.load(Ordering::SeqCst) != me {
                return;
            }
            let outside = pointer_outside(&app).unwrap_or(false);
            let _ = app.emit_to("main", "app-window://drag-released", outside);
        });
        Ok(true)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Ok(false)
    }
}

/// The page zoom (settings.zoom) in a window.
#[tauri::command]
pub fn app_window_zoom(app: AppHandle, webview: Webview, id: String, zoom: f64) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(&label_of(&id)?) {
        view.set_zoom(zoom.clamp(0.3, 3.0)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[derive(Clone, Serialize)]
struct BoundsEvent {
    id: String,
    #[serde(flatten)]
    bounds: Bounds,
}

/// The window events the page needs: a close asked for (the page moves the
/// tabs back, then closes it) and where it is now (saved for the next start).
pub fn on_event(window: &tauri::Window, event: &WindowEvent) {
    if matches!(event, WindowEvent::Resized(_) | WindowEvent::Focused(_) | WindowEvent::ScaleFactorChanged { .. } | WindowEvent::ThemeChanged(_)) {
        place_traffic_lights(window);
    }
    let Some(id) = id_of(window.label()) else { return };
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let _ = window.emit_to("main", "app-window://close", id);
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            // macOS: the outer size. The window has no title bar row (`overlay_title_bar`), so it's the same as the
            // inner size there, and Tauri's inner size is stale once a child webview was made in the window (it
            // then reads tao's own view, which wry took out of the window: its size when the window was made).
            let size = if cfg!(target_os = "macos") { window.outer_size() } else { window.inner_size() };
            let (Ok(pos), Ok(size), Ok(scale)) = (window.outer_position(), size, window.scale_factor()) else { return };
            if window.is_minimized().unwrap_or(false) {
                return;
            }
            let bounds = Bounds { x: pos.x as f64 / scale, y: pos.y as f64 / scale, width: size.width as f64 / scale, height: size.height as f64 / scale };
            let _ = window.emit_to("main", "app-window://bounds", BoundsEvent { id: id.into(), bounds });
        }
        _ => {}
    }
}

/// The window a child webview's page is drawn in: the main one, or `w-<id>`.
pub(crate) fn host(app: &AppHandle, window: Option<&str>) -> Result<tauri::Window, String> {
    let label = match window {
        None | Some("main") => "main".to_string(),
        Some(id) => label_of(id)?,
    };
    app.get_window(&label).ok_or_else(|| "That window is closed.".into())
}

/// On macOS wry places a child webview by flipping y against the height of
/// its superview (the window's content view), which can reach further down
/// than the page measures from. `viewport` is the page's own height (window
/// points): the difference is how far down the webview must go (0 in full
/// screen and on other systems).
///
/// The content view's height is read from the view itself, never from
/// `Window::inner_size`: once a child webview has been made in a window
/// (`add_child`: a browser tab first shown in a window of its own), Tauri's
/// inner size is tao's own view, which wry took out of the window when it put
/// the page in: its size when the window was made. A window made smaller than
/// that then pushed every child webview down by the difference, its bottom
/// cut off by the window's edge.
fn top_offset(view: &Webview, viewport: f64) -> f64 {
    if viewport <= 0.0 {
        return 0.0;
    }
    superview_height(view).map(|h| offset_below(h, viewport)).unwrap_or(0.0)
}

/// How far down a child webview goes in a superview `parent` points tall, for a page `viewport` points tall.
fn offset_below(parent: f64, viewport: f64) -> f64 {
    if viewport <= 0.0 || !parent.is_finite() {
        return 0.0;
    }
    (parent - viewport).max(0.0)
}

#[cfg(target_os = "macos")]
fn superview_height(view: &Webview) -> Option<f64> {
    let (tx, rx) = std::sync::mpsc::channel();
    with_webview(&view, move |wv| {
        use objc2::runtime::AnyObject;
        use objc2_foundation::NSRect;
        // SAFETY: on macOS `inner()` is the WKWebView (an NSView), and this runs on the main thread.
        let height = unsafe {
            let web = &*(wv.inner() as *const AnyObject);
            let parent: *mut AnyObject = objc2::msg_send![web, superview];
            if parent.is_null() {
                None
            } else {
                let frame: NSRect = objc2::msg_send![&*parent, frame];
                Some(frame.size.height)
            }
        };
        let _ = tx.send(height);
    })
    .ok()?;
    rx.recv_timeout(std::time::Duration::from_secs(1)).ok().flatten()
}

#[cfg(not(target_os = "macos"))]
fn superview_height(_view: &Webview) -> Option<f64> {
    None
}

/// `top_offset` for a child webview about to be made in `window` (it goes into the window's content view).
pub(crate) fn window_top_offset(window: &tauri::Window, viewport: f64) -> f64 {
    if viewport <= 0.0 {
        return 0.0;
    }
    content_height(window).map(|h| offset_below(h, viewport)).unwrap_or(0.0)
}

#[cfg(target_os = "macos")]
fn content_height(window: &tauri::Window) -> Option<f64> {
    let (tx, rx) = std::sync::mpsc::channel();
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            use objc2::runtime::AnyObject;
            use objc2_foundation::NSRect;
            let Ok(ns) = target.ns_window() else { return };
            // SAFETY: the window's NSWindow, read on the main thread.
            let height = unsafe {
                let ns = &*(ns as *const AnyObject);
                let content: *mut AnyObject = objc2::msg_send![ns, contentView];
                if content.is_null() {
                    None
                } else {
                    let frame: NSRect = objc2::msg_send![&*content, frame];
                    Some(frame.size.height)
                }
            };
            let _ = tx.send(height);
        })
        .ok()?;
    rx.recv_timeout(std::time::Duration::from_secs(1)).ok().flatten()
}

#[cfg(not(target_os = "macos"))]
fn content_height(_window: &tauri::Window) -> Option<f64> {
    None
}

/// Shows a child webview over its page's area in `window` (moving it into
/// that window when its tab moved there).
pub(crate) fn place(view: &Webview, window: &tauri::Window, x: f64, y: f64, width: f64, height: f64, viewport: f64) -> Result<(), String> {
    place_in(view, window, x, y, width, height, viewport, None)
}

/// `place`, for a page narrower than its tab's `area` (`(x, width)`, a device width): a docked
/// Web Inspector then goes next to the page (inspector.rs).
#[allow(clippy::too_many_arguments)]
pub(crate) fn place_in(view: &Webview, window: &tauri::Window, x: f64, y: f64, width: f64, height: f64, viewport: f64, area: Option<(f64, f64)>) -> Result<(), String> {
    remember(view, Some(Spot { window: window.label().to_string(), x, y, width, height, viewport, area }));
    // Not while WebKit has it in its fullscreen window, also when that looks over: going in, the
    // webview sits there a moment before WebKit says it's entering, and moving it then broke
    // fullscreen (the page dropped back out). A webview really left behind is put back after a
    // while (`watch_fullscreen`), where it was last asked to be.
    if fullscreen(view) != Fullscreen::No {
        return Ok(());
    }
    if view.window().label() != window.label() {
        view.reparent(window).map_err(|e| e.to_string())?;
    }
    view.set_position(LogicalPosition::new(x, y + top_offset(view, viewport))).map_err(|e| e.to_string())?;
    view.set_size(LogicalSize::new(width.max(1.0), height.max(1.0))).map_err(|e| e.to_string())?;
    round_bottom_corners(view);
    view.show().map_err(|e| e.to_string())?;
    crate::inspector::fit(view, area);
    Ok(())
}

/// Where a child webview stands with element fullscreen (a video player's fullscreen button).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Fullscreen {
    No,
    /// Entering, showing or leaving: WebKit has moved the WKWebView into a window of its own
    /// (`WebCoreFullScreenWindow`), and Forgor placing or parking it meanwhile left it in that window,
    /// invisible, with the tab's frame, still playing. Placement leaves it alone.
    Busy,
    /// Fullscreen is over but the webview is still in WebKit's (hidden) fullscreen window: leaving
    /// through the page's own exit button, WebKit didn't put a child webview back (the tab went grey,
    /// the video kept playing out of sight). Its owner moves it back with `rescue` once it stays so.
    Stranded,
}

/// WebKit lays macOS's Live Text over a video in fullscreen (VisionKit's `VKCImageAnalysisOverlayView`),
/// and in a child webview that layer took every quick click: YouTube's controls, its exit button (only
/// a long press got through). Hidden, it gets no clicks. Switching the feature off in the webview's
/// preferences instead (`TextRecognitionInVideosEnabled`) made WebKit kill the page's process when it
/// entered fullscreen ("invalid message"): the page reloaded.
#[cfg(target_os = "macos")]
unsafe fn hide_live_text(view: &objc2::runtime::AnyObject, depth: u32) {
    use objc2::msg_send;
    use objc2::runtime::{AnyObject, Bool};
    if depth > 6 {
        return;
    }
    let subs: *mut AnyObject = msg_send![view, subviews];
    if subs.is_null() {
        return;
    }
    let n: usize = msg_send![&*subs, count];
    for i in 0..n {
        let sub: *mut AnyObject = msg_send![&*subs, objectAtIndex: i];
        let name = (*sub).class().name().to_string_lossy();
        if name.contains("ImageAnalysisOverlay") {
            let () = msg_send![&*sub, setHidden: Bool::YES];
        } else {
            hide_live_text(&*sub, depth + 1);
        }
    }
}

/// Where the page last asked a child webview to be (None = parked), by label: a webview put back
/// from WebKit's fullscreen window goes there.
#[derive(Clone)]
struct Spot {
    window: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    viewport: f64,
    area: Option<(f64, f64)>,
}

static SPOTS: Mutex<std::collections::BTreeMap<String, Option<Spot>>> = Mutex::new(std::collections::BTreeMap::new());

fn spots() -> std::sync::MutexGuard<'static, std::collections::BTreeMap<String, Option<Spot>>> {
    SPOTS.lock().unwrap_or_else(|e| e.into_inner())
}

/// Notes where a child webview should be (placed, or None: parked) and starts watching for fullscreen.
fn remember(view: &Webview, spot: Option<Spot>) {
    spots().insert(view.label().to_string(), spot);
    // Only WebKit (macOS) moves a webview into a fullscreen window of its own.
    if cfg!(target_os = "macos") {
        watch_fullscreen(view.app_handle());
    }
}

/// A child webview was parked (code_view.rs `park`): put back from fullscreen, it's parked again.
pub(crate) fn parked(view: &Webview) {
    remember(view, None);
}

/// Checks (every `WATCH_EVERY`) a webview must be left in WebKit's fullscreen window before it's put back.
const STRANDED_CHECKS: u32 = 5;
const WATCH_EVERY: std::time::Duration = std::time::Duration::from_millis(200);
/// A shown webview whose window isn't on screen (minimized, covered, another Space) is looked at this
/// many times less often.
const UNSEEN_EVERY: u32 = 10;

/// One thread for every child webview (T3, Slack, Gmail, Calendar, Meet, HubSpot, browser tabs,
/// Proton/Keeper panels): back from a page's fullscreen, WebKit can leave the webview in its hidden
/// fullscreen window (`Fullscreen::Stranded`), where it stayed until Forgor restarted. It's put back
/// once it stays so (`STRANDED_CHECKS` in a row: going into fullscreen looks the same for a moment, and
/// moving it then broke fullscreen). Looking also hides Live Text over fullscreen video (`hide_live_text`).
/// Up to Dec 2026 only browser tabs had this (browser_view.rs `watch`). Shown webviews are looked at,
/// and any that was in fullscreen at the last look (it may have been parked meanwhile).
fn watch_fullscreen(app: &AppHandle) {
    static STARTED: std::sync::Once = std::sync::Once::new();
    let app = app.clone();
    STARTED.call_once(move || {
        std::thread::spawn(move || {
            let mut tick = 0u32;
            // Per label: stranded looks in a row, whether the last look found it in fullscreen, and whether its window was on screen.
            let mut seen: std::collections::HashMap<String, (u32, bool, bool)> = std::collections::HashMap::new();
            loop {
                std::thread::sleep(WATCH_EVERY);
                tick = tick.wrapping_add(1);
                let all: Vec<(String, bool)> = spots().iter().map(|(l, s)| (l.clone(), s.is_some())).collect();
                for (label, shown) in all {
                    let Some(view) = app.get_webview(&label) else {
                        spots().remove(&label);
                        seen.remove(&label);
                        continue;
                    };
                    let (stranded, was_full, on_screen) = seen.get(&label).copied().unwrap_or((0, false, true));
                    if !shown && !was_full {
                        continue;
                    }
                    if !was_full && !on_screen && tick % UNSEEN_EVERY != 0 {
                        continue;
                    }
                    let Some((state, visible)) = look(&view) else { continue };
                    let stranded = if state == Fullscreen::Stranded { stranded + 1 } else { 0 };
                    if stranded >= STRANDED_CHECKS {
                        #[cfg(debug_assertions)]
                        eprintln!("{label}: put back from WebKit's fullscreen window");
                        rescue(&app, &view);
                        seen.insert(label, (0, false, true));
                    } else {
                        seen.insert(label, (stranded, state != Fullscreen::No, visible));
                    }
                }
            }
        });
    });
}

/// Moves a webview WebKit left in its fullscreen window back into its Forgor window, where the page
/// last asked for it (or parked).
fn rescue(app: &AppHandle, view: &Webview) {
    let spot = spots().get(view.label()).cloned().flatten();
    let window = spot.as_ref().and_then(|s| app.get_window(&s.window)).unwrap_or_else(|| view.window());
    let _ = view.reparent(&window);
    match spot {
        Some(s) => {
            let _ = place_in(view, &window, s.x, s.y, s.width, s.height, s.viewport, s.area);
        }
        None => {
            let _ = crate::code_view::park(view);
        }
    }
}

pub(crate) fn fullscreen(view: &Webview) -> Fullscreen {
    look(view).map(|l| l.0).unwrap_or(Fullscreen::No)
}

/// Its fullscreen state, and whether the window it's in is on screen (not minimized, covered or in
/// another Space). None: couldn't ask.
#[cfg(target_os = "macos")]
fn look(view: &Webview) -> Option<(Fullscreen, bool)> {
    let (tx, rx) = std::sync::mpsc::channel();
    let asked = with_webview(&view, move |wv| {
        use objc2::runtime::{AnyObject, Bool};
        use objc2::{msg_send, sel};
        // SAFETY: WKWebView's fullscreenState (macOS 13+, checked), its window's class name and occlusion state, main thread.
        let found = unsafe {
            let web = &*(wv.inner() as *const AnyObject);
            let has_state: Bool = msg_send![web, respondsToSelector: sel!(fullscreenState)];
            let state: isize = if has_state.as_bool() { msg_send![web, fullscreenState] } else { 0 };
            let window: *mut AnyObject = msg_send![web, window];
            let in_its_window = !window.is_null() && (*window).class().name().to_string_lossy().contains("FullScreen");
            let visible = in_its_window && {
                let v: Bool = msg_send![&*window, isVisible];
                v.as_bool()
            };
            // NSWindowOcclusionStateVisible: some of the window is on screen.
            let on_screen = !window.is_null() && {
                let occlusion: usize = msg_send![&*window, occlusionState];
                occlusion & 2 != 0
            };
            // fullscreenState stayed 0 while YouTube was in fullscreen, so the fullscreen window
            // being on screen counts too.
            let state = if state != 0 || visible {
                hide_live_text(web, 0);
                Fullscreen::Busy
            } else if in_its_window {
                Fullscreen::Stranded
            } else {
                Fullscreen::No
            };
            (state, on_screen)
        };
        let _ = tx.send(found);
    });
    if asked.is_err() {
        return None;
    }
    rx.recv_timeout(std::time::Duration::from_secs(1)).ok()
}

#[cfg(not(target_os = "macos"))]
fn look(_view: &Webview) -> Option<(Fullscreen, bool)> {
    Some((Fullscreen::No, true))
}


/// The work area is a card with 10px corners (`panel-card` in index.css) and a
/// child webview fills its lower part, so its square corners would stick out
/// of the card's round ones. On macOS the webview's own layer is rounded at the
/// bottom to match; elsewhere they stay square (a few pixels at the corners).
const CARD_RADIUS: f64 = 10.0;

#[cfg(target_os = "macos")]
pub(crate) fn round_bottom_corners(view: &Webview) {
    let _ = with_webview(&view, |wv| {
        use objc2::runtime::{AnyObject, Bool};
        // SAFETY: on macOS `inner()` is the WKWebView (an NSView), and this runs on the main thread.
        unsafe {
            let web = &*(wv.inner() as *const AnyObject);
            let () = objc2::msg_send![web, setWantsLayer: Bool::YES];
            let layer: *mut AnyObject = objc2::msg_send![web, layer];
            if layer.is_null() {
                return;
            }
            let layer = &*layer;
            // CACornerMask: Min/MaxX + MinY are the bottom corners in a y-up layer, Min/MaxX + MaxY
            // when the layer ends up drawn flipped. That depends on every layer above it, not on
            // the superview alone: guessing from `superview.isFlipped` rounded the top corners
            // once the webview was moved into a window of its own (its bottom corners stuck out).
            let flipped: Bool = objc2::msg_send![layer, contentsAreFlipped];
            let bottom: usize = if flipped.as_bool() { 4 | 8 } else { 1 | 2 };
            let () = objc2::msg_send![layer, setCornerRadius: CARD_RADIUS];
            let () = objc2::msg_send![layer, setMaskedCorners: bottom];
            let () = objc2::msg_send![layer, setMasksToBounds: Bool::YES];
        }
    });
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn round_bottom_corners(_view: &Webview) {
    let _ = CARD_RADIUS;
}

/// After hiding a child webview: keys go back to the page of the window it is in.
pub(crate) fn focus_page(app: &AppHandle, view: &Webview) {
    let label = view.window().label().to_string();
    if let Some(page) = app.get_webview(&label) {
        let _ = page.set_focus();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_take_only_plain_ids() {
        assert_eq!(label_of("abc123").unwrap(), "w-abc123");
        assert!(label_of("").is_err());
        assert!(label_of("../main").is_err());
        assert!(label_of("a-b").is_err());
        assert_eq!(id_of("w-abc"), Some("abc"));
        assert_eq!(id_of("main"), None);
    }

    fn frame(x: f64, y: f64, width: f64, height: f64) -> Frame {
        Frame { x, y, width, height }
    }

    #[test]
    fn pointer_inside_a_window_on_any_screen() {
        // Points, origin at the primary screen's bottom-left (macOS): a laptop at 0,0 (1512×982), a bigger
        // monitor above it (2560×1440) and one to its left, partly below (negative x and y).
        let laptop = frame(100.0, 50.0, 1200.0, 800.0);
        let above = frame(200.0, 1100.0, 2200.0, 1300.0);
        let left = frame(-1800.0, -300.0, 1600.0, 1000.0);
        let frames = [laptop, above, left];
        assert!(inside_any((600.0, 400.0), &frames));
        assert!(inside_any((2300.0, 2390.0), &frames), "near the top of the big window above");
        assert!(inside_any((-1000.0, -200.0), &frames), "a screen with negative coordinates");
        assert!(inside_any((100.0, 850.0), &frames), "edges count as inside");
        assert!(!inside_any((1400.0, 400.0), &frames), "beside the laptop's window");
        assert!(!inside_any((600.0, 1000.0), &frames), "between the screens' windows");
        assert!(!inside_any((-100.0, 0.0), &frames));
        assert!(!inside_any((600.0, 400.0), &[]));
    }

    #[test]
    fn child_webviews_go_down_only_by_what_the_page_lacks() {
        assert_eq!(offset_below(900.0, 900.0), 0.0);
        assert_eq!(offset_below(900.0, 872.0), 28.0);
        // A page as tall as its superview or taller (zoom rounding): never up.
        assert_eq!(offset_below(700.0, 720.5), 0.0);
        assert_eq!(offset_below(700.0, 0.0), 0.0);
        assert_eq!(offset_below(f64::NAN, 700.0), 0.0);
    }
}

/// A webview's address, or None while it has none. wry's `url()` unwraps WebKit's
/// URL and panics the whole app when a webview hasn't loaded a page yet (T3's tab
/// after a failed pairing). Never call this on the main thread: it waits for it.
pub(crate) fn url_of(view: &Webview) -> Option<Url> {
    #[cfg(target_os = "macos")]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        with_webview(&view, move |wv| {
            use objc2::rc::Retained;
            use objc2::runtime::AnyObject;
            use objc2_foundation::NSString;
            // SAFETY: on macOS `inner()` is the WKWebView; this runs on the main thread.
            let text = unsafe {
                let web = &*(wv.inner() as *const AnyObject);
                let address: Option<Retained<AnyObject>> = objc2::msg_send![web, URL];
                address.and_then(|a| {
                    let s: Option<Retained<NSString>> = objc2::msg_send![&*a, absoluteString];
                    s.map(|s| s.to_string())
                })
            };
            let _ = tx.send(text);
        })
        .ok()?;
        rx.recv_timeout(std::time::Duration::from_secs(2)).ok().flatten().and_then(|s| s.parse().ok())
    }
    #[cfg(not(target_os = "macos"))]
    {
        view.url().ok()
    }
}
