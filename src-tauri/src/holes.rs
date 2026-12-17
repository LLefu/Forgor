//! Holes in a child webview (spike, macOS only): while a menu, popover, tooltip or notice of Forgor's
//! page overlaps a child webview (T3, Slack, Gmail, browser tabs…), the webview stays live and the
//! popup's rectangles are cut out of it, so the page's popup, drawn in the main webview *beneath* it,
//! shows through. The alternative (useWebviewPlacement's snapshot path, still used for dialogs) parks
//! the webview behind a picture of it.
//!
//! - Drawing: a `CAShapeLayer` mask on the WKWebView's layer, the view's bounds minus the holes
//!   (rounded rects, unioned, even-odd), plus a shadow layer above the webview's content that draws
//!   the popup's drop shadow onto the live page (the shadow the main page draws falls under the webview).
//! - Clicks and wheel: points inside a hole must reach the main webview, so the child's `hitTest:`
//!   answers nil there and AppKit asks the next sibling. `hitTest:` is added to wry's WebView class
//!   once (or swapped, if it has one), reading a per-view hole list; other views and points call the
//!   original.
//! - Clicks outside the popup: a click on the live webview never reaches Forgor's page, so Radix doesn't
//!   see it as outside. An AppKit event monitor (macOS) notices mouse-downs on a holed webview outside
//!   its holes and tells the page (`webview://outside-click`, the view's label), which closes its popups.
//!   Before Dec 2026 the page losing the keyboard stood for it; that missed windows of their own.

use std::sync::OnceLock;
use tauri::{AppHandle, Emitter, Manager, Webview};

/// For the click monitor, which has no other way to reach the page.
static APP: OnceLock<AppHandle> = OnceLock::new();

/// Tells the page a holed webview was clicked outside its holes (the monitor, main thread).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn clicked_outside(label: &str) {
    if let Some(app) = APP.get() {
        let _ = app.emit_to("main", "webview://outside-click", label);
    }
}

#[derive(serde::Deserialize, Clone, Copy, Debug)]
pub struct Hole {
    /// Window points (the page's CSS pixels × zoom), from the top left of the page, like `place`.
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub radius: f64,
}

/// Cuts `holes` out of that child webview (an empty list puts it back whole). `viewport` = the page's
/// height in window points, as `place` takes it; `dark` = the shadow's strength (none = no shadow).
#[tauri::command]
pub async fn webview_holes(app: AppHandle, webview: Webview, label: String, holes: Vec<Hole>, viewport: f64, dark: Option<bool>) -> Result<(), String> {
    crate::access::only_main(&webview)?;
    if !crate::snapshot::known(&label) {
        return Err("Unknown view.".into());
    }
    if holes.len() > 32 || holes.iter().any(|h| ![h.x, h.y, h.width, h.height, h.radius].iter().all(|v| v.is_finite())) {
        return Err("Not holes.".into());
    }
    let Some(view) = app.get_webview(&label) else { return Ok(()) };
    let _ = APP.set(app.clone());
    set(&view, label, holes, viewport, dark)
}

