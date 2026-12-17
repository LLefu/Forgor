//! Debug builds only (the hole spike's harness): a picture of one of Forgor's own windows, and mouse,
//! wheel and key events handed to that window as if they came from the system (`NSWindow sendEvent:`,
//! so AppKit's own hit testing decides which view gets them). Driven from `$TMPDIR/forgor-dev-main.js`
//! through `__TAURI_INTERNALS__.invoke`, since this machine's shell may not capture the screen or post events.

use tauri::{AppHandle, Webview};

/// Writes the window's pixels (as the screen shows them) to `$TMPDIR/forgor-shot-<name>.png`.
#[tauri::command]
pub async fn dev_window_shot(app: AppHandle, webview: Webview, window: Option<String>, name: String) -> Result<String, String> {
    if !cfg!(debug_assertions) {
        return Err("Debug builds only.".into());
    }
    crate::access::only_main(&webview)?;
    if !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') || name.is_empty() || name.len() > 40 {
        return Err("Bad name.".into());
    }
    let host = crate::windows::host(&app, window.as_deref())?;
    let path = std::env::temp_dir().join(format!("forgor-shot-{name}.png"));
    let out = path.clone();
    let (tx, rx) = std::sync::mpsc::channel();
    host.run_on_main_thread({
        let host = host.clone();
        move || {
            #[cfg(target_os = "macos")]
            let ok = host.ns_window().ok().map(|ns| unsafe { mac::shot(ns as *mut objc2::runtime::AnyObject, &out) }).unwrap_or(false);
            #[cfg(not(target_os = "macos"))]
            let ok = {
                let _ = (&host, &out);
                false
            };
            let _ = tx.send(ok);
        }
    })
    .map_err(|e| e.to_string())?;
    match rx.recv_timeout(std::time::Duration::from_secs(3)) {
        Ok(true) => Ok(path.display().to_string()),
        _ => Err("No picture.".into()),
    }
}

/// A mouse, wheel or key event at page point (x, y) (CSS px × zoom from the page's top left).
/// `kind`: down, up, move, drag, rdown, rup, wheel (dy = pixels), key (text, keyCode).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn dev_input(app: AppHandle, webview: Webview, window: Option<String>, kind: String, x: f64, y: f64, dy: Option<f64>, text: Option<String>, key_code: Option<u16>) -> Result<String, String> {
    if !cfg!(debug_assertions) {
        return Err("Debug builds only.".into());
    }
    crate::access::only_main(&webview)?;
    let host = crate::windows::host(&app, window.as_deref())?;
    let (tx, rx) = std::sync::mpsc::channel();
    host.run_on_main_thread({
        let host = host.clone();
        move || {
            #[cfg(target_os = "macos")]
            let out = host.ns_window().ok().and_then(|ns| unsafe { mac::send(ns as *mut objc2::runtime::AnyObject, &kind, x, y, dy.unwrap_or(0.0), text.as_deref().unwrap_or(""), key_code.unwrap_or(0)) });
            #[cfg(not(target_os = "macos"))]
            let out: Option<String> = {
                let _ = (&host, &kind, x, y, dy, &text, key_code);
                None
            };
            let _ = tx.send(out);
        }
    })
    .map_err(|e| e.to_string())?;
    match rx.recv_timeout(std::time::Duration::from_secs(3)) {
        Ok(Some(hit)) => Ok(hit),
        _ => Err("Not sent.".into()),
    }
}

