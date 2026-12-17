//! A picture of a child webview (T3 Code, Slack, Gmail, Hubspot, browser tabs) for the main
//! page to show while a menu or dialog covers it: the webview always draws on
//! top of the page, so it's hidden then, and this keeps it from going blank.
//!
//! The picture is served on its own scheme (`forgorsnap`), a different origin
//! than the main page, without CORS headers: the page can show it in an <img>
//! but its scripts (community plugins included) can't read its pixels (a canvas
//! it's drawn on is tainted, fetch is refused). The page never gets the bytes.

use std::collections::HashMap;
use std::sync::Mutex;
use tauri::http::{Request, Response};
use tauri::{AppHandle, Manager, Webview};

const LABELS: [&str; 7] = ["code", "slack", "gmail", "hubspot", "calendar", "meet", "proton"];

/// The child webviews a picture may be taken of: the plugins' own, and browser tabs.
pub(crate) fn known(label: &str) -> bool {
    LABELS.contains(&label) || crate::browser_view::is_label(label) || crate::keeper_view::is_label(label)
}
pub const SCHEME: &str = "forgorsnap";

/// The latest picture per webview label (with its token, so an old address shows nothing).
static SHOTS: Mutex<Option<HashMap<String, (String, Vec<u8>)>>> = Mutex::new(None);

/// Takes a picture of that child webview; the address to show it at, or None where it can't (Windows, Linux for now).
#[tauri::command]
pub async fn webview_snapshot(app: AppHandle, webview: Webview, label: String) -> Result<Option<String>, String> {
    if webview.label() != "main" {
        return Err("Not allowed from this page.".into());
    }
    if !known(&label) {
        return Err("Unknown view.".into());
    }
    let Some(view) = app.get_webview(&label) else { return Ok(None) };
    // A page waiting on a dialog of its own (alert, "Leave this page?") can't draw a picture: WebKit
    // renders it in the page's process, which is blocked until the dialog is answered (it never
    // came back, so the dialog showed late and the page went blank behind it). Then the window's
    // own pixels where the webview is are taken instead.
    let shot = if asking(&label) { from_window(&view).await } else { take(&view).await? };
    let Some(jpeg) = shot else { return Ok(None) };
    let token = format!("{:016x}", rand_token());
    SHOTS.lock().unwrap().get_or_insert_with(HashMap::new).insert(label.clone(), (token.clone(), jpeg));
    Ok(Some(address(&label, &token)))
}

/// Forgets the picture once the webview is back on screen.
pub fn forget(label: &str) {
    if let Some(map) = SHOTS.lock().unwrap().as_mut() {
        map.remove(label);
    }
}

#[tauri::command]
pub async fn webview_snapshot_forget(webview: Webview, label: String) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("Not allowed from this page.".into());
    }
    forget(&label);
    Ok(())
}

/// Shows or hides a child webview without moving it (macOS: its alpha). Coming back from a menu, it's put in
/// place invisible and shown once it has drawn again: moved out of the window, WebKit stops drawing it, and
/// back on top of the picture it showed an empty frame first.
#[tauri::command]
pub async fn webview_shown(app: AppHandle, webview: Webview, label: String, shown: bool) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("Not allowed from this page.".into());
    }
    if !known(&label) {
        return Err("Unknown view.".into());
    }
    let Some(view) = app.get_webview(&label) else { return Ok(()) };
    set_alpha(&view, if shown { 1.0 } else { 0.0 })
}

/// Whether that child webview has the keyboard (first responder in its window). Asked when a menu,
/// tooltip or notice starts covering it: hiding it gives the keyboard to Forgor's page, and up to
/// Dec 2026 it never came back (typing in Gmail after a notice went nowhere).
#[tauri::command]
pub async fn webview_has_focus(app: AppHandle, webview: Webview, label: String) -> Result<bool, String> {
    crate::access::only_main(&webview)?;
    if !known(&label) {
        return Err("Unknown view.".into());
    }
    let Some(view) = app.get_webview(&label) else { return Ok(false) };
    Ok(has_focus(&view))
}