/// Puts focus on the main page of the window this child webview is in (a menu over it needs the keys).
#[tauri::command]
pub async fn webview_focus_page(app: AppHandle, webview: Webview, label: String) -> Result<(), String> {
    crate::access::only_main(&webview)?;
    if !crate::snapshot::known(&label) {
        return Err("Unknown view.".into());
    }
    if let Some(view) = app.get_webview(&label) {
        crate::windows::focus_page(&app, &view);
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn set(_view: &Webview, _label: String, _holes: Vec<Hole>, _viewport: f64, _dark: Option<bool>) -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "macos")]
fn set(view: &Webview, label: String, holes: Vec<Hole>, viewport: f64, dark: Option<bool>) -> Result<(), String> {
    crate::windows::with_webview(&view, move |wv| {
        // SAFETY: on macOS `inner()` is the WKWebView (an NSView), and this runs on the main thread.
        unsafe { mac::apply(wv.inner() as *mut objc2::runtime::AnyObject, label, &holes, viewport, dark) }
    })
    .map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
mod mac {
    use super::Hole;
    use objc2::encode::{Encoding, RefEncode};
    use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
    use objc2::{class, msg_send, sel};
    use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::ffi::c_void;

    #[repr(C)]
    pub struct CGPath {
        _private: [u8; 0],
    }
    unsafe impl RefEncode for CGPath {
        const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("CGPath", &[]));
    }
    #[repr(C)]
    pub struct CGColor {
        _private: [u8; 0],
    }
    unsafe impl RefEncode for CGColor {
        const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("CGColor", &[]));
    }

    extern "C" {
        fn CGPathCreateMutable() -> *mut CGPath;
        fn CGPathAddRect(path: *mut CGPath, m: *const c_void, rect: NSRect);
        fn CGPathAddRoundedRect(path: *mut CGPath, m: *const c_void, rect: NSRect, w: f64, h: f64);
        fn CGPathAddPath(path: *mut CGPath, m: *const c_void, other: *const CGPath);
        fn CGPathRelease(path: *const CGPath);
        fn CGColorCreateSRGB(r: f64, g: f64, b: f64, a: f64) -> *mut CGColor;
        fn CGColorRelease(color: *const CGColor);
        fn dlsym(handle: *mut c_void, symbol: *const std::ffi::c_char) -> *mut c_void;
    }
    /// macOS 13+: the union of two paths, so overlapping holes (a tooltip over a menu) stay holes under even-odd.
    type Union = unsafe extern "C" fn(*const CGPath, *const CGPath, bool) -> *mut CGPath;

    const SHADOW: &str = "forgor-hole-shadow";

    thread_local! {
        /// Holes per WKWebView (its address), in the view's own coordinates. Main thread only.
        static HOLES: RefCell<HashMap<usize, Vec<NSRect>>> = RefCell::new(HashMap::new());
        /// The label of each holed WKWebView (its address), for the click monitor.
        static LABELS: RefCell<HashMap<usize, String>> = RefCell::new(HashMap::new());
        /// The `hitTest:` that was there before ours (WKWebView's), once installed.
        static ORIGINAL: RefCell<Option<(usize, Imp)>> = const { RefCell::new(None) };
        /// Whether the click monitor is in (once, for the app's life).
        static MONITOR: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    }

    fn inside(rects: &[NSRect], p: NSPoint) -> bool {
        rects.iter().any(|r| p.x >= r.origin.x && p.x < r.origin.x + r.size.width && p.y >= r.origin.y && p.y < r.origin.y + r.size.height)
    }

    /// The holed webviews under `view` (a window's content view; Tauri's child webviews sit a level or two down).
    unsafe fn holed_views(view: *mut AnyObject, depth: usize, found: &mut Vec<*mut AnyObject>) {
        if HOLES.with(|h| h.borrow().contains_key(&(view as usize))) {
            found.push(view);
            return;
        }
        if depth >= 4 {
            return;
        }
        let subs: *mut AnyObject = msg_send![&*view, subviews];
        if subs.is_null() {
            return;
        }
        let n: usize = msg_send![&*subs, count];
        for i in 0..n {
            let sub: *mut AnyObject = msg_send![&*subs, objectAtIndex: i];
            holed_views(sub, depth + 1, found);
        }
    }

    /// Left, right and other mouse-downs in any of Forgor's windows: one on a holed webview, outside its
    /// holes, is a click outside the page's popup. The event goes on unchanged.
    unsafe fn watch_clicks() {
        if MONITOR.get() {
            return;
        }
        MONITOR.set(true);
        const DOWNS: u64 = (1 << 1) | (1 << 3) | (1 << 25);
        let block = block2::RcBlock::new(|event: *mut AnyObject| -> *mut AnyObject {
            if event.is_null() {
                return event;
            }
            let window: *mut AnyObject = msg_send![&*event, window];
            if window.is_null() {
                return event;
            }
            let at: NSPoint = msg_send![&*event, locationInWindow];
            // The window's own (live) views, never a stored address: a webview may close while holed.
            let content: *mut AnyObject = msg_send![&*window, contentView];
            if content.is_null() {
                return event;
            }
            let mut found = Vec::new();
            holed_views(content, 0, &mut found);
            for view in found {
                let hidden: Bool = msg_send![&*view, isHiddenOrHasHiddenAncestor];
                if hidden.as_bool() {
                    continue;
                }
                let p: NSPoint = msg_send![&*view, convertPoint: at, fromView: std::ptr::null_mut::<AnyObject>()];
                let bounds: NSRect = msg_send![&*view, bounds];
                let on_view = p.x >= bounds.origin.x && p.x < bounds.origin.x + bounds.size.width && p.y >= bounds.origin.y && p.y < bounds.origin.y + bounds.size.height;
                let hit = HOLES.with(|h| h.borrow().get(&(view as usize)).is_some_and(|rects| inside(rects, p)));
                if on_view && !hit {
                    if let Some(label) = LABELS.with(|l| l.borrow().get(&(view as usize)).cloned()) {
                        super::clicked_outside(&label);
                    }
                }
            }
            event
        });
        let monitor: *mut AnyObject = msg_send![class!(NSEvent), addLocalMonitorForEventsMatchingMask: DOWNS, handler: &*block];
        if monitor.is_null() {
            MONITOR.set(false);
        } else {
            // Kept for the app's life.
            let _: *mut AnyObject = msg_send![&*monitor, retain];
        }
    }

    type HitTest = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, NSPoint) -> *mut AnyObject;

    unsafe extern "C-unwind" fn hit_test(this: *mut AnyObject, cmd: Sel, point: NSPoint) -> *mut AnyObject {
        let holed = HOLES.with(|h| h.borrow().get(&(this as usize)).map(|r| !r.is_empty()).unwrap_or(false));
        if holed {
            let superview: *mut AnyObject = msg_send![&*this, superview];
            let p: NSPoint = msg_send![&*this, convertPoint: point, fromView: superview];
            let hit = HOLES.with(|h| h.borrow().get(&(this as usize)).is_some_and(|rects| inside(rects, p)));
            if hit {
                return std::ptr::null_mut();
            }
        }
        match ORIGINAL.with(|o| *o.borrow()) {
            Some((_, imp)) => {
                let f: HitTest = std::mem::transmute(imp);
                f(this, cmd, point)
            }
            None => std::ptr::null_mut(),
        }
    }

    /// Puts our `hitTest:` on the webview's class (wry's WryWebView), once.
    unsafe fn install(web: *mut AnyObject) -> bool {
        let cls: *const AnyClass = msg_send![&*web, class];
        if let Some((done, _)) = ORIGINAL.with(|o| *o.borrow()) {
            return done == cls as usize;
        }
        let sel = sel!(hitTest:);
        let ours: Imp = std::mem::transmute(hit_test as HitTest);
        let method = objc2::ffi::class_getInstanceMethod(cls, sel);
        if method.is_null() {
            return false;
        }
        let superclass: *const AnyClass = objc2::ffi::class_getSuperclass(cls);
        let inherited = objc2::ffi::class_getInstanceMethod(superclass, sel);
        let addr = |m| objc2::ffi::method_getImplementation(m).map(|f| f as usize);
        let own = inherited.is_null() || addr(method) != addr(inherited);
        let original = if own {
            objc2::ffi::method_setImplementation(method, ours)
        } else {
            let types = objc2::ffi::method_getTypeEncoding(method);
            if !objc2::ffi::class_addMethod(cls as *mut AnyClass, sel, ours, types).as_bool() {
                return false;
            }
            objc2::ffi::method_getImplementation(inherited)
        };
        let Some(original) = original else { return false };
        ORIGINAL.with(|o| *o.borrow_mut() = Some((cls as usize, original)));
        true
    }

    pub unsafe fn apply(web: *mut AnyObject, label: String, holes: &[Hole], viewport: f64, dark: Option<bool>) {
        if !install(web) {
            eprintln!("holes: couldn't hook hitTest: on this webview's class");
        }
        watch_clicks();
        let view = &*web;
        let () = msg_send![view, setWantsLayer: Bool::YES];
        let layer: *mut AnyObject = msg_send![view, layer];
        if layer.is_null() {
            return;
        }
        let layer = &*layer;
        // Window points of the page (top-left) → the window's base coordinates (bottom-left; the page's
        // bottom is the content view's, `top_offset` is what's above it) → the view's own.
        let rects: Vec<(NSRect, f64)> = holes
            .iter()
            .filter(|h| h.width > 0.0 && h.height > 0.0)
            .map(|h| {
                let a: NSPoint = msg_send![view, convertPoint: NSPoint::new(h.x, viewport - h.y), fromView: std::ptr::null_mut::<AnyObject>()];
                let b: NSPoint = msg_send![view, convertPoint: NSPoint::new(h.x + h.width, viewport - h.y - h.height), fromView: std::ptr::null_mut::<AnyObject>()];
                let r = NSRect::new(NSPoint::new(a.x.min(b.x), a.y.min(b.y)), NSSize::new((a.x - b.x).abs(), (a.y - b.y).abs()));
                (r, h.radius)
            })
            .collect();
        HOLES.with(|h| {
            let mut map = h.borrow_mut();
            if rects.is_empty() {
                map.remove(&(web as usize));
            } else {
                map.insert(web as usize, rects.iter().map(|(r, _)| *r).collect());
            }
        });
        LABELS.with(|l| {
            let mut map = l.borrow_mut();
            if rects.is_empty() {
                map.remove(&(web as usize));
            } else {
                map.insert(web as usize, label);
            }
        });

        let tx: &AnyClass = class!(CATransaction);
        let () = msg_send![tx, begin];
        let () = msg_send![tx, setDisableActions: Bool::YES];
        // Our earlier shadow goes in any case.
        let subs: *mut AnyObject = msg_send![layer, sublayers];
        if !subs.is_null() {
            let n: usize = msg_send![&*subs, count];
            let mut old = Vec::new();
            for i in 0..n {
                let s: *mut AnyObject = msg_send![&*subs, objectAtIndex: i];
                let name: *mut NSString = msg_send![&*s, name];
                if !name.is_null() && (*name).to_string() == SHADOW {
                    old.push(s);
                }
            }
            for s in old {
                let () = msg_send![&*s, removeFromSuperlayer];
            }
        }
        if rects.is_empty() {
            let () = msg_send![layer, setMask: std::ptr::null_mut::<AnyObject>()];
            let () = msg_send![tx, commit];
            return;
        }
        // The holes as one path in the layer's coordinates (unioned where macOS can).
        let union: Option<Union> = {
            let f = dlsym(-2isize as *mut c_void, c"CGPathCreateCopyByUnioningPath".as_ptr());
            (!f.is_null()).then(|| std::mem::transmute::<*mut c_void, Union>(f))
        };
        let mut holes_path: *mut CGPath = std::ptr::null_mut();
        for (r, radius) in &rects {
            let lr: NSRect = msg_send![view, convertRectToLayer: *r];
            let one = CGPathCreateMutable();
            let radius = radius.min(lr.size.width / 2.0).min(lr.size.height / 2.0).max(0.0);
            if radius > 0.0 {
                CGPathAddRoundedRect(one, std::ptr::null(), lr, radius, radius);
            } else {
                CGPathAddRect(one, std::ptr::null(), lr);
            }
            holes_path = match (holes_path.is_null(), union) {
                (true, _) => one,
                (false, Some(u)) => {
                    let joined = u(holes_path, one, false);
                    CGPathRelease(holes_path);
                    CGPathRelease(one);
                    joined
                }
                (false, None) => {
                    CGPathAddPath(holes_path, std::ptr::null(), one);
                    CGPathRelease(one);
                    holes_path
                }
            };
        }
        let lb: NSRect = msg_send![layer, bounds];
        let mask_path = CGPathCreateMutable();
        CGPathAddRect(mask_path, std::ptr::null(), lb);
        CGPathAddPath(mask_path, std::ptr::null(), holes_path);
        let shape: *mut AnyObject = msg_send![class!(CAShapeLayer), layer];
        let () = msg_send![&*shape, setFrame: lb];
        let () = msg_send![&*shape, setFillRule: &*NSString::from_str("even-odd")];
        let () = msg_send![&*shape, setPath: mask_path as *const CGPath];
        let () = msg_send![layer, setMask: &*shape];
        // The popup's drop shadow, onto the live page around the hole (Forgor's `--float-shadow`:
        // 0 8px 24px -6px, 16% black in light mode, 60% in dark). The 1px ring is the page's, through the hole's margin.
        if let Some(dark) = dark {
            let shadow: *mut AnyObject = msg_send![class!(CALayer), layer];
            let () = msg_send![&*shadow, setName: &*NSString::from_str(SHADOW)];
            let () = msg_send![&*shadow, setFrame: lb];
            let () = msg_send![&*shadow, setZPosition: 10_000.0f64];
            let () = msg_send![&*shadow, setShadowPath: holes_path as *const CGPath];
            let black = CGColorCreateSRGB(0.0, 0.0, 0.0, 1.0);
            let () = msg_send![&*shadow, setShadowColor: black as *const CGColor];
            CGColorRelease(black);
            let () = msg_send![&*shadow, setShadowOpacity: if dark { 0.6f32 } else { 0.16f32 }];
            let () = msg_send![&*shadow, setShadowRadius: 10.0f64];
            let flipped: Bool = msg_send![layer, contentsAreFlipped];
            let () = msg_send![&*shadow, setShadowOffset: NSSize::new(0.0, if flipped.as_bool() { 6.0 } else { -6.0 })];
            let () = msg_send![layer, addSublayer: &*shadow];
        }
        CGPathRelease(mask_path);
        CGPathRelease(holes_path);
        let () = msg_send![tx, commit];
    }
}
