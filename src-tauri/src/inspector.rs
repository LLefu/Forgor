//! A docked Web Inspector that stays inside the tab's area (the Browser and HubSpot tabs).
//!
//! Docked, WebKit lays the inspector and the inspected view out over the whole of the
//! inspected view's superview (`WebInspectorUIProxy::inspectedViewFrameDidChange` uses
//! `inspectedView.superview.bounds`). For a child webview that superview is Forgor's whole
//! window, so docking made the page take the window's full width. WebKit lets the view it
//! lays out be another one (`_setInspectorAttachmentView:`): a `Spot` inside a `Holder` that
//! is kept on the tab's area. WebKit puts the inspector in the holder and resizes the spot;
//! the spot moves the webview to wherever it now is.
//!
//! `fit` runs after every placement / park (windows.rs, code_view.rs): the holder follows the
//! webview's place (and window, and hidden state), then the webview the spot.

use tauri::Webview;

#[cfg(target_os = "macos")]
mod mac {
    use objc2::rc::{Retained, Weak};
    use objc2::runtime::{AnyObject, Bool, Sel};
    use objc2::{define_class, msg_send, sel, ClassType, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::NSView;
    use objc2_foundation::{NSPoint, NSRect, NSSize};
    use std::cell::{Cell, RefCell};

    pub struct SpotIvars {
        web: Weak<NSView>,
        /// How wide the page wants to be (a device width; else the whole area): it's centred
        /// in the spot and never wider.
        page_width: Cell<f64>,
    }

    define_class!(
        /// Where WebKit wants the page (`_inspectorAttachmentView`); it moves the webview there.
        #[unsafe(super(NSView))]
        #[thread_kind = MainThreadOnly]
        #[name = "ForgorInspectorSpot"]
        #[ivars = SpotIvars]
        pub struct Spot;

        impl Spot {
            #[unsafe(method(setFrame:))]
            fn set_frame(&self, frame: NSRect) {
                // SAFETY: NSView's own setFrame:.
                let () = unsafe { msg_send![super(self), setFrame: frame] };
                self.follow();
            }

            #[unsafe(method(setFrameSize:))]
            fn set_frame_size(&self, size: NSSize) {
                // SAFETY: NSView's own setFrameSize:.
                let () = unsafe { msg_send![super(self), setFrameSize: size] };
                self.follow();
            }

            #[unsafe(method(setFrameOrigin:))]
            fn set_frame_origin(&self, origin: NSPoint) {
                // SAFETY: NSView's own setFrameOrigin:.
                let () = unsafe { msg_send![super(self), setFrameOrigin: origin] };
                self.follow();
            }
        }
    );

    impl Spot {
        /// Puts the webview where the spot is (in the webview's own superview).
        fn follow(&self) {
            let Some(web) = self.ivars().web.load() else { return };
            // SAFETY: plain NSView calls on the main thread (this class is MainThreadOnly).
            unsafe {
                let parent: *mut NSView = msg_send![&*web, superview];
                let holder: *mut NSView = msg_send![self, superview];
                if parent.is_null() || holder.is_null() {
                    return;
                }
                let bounds: NSRect = msg_send![self, bounds];
                let mut rect: NSRect = msg_send![self, convertRect: bounds, toView: parent];
                let wanted = self.ivars().page_width.get();
                if wanted > 0.0 && wanted < rect.size.width {
                    rect.origin.x += ((rect.size.width - wanted) / 2.0).round();
                    rect.size.width = wanted;
                }
                let () = msg_send![&*web, setFrame: rect];
            }
        }
    }

    define_class!(
        /// The tab's area, holding the spot and (docked) the inspector. Clicks on its empty
        /// parts go through to whatever is under it.
        #[unsafe(super(NSView))]
        #[thread_kind = MainThreadOnly]
        #[name = "ForgorInspectorHolder"]
        pub struct Holder;

        impl Holder {
            #[unsafe(method(hitTest:))]
            fn hit_test(&self, point: NSPoint) -> *mut NSView {
                // SAFETY: NSView's own hitTest:, then isKindOfClass: on the view it found.
                unsafe {
                    let hit: *mut NSView = msg_send![super(self), hitTest: point];
                    if hit.is_null() {
                        return hit;
                    }
                    let spot: bool = msg_send![hit, isKindOfClass: Spot::class()];
                    if spot || std::ptr::eq(hit, self as *const Self as *const NSView) {
                        return std::ptr::null_mut();
                    }
                    hit
                }
            }
        }
    );

    struct Entry {
        web: Weak<NSView>,
        holder: Retained<Holder>,
        spot: Retained<Spot>,
    }

    thread_local! {
        // Only ever touched on the main thread (inside `with_webview`).
        static ENTRIES: RefCell<Vec<Entry>> = const { RefCell::new(Vec::new()) };
    }

    fn answers(obj: &AnyObject, sel: Sel) -> bool {
        // SAFETY: respondsToSelector: exists on every NSObject.
        unsafe { msg_send![obj, respondsToSelector: sel] }
    }

    /// Drops holders whose webview is gone.
    fn prune(entries: &mut Vec<Entry>) {
        entries.retain(|e| {
            if e.web.load().is_some() {
                return true;
            }
            // SAFETY: main thread NSView call.
            let () = unsafe { msg_send![&*e.holder, removeFromSuperview] };
            false
        });
    }

    /// Sets up the holder and spot for `web`. False when WebKit has no attachment view here.
    pub fn prepare(web: &NSView) -> bool {
        // SAFETY: main thread (with_webview); every private selector is asked for first
        // (an unknown one throws an Objective-C exception, which aborts the app).
        unsafe {
            let any = &*(web as *const NSView as *const AnyObject);
            if !answers(any, sel!(_setInspectorAttachmentView:)) {
                return false;
            }
            let found = ENTRIES.with_borrow_mut(|entries| {
                prune(entries);
                entries.iter().any(|e| e.web.load().is_some_and(|w| std::ptr::eq(&*w, web)))
            });
            if found {
                return true;
            }
            let parent: *mut NSView = msg_send![web, superview];
            if parent.is_null() {
                return false;
            }
            let Some(mtm) = MainThreadMarker::new() else { return false };
            let frame: NSRect = msg_send![web, frame];
            let holder: Retained<Holder> = msg_send![Holder::alloc(mtm), initWithFrame: frame];
            let inside = NSRect::new(NSPoint::new(0.0, 0.0), frame.size);
            let spot = Spot::alloc(mtm).set_ivars(SpotIvars { web: Weak::new(web), page_width: Cell::new(0.0) });
            let spot: Retained<Spot> = msg_send![super(spot), initWithFrame: inside];
            // NSViewWidthSizable | NSViewHeightSizable: keeps the inspector's share when the area changes.
            let () = msg_send![&*spot, setAutoresizingMask: 2usize | 16usize];
            let () = msg_send![&*holder, addSubview: &*spot];
            // NSWindowBelow: right under the webview, above Forgor's page.
            let () = msg_send![&*parent, addSubview: &*holder, positioned: -1isize, relativeTo: web];
            let hidden: Bool = msg_send![web, isHidden];
            let () = msg_send![&*holder, setHidden: hidden];
            let () = msg_send![any, _setInspectorAttachmentView: &*spot];
            ENTRIES.with_borrow_mut(|entries| entries.push(Entry { web: Weak::new(web), holder, spot }));
            true
        }
    }

    /// After the webview was placed, parked or hidden: the holder takes its place (or the whole
    /// `area` around it, `(x, width)`: a device width is narrower than the tab, and a docked
    /// inspector goes next to the page, not inside its width), then the webview the spot's.
    pub fn fit(web: &NSView, area: Option<(f64, f64)>) {
        ENTRIES.with_borrow_mut(|entries| {
            prune(entries);
            let Some(e) = entries.iter().find(|e| e.web.load().is_some_and(|w| std::ptr::eq(&*w, web))) else { return };
            // SAFETY: plain NSView / CALayer calls on the main thread.
            unsafe {
                let parent: *mut NSView = msg_send![web, superview];
                if parent.is_null() {
                    return;
                }
                let current: *mut NSView = msg_send![&*e.holder, superview];
                if current != parent {
                    // The tab moved to a window of its own.
                    let () = msg_send![&*e.holder, removeFromSuperview];
                    let () = msg_send![&*parent, addSubview: &*e.holder, positioned: -1isize, relativeTo: web];
                }
                let hidden: Bool = msg_send![web, isHidden];
                let () = msg_send![&*e.holder, setHidden: hidden];
                let alpha: f64 = msg_send![web, alphaValue];
                let () = msg_send![&*e.holder, setAlphaValue: alpha];
                round_like(web, &e.holder);
                // Just placed (or parked): the frame Forgor gave it, the page's own width.
                let frame: NSRect = msg_send![web, frame];
                e.spot.ivars().page_width.set(frame.size.width);
                let mut holder = frame;
                if let Some((x, width)) = area.filter(|(x, w)| x.is_finite() && w.is_finite() && *w >= frame.size.width) {
                    holder.origin.x = x;
                    holder.size.width = width;
                }
                let () = msg_send![&*e.holder, setFrame: holder];
                e.spot.follow();
            }
        });
    }

    /// The holder's alpha follows the webview's (shown / hidden behind a picture).
    pub fn follow_alpha(web: &NSView) {
        ENTRIES.with_borrow(|entries| {
            let Some(e) = entries.iter().find(|e| e.web.load().is_some_and(|w| std::ptr::eq(&*w, web))) else { return };
            // SAFETY: plain NSView calls on the main thread.
            unsafe {
                let alpha: f64 = msg_send![web, alphaValue];
                let () = msg_send![&*e.holder, setAlphaValue: alpha];
            }
        });
    }

    /// Rounds the holder's corners like the webview's (the card's bottom corners), so a
    /// docked inspector doesn't stick out of the card.
    unsafe fn round_like(web: &NSView, holder: &Holder) {
        let layer: *mut AnyObject = msg_send![web, layer];
        if layer.is_null() {
            return;
        }
        let radius: f64 = msg_send![layer, cornerRadius];
        let corners: usize = msg_send![layer, maskedCorners];
        let () = msg_send![holder, setWantsLayer: Bool::YES];
        let own: *mut AnyObject = msg_send![holder, layer];
        if own.is_null() {
            return;
        }
        let () = msg_send![own, setCornerRadius: radius];
        let () = msg_send![own, setMaskedCorners: corners];
        let () = msg_send![own, setMasksToBounds: Bool::YES];
    }

}

/// Makes a docked inspector stay inside the tab's area; call before opening it.
/// False when this WebKit can't (then the inspector should be detached).
#[cfg(target_os = "macos")]
pub(crate) fn prepare(view: &Webview) -> bool {
    let (tx, rx) = std::sync::mpsc::channel();
    let sent = crate::windows::with_webview(&view, move |wv| {
        // SAFETY: on macOS `inner()` is the WKWebView (an NSView); this runs on the main thread.
        let web = unsafe { &*(wv.inner() as *const objc2_app_kit::NSView) };
        let _ = tx.send(mac::prepare(web));
    });
    sent.is_ok() && rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap_or(false)
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn prepare(_view: &Webview) -> bool {
    false
}

/// `prepare` without waiting, right after a webview with an inspector is made: the inspector can
/// also be opened from the page's own menu (Inspect Element), which never asks Forgor first. Until
/// Dec 2026 only Forgor's button prepared it, so a page inspected from its menu docked over the
/// whole window (the sidebar too). Where WebKit can't, nothing changes.
#[cfg(target_os = "macos")]
pub(crate) fn prepare_soon(view: &Webview) {
    let _ = crate::windows::with_webview(&view, |wv| {
        // SAFETY: as in `prepare`.
        let web = unsafe { &*(wv.inner() as *const objc2_app_kit::NSView) };
        mac::prepare(web);
    });
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn prepare_soon(_view: &Webview) {}

/// After the webview was placed, parked or hidden (see the module comment).
/// `area`: the tab's whole area `(x, width)` in logical px, when the page is narrower (device widths).
#[cfg(target_os = "macos")]
pub(crate) fn fit(view: &Webview, area: Option<(f64, f64)>) {
    let _ = crate::windows::with_webview(&view, move |wv| {
        // SAFETY: as in `prepare`.
        let web = unsafe { &*(wv.inner() as *const objc2_app_kit::NSView) };
        mac::fit(web, area);
    });
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn fit(_view: &Webview, _area: Option<(f64, f64)>) {}

/// After the webview's alpha changed (snapshot.rs).
#[cfg(target_os = "macos")]
pub(crate) fn follow_alpha(view: &Webview) {
    let _ = crate::windows::with_webview(&view, |wv| {
        // SAFETY: as in `prepare`.
        let web = unsafe { &*(wv.inner() as *const objc2_app_kit::NSView) };
        mac::follow_alpha(web);
    });
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn follow_alpha(_view: &Webview) {}