/// Keeps every webview drawing while its window is covered (WebKit's private occlusion switch), so the
/// harness can run behind the person's other windows without bringing Forgor to the front.
#[tauri::command]
pub async fn dev_keep_drawing(app: AppHandle, webview: Webview) -> Result<usize, String> {
    if !cfg!(debug_assertions) {
        return Err("Debug builds only.".into());
    }
    crate::access::only_main(&webview)?;
    let mut n = 0;
    for (_, view) in tauri::Manager::webviews(&app) {
        let ok = crate::windows::with_webview(&view, |wv| {
            #[cfg(target_os = "macos")]
            unsafe {
                use objc2::runtime::{AnyObject, Bool};
                use objc2::{msg_send, sel};
                let web = &*(wv.inner() as *const AnyObject);
                let can: Bool = msg_send![web, respondsToSelector: sel!(_setWindowOcclusionDetectionEnabled:)];
                if can.as_bool() {
                    let () = msg_send![web, _setWindowOcclusionDetectionEnabled: Bool::NO];
                    // WebKit only looks again at the next change of the view's visibility.
                    let hidden: Bool = msg_send![web, isHidden];
                    if !hidden.as_bool() {
                        let () = msg_send![web, setHidden: Bool::YES];
                        let () = msg_send![web, setHidden: Bool::NO];
                    }
                }
            }
            let _ = wv;
        });
        if ok.is_ok() {
            n += 1;
        }
    }
    Ok(n)
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep};
    use objc2_foundation::{NSDictionary, NSPoint, NSRect, NSString};
    use std::ffi::c_void;

    extern "C" {
        fn dlsym(handle: *mut c_void, symbol: *const std::ffi::c_char) -> *mut c_void;
        fn CGImageRelease(image: *mut c_void);
        fn CGEventCreateScrollWheelEvent(source: *const c_void, units: u32, count: u32, w1: i32, ...) -> *mut c_void;
        fn CGEventSetLocation(event: *mut c_void, point: NSPoint);
        fn CFRelease(o: *const c_void);
    }

    pub unsafe fn shot(window: *mut AnyObject, path: &std::path::Path) -> bool {
        type CreateImage = unsafe extern "C" fn(NSRect, u32, u32, u32) -> *mut c_void;
        let f = dlsym(-2isize as *mut c_void, c"CGWindowListCreateImage".as_ptr());
        if f.is_null() {
            return false;
        }
        let create: CreateImage = std::mem::transmute(f);
        let number: isize = msg_send![&*window, windowNumber];
        // CGRectNull = the window's own bounds.
        let null = NSRect::new(NSPoint::new(f64::INFINITY, f64::INFINITY), objc2_foundation::NSSize::new(0.0, 0.0));
        let image = create(null, 1 << 3, number as u32, 1 | (1 << 3));
        if image.is_null() {
            return false;
        }
        let rep: *mut AnyObject = msg_send![class!(NSBitmapImageRep), alloc];
        let rep: *mut NSBitmapImageRep = msg_send![rep, initWithCGImage: image];
        CGImageRelease(image);
        let Some(rep) = objc2::rc::Retained::from_raw(rep) else { return false };
        let Some(data) = rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) else { return false };
        std::fs::write(path, data.to_vec()).is_ok()
    }

    /// Which page a view belongs to: the host of its enclosing WKWebView's address.
    unsafe fn page_of(mut view: *mut AnyObject) -> String {
        while !view.is_null() {
            let wk: objc2::runtime::Bool = msg_send![&*view, isKindOfClass: class!(WKWebView)];
            if wk.as_bool() {
                let url: *mut AnyObject = msg_send![&*view, URL];
                if url.is_null() {
                    return "webview(no page)".into();
                }
                let host: *mut NSString = msg_send![&*url, host];
                return if host.is_null() { "webview".into() } else { (*host).to_string() };
            }
            view = msg_send![&*view, superview];
        }
        "no webview".into()
    }

    /// `direct-<kind>`: the event goes to the view AppKit's hit testing picks (as a key window would),
    /// so it works while Forgor isn't the active app; the plain kinds go through `sendEvent:`.
    pub unsafe fn send(window: *mut AnyObject, kind: &str, x: f64, y: f64, dy: f64, text: &str, key_code: u16) -> Option<String> {
        let w = &*window;
        let content: *mut AnyObject = msg_send![w, contentView];
        if content.is_null() {
            return None;
        }
        let (direct, kind) = match kind.strip_prefix("direct-") {
            Some(k) => (true, k),
            None => (false, kind),
        };
        // "app-": posted to the app's event queue, so it goes through NSApplication (event monitors) like a real one.
        let (queued, kind) = match kind.strip_prefix("app-") {
            Some(k) => (true, k),
            None => (false, kind),
        };
        let frame: NSRect = msg_send![&*content, frame];
        let at = NSPoint::new(x, frame.size.height - y);
        let number: isize = msg_send![w, windowNumber];
        let info: *mut AnyObject = msg_send![class!(NSProcessInfo), processInfo];
        let now: f64 = msg_send![&*info, systemUptime];
        let null = std::ptr::null_mut::<AnyObject>();
        let event: *mut AnyObject = match kind {
            "down" | "up" | "move" | "drag" | "rdown" | "rup" => {
                let ty: usize = match kind {
                    "down" => 1,
                    "up" => 2,
                    "rdown" => 3,
                    "rup" => 4,
                    "move" => 5,
                    _ => 6,
                };
                let pressure: f32 = if ty == 1 || ty == 3 || ty == 6 { 1.0 } else { 0.0 };
                msg_send![class!(NSEvent), mouseEventWithType: ty, location: at, modifierFlags: 0usize, timestamp: now, windowNumber: number, context: null, eventNumber: 0isize, clickCount: 1isize, pressure: pressure]
            }
            "key" => {
                let chars = NSString::from_str(text);
                msg_send![class!(NSEvent), keyEventWithType: 10usize, location: at, modifierFlags: 0usize, timestamp: now, windowNumber: number, context: null, characters: &*chars, charactersIgnoringModifiers: &*chars, isARepeat: objc2::runtime::Bool::NO, keyCode: key_code]
            }
            "wheel" => {
                let cg = CGEventCreateScrollWheelEvent(std::ptr::null(), 0, 1, dy as i32);
                if cg.is_null() {
                    return None;
                }
                // Global coordinates: from the top of the main screen.
                let on_screen: NSPoint = msg_send![w, convertPointToScreen: at];
                let screens: *mut AnyObject = msg_send![class!(NSScreen), screens];
                let main: *mut AnyObject = msg_send![&*screens, firstObject];
                let sf: NSRect = msg_send![&*main, frame];
                CGEventSetLocation(cg, NSPoint::new(on_screen.x, sf.size.height - on_screen.y));
                let e: *mut AnyObject = msg_send![class!(NSEvent), eventWithCGEvent: cg];
                CFRelease(cg);
                e
            }
            _ => return None,
        };
        if event.is_null() {
            return None;
        }
        let frame_view: *mut AnyObject = msg_send![&*content, superview];
        let hit: *mut AnyObject = if frame_view.is_null() { msg_send![&*content, hitTest: at] } else { msg_send![&*frame_view, hitTest: at] };
        let page = if hit.is_null() { "nothing".to_string() } else { page_of(hit) };
        if direct && !hit.is_null() && kind != "key" {
            let target = &*hit;
            match kind {
                "down" => { let () = msg_send![target, mouseDown: &*event]; }
                "up" => { let () = msg_send![target, mouseUp: &*event]; }
                "rdown" => { let () = msg_send![target, rightMouseDown: &*event]; }
                "rup" => { let () = msg_send![target, rightMouseUp: &*event]; }
                "move" => { let () = msg_send![target, mouseMoved: &*event]; }
                "drag" => { let () = msg_send![target, mouseDragged: &*event]; }
                "wheel" => { let () = msg_send![target, scrollWheel: &*event]; }
                _ => {}
            }
        } else if queued {
            let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
            let () = msg_send![&*ns_app, postEvent: &*event, atStart: objc2::runtime::Bool::NO];
        } else {
            let () = msg_send![w, sendEvent: &*event];
        }
        Some(page)
    }
}