/// Gives the keyboard back to that child webview once the cover is gone (the page checks that it had
/// it, and that the person didn't click into Forgor's page meanwhile). Never makes the window key.
#[tauri::command]
pub async fn webview_focus_back(app: AppHandle, webview: Webview, label: String) -> Result<(), String> {
    crate::access::only_main(&webview)?;
    if !known(&label) {
        return Err("Unknown view.".into());
    }
    let Some(view) = app.get_webview(&label) else { return Ok(()) };
    // wry's focus: the webview becomes its window's first responder (macOS).
    view.set_focus().map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
fn has_focus(view: &Webview) -> bool {
    let (tx, rx) = std::sync::mpsc::channel();
    let asked = crate::windows::with_webview(&view, move |wv| {
        use objc2::runtime::{AnyObject, Bool};
        use objc2::{msg_send, sel};
        // SAFETY: on macOS `inner()` is the WKWebView (an NSView); NSWindow's firstResponder and
        // NSView's isDescendantOf:, on the main thread. The responder may not be a view (the window).
        let focused = unsafe {
            let web = &*(wv.inner() as *const AnyObject);
            let window: *mut AnyObject = msg_send![web, window];
            !window.is_null() && {
                let responder: *mut AnyObject = msg_send![&*window, firstResponder];
                !responder.is_null() && {
                    let is_view: Bool = msg_send![&*responder, respondsToSelector: sel!(isDescendantOf:)];
                    is_view.as_bool() && {
                        let inside: Bool = msg_send![&*responder, isDescendantOf: web];
                        inside.as_bool()
                    }
                }
            }
        };
        let _ = tx.send(focused);
    });
    asked.is_ok() && rx.recv_timeout(std::time::Duration::from_secs(1)).unwrap_or(false)
}

/// Elsewhere a covered webview isn't pictured, and its focus isn't known: left as it was.
#[cfg(not(target_os = "macos"))]
fn has_focus(_view: &Webview) -> bool {
    false
}

#[cfg(target_os = "macos")]
fn set_alpha(view: &Webview, alpha: f64) -> Result<(), String> {
    crate::windows::with_webview(&view, move |wv| {
        // SAFETY: on macOS `inner()` is the WKWebView (an NSView), and this runs on the main thread.
        let web: &objc2_web_kit::WKWebView = unsafe { &*(wv.inner() as *const objc2_web_kit::WKWebView) };
        web.setAlphaValue(alpha);
    })
    .map_err(|e| e.to_string())?;
    crate::inspector::follow_alpha(view);
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn set_alpha(_view: &Webview, _alpha: f64) -> Result<(), String> {
    Ok(())
}

fn address(label: &str, token: &str) -> String {
    // WebView2 serves custom schemes as http://<scheme>.localhost.
    if cfg!(windows) { format!("http://{SCHEME}.localhost/{label}/{token}") } else { format!("{SCHEME}://localhost/{label}/{token}") }
}

fn rand_token() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
    h.finish()
}

/// The `forgorsnap` scheme: `/<label>/<token>` → the JPEG, nothing else; no CORS headers on purpose.
pub fn serve(request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let path = request.uri().path().trim_start_matches('/').to_string();
    let found = path.split_once('/').and_then(|(label, token)| {
        let shots = SHOTS.lock().unwrap();
        shots.as_ref()?.get(label).filter(|(t, _)| t == token).map(|(_, bytes)| bytes.clone())
    });
    match found {
        Some(bytes) => Response::builder().header("Content-Type", "image/jpeg").header("Cache-Control", "no-store").body(bytes).unwrap(),
        None => Response::builder().status(404).body(Vec::new()).unwrap(),
    }
}

#[cfg(target_os = "macos")]
async fn take(view: &Webview) -> Result<Option<Vec<u8>>, String> {
    use block2::RcBlock;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::WKWebView;

    let (tx, rx) = tokio::sync::oneshot::channel::<Option<Vec<u8>>>();
    let tx = std::sync::Mutex::new(Some(tx));
    crate::windows::with_webview(&view, move |wv| {
        let block = RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
            // SAFETY: WebKit hands a valid NSImage (or nil) for the length of the call.
            let jpeg = unsafe { image.as_ref() }.and_then(|image| {
                let tiff = image.TIFFRepresentation()?;
                let rep = NSBitmapImageRep::imageRepWithData(&tiff)?;
                // SAFETY: an empty properties dictionary is allowed (default compression).
                let data = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::JPEG, &NSDictionary::new()) }?;
                Some(data.to_vec())
            });
            if let Some(tx) = tx.lock().unwrap().take() {
                let _ = tx.send(jpeg);
            }
        });
        // SAFETY: on macOS `inner()` is the WKWebView, and this runs on the main thread.
        let web: &WKWebView = unsafe { &*(wv.inner() as *const WKWebView) };
        unsafe { web.takeSnapshotWithConfiguration_completionHandler(None, &block) };
    })
    .map_err(|e| e.to_string())?;
    match tokio::time::timeout(std::time::Duration::from_millis(1500), rx).await {
        Ok(Ok(out)) => Ok(out),
        _ => Ok(None),
    }
}

/// Whether that browser tab's page waits on a question of its own (browser_page.rs).
fn asking(label: &str) -> bool {
    crate::page_dialogs::asking(label) || crate::browser_view::is_label(label) && crate::browser_page::waiting().iter().any(|a| crate::browser_view::is_label_of(label, &a.tab))
}

/// The webview's part of its window as the screen shows it (CGWindowListCreateImage on Forgor's own
/// window: no screen recording permission needed for an app's own windows). Looked up at run time:
/// newer SDKs no longer declare it, macOS still has it.
#[cfg(target_os = "macos")]
async fn from_window(view: &Webview) -> Option<Vec<u8>> {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep};
    use objc2_foundation::{NSDictionary, NSRect};
    use std::ffi::c_void;

    type CreateImage = unsafe extern "C" fn(NSRect, u32, u32, u32) -> *mut c_void;
    extern "C" {
        fn dlsym(handle: *mut c_void, symbol: *const std::ffi::c_char) -> *mut c_void;
        fn CGImageRelease(image: *mut c_void);
    }
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<Vec<u8>>>();
    crate::windows::with_webview(&view, move |wv| {
        let out = (|| unsafe {
            // RTLD_DEFAULT on macOS is (void*)-2.
            let f = dlsym(-2isize as *mut c_void, c"CGWindowListCreateImage".as_ptr());
            if f.is_null() {
                return None;
            }
            let create: CreateImage = std::mem::transmute(f);
            let web = wv.inner() as *mut AnyObject;
            let window: *mut AnyObject = msg_send![web, window];
            if window.is_null() {
                return None;
            }
            let bounds: NSRect = msg_send![web, bounds];
            let in_window: NSRect = msg_send![web, convertRect: bounds, toView: std::ptr::null_mut::<AnyObject>()];
            let on_screen: NSRect = msg_send![window, convertRectToScreen: in_window];
            // CoreGraphics counts from the top of the main screen, AppKit from its bottom.
            let screens: *mut AnyObject = msg_send![class!(NSScreen), screens];
            let main: *mut AnyObject = msg_send![screens, firstObject];
            if main.is_null() {
                return None;
            }
            let frame: NSRect = msg_send![main, frame];
            let mut rect = on_screen;
            rect.origin.y = frame.size.height - (on_screen.origin.y + on_screen.size.height);
            let number: isize = msg_send![window, windowNumber];
            // kCGWindowListOptionIncludingWindow, kCGWindowImageBoundsIgnoreFraming | kCGWindowImageBestResolution
            let image = create(rect, 1 << 3, number as u32, 1 | (1 << 3));
            if image.is_null() {
                return None;
            }
            let rep: *mut AnyObject = msg_send![class!(NSBitmapImageRep), alloc];
            let rep: *mut NSBitmapImageRep = msg_send![rep, initWithCGImage: image];
            CGImageRelease(image);
            let rep = objc2::rc::Retained::from_raw(rep)?;
            let data = rep.representationUsingType_properties(NSBitmapImageFileType::JPEG, &NSDictionary::new())?;
            Some(data.to_vec())
        })();
        let _ = tx.send(out);
    })
    .ok()?;
    rx.await.ok().flatten()
}

#[cfg(not(target_os = "macos"))]
async fn from_window(_view: &Webview) -> Option<Vec<u8>> {
    None
}

#[cfg(not(target_os = "macos"))]
async fn take(_view: &Webview) -> Result<Option<Vec<u8>>, String> {
    Ok(None)
}
