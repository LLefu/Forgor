//! Page dialogs (`alert`, `confirm`, `prompt`) and the PDF viewer's download button in the child
//! webviews that aren't browser tabs (T3 Code, Slack, Gmail, Calendar, Meet, HubSpot, Proton
//! Pass, Keeper). Browser tabs have their own (browser_page.rs, Forgor's own question bar).
//!
//! Tauri's dialog plugin replaces `window.alert`/`confirm` in every webview's main frame with
//! calls to its commands, which these pages may not use: `confirm` returned a Promise, which
//! counts as yes, so every "Delete this?" a page asked was answered OK without showing anything
//! (up to Dec 2026). `NATIVE_DIALOGS_SCRIPT` puts the page's own functions back, and wry's
//! WebKit delegate has no page dialogs (WebKit then answers no at once), so a small UI delegate
//! (`attach`, macOS) shows them as a native sheet on the window and passes everything else on to
//! wry's delegate (new windows, camera and microphone, file pickers).

use std::collections::BTreeSet;
use std::sync::Mutex;
use tauri::Webview;

/// Tauri's dialog plugin replaces `window.alert` and `window.confirm` in every webview's main frame
/// (its script runs before ours): `confirm` returned a Promise (yes) and `alert` did nothing. Put the
/// page's own back, taken from a moment's same-origin iframe (they're own properties of `window`:
/// `delete` leaves nothing). WebKit then asks the UI delegate.
pub(crate) const NATIVE_DIALOGS_SCRIPT: &str = r#"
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

/// Webviews (labels) whose page waits on one of these dialogs: WebKit can't take a picture of a
/// page blocked on a dialog (snapshot.rs takes the window's pixels instead).
static ASKING: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

fn asking_set() -> std::sync::MutexGuard<'static, BTreeSet<String>> {
    ASKING.lock().unwrap_or_else(|e| e.into_inner())
}

pub(crate) fn asking(label: &str) -> bool {
    asking_set().contains(label)
}

/// Puts the delegate in front of wry's (macOS). `source` names the downloads it saves ("Hubspot").
pub(crate) fn attach(view: &Webview, source: &'static str) {
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let (label, app) = (view.label().to_string(), view.app_handle().clone());
        let _ = view.with_webview(move |wv| {
            // SAFETY: on macOS `inner()` is the WKWebView, and this runs on the main thread.
            let web = unsafe { &*(wv.inner() as *const objc2::runtime::AnyObject) };
            mac::install(web, &label, source, app);
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (view, source);
}

/// Text of a page's dialog: at most this many characters (a page can't fill the screen with it).
const MAX_TEXT: usize = 1000;

fn cut(text: &str) -> String {
    text.chars().take(MAX_TEXT).collect()
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use block2::{Block, RcBlock};
    use objc2::rc::{Retained, Weak};
    use objc2::runtime::{AnyObject, Bool, NSObject, Sel};
    use objc2::{class, define_class, msg_send, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
    use std::cell::RefCell;
    use std::collections::BTreeMap;
    use tauri::AppHandle;

    pub struct Ivars {
        label: String,
        source: &'static str,
        app: AppHandle,
        /// wry's UI delegate (WebKit holds delegates weakly; `PROXIES` keeps this one).
        inner: Retained<AnyObject>,
    }

    define_class!(
        /// Stands in front of wry's UI delegate of one child webview (not a browser tab).
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "ForgorPageDelegate"]
        #[ivars = Ivars]
        pub struct Proxy;

        impl Proxy {
            #[unsafe(method(respondsToSelector:))]
            fn responds(&self, sel: Sel) -> Bool {
                // SAFETY: NSObject's own respondsToSelector: (this class's methods), then wry's.
                let own: Bool = unsafe { msg_send![super(self), respondsToSelector: sel] };
                if own.as_bool() {
                    return own;
                }
                // SAFETY: as above, on wry's delegate.
                unsafe { msg_send![&*self.ivars().inner, respondsToSelector: sel] }
            }

            #[unsafe(method(forwardingTargetForSelector:))]
            fn forward(&self, _sel: Sel) -> *mut AnyObject {
                Retained::as_ptr(&self.ivars().inner) as *mut AnyObject
            }

            #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
            fn alert(&self, web: &AnyObject, message: &NSString, frame: &AnyObject, handler: &Block<dyn Fn()>) {
                let handler = handler.copy();
                sheet(web, &self.ivars().label, &message.to_string(), &frame_host(frame), &["OK"], None, move |_, _| handler.call(()));
            }

            #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
            fn confirm(&self, web: &AnyObject, message: &NSString, frame: &AnyObject, handler: &Block<dyn Fn(Bool)>) {
                let handler = handler.copy();
                sheet(web, &self.ivars().label, &message.to_string(), &frame_host(frame), &["OK", "Cancel"], None, move |ok, _| handler.call((Bool::new(ok),)));
            }

            #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
            fn prompt(&self, web: &AnyObject, message: &NSString, default: Option<&NSString>, frame: &AnyObject, handler: &Block<dyn Fn(*mut NSString)>) {
                let handler = handler.copy();
                let text = default.map(|d| d.to_string()).unwrap_or_default();
                sheet(web, &self.ivars().label, &message.to_string(), &frame_host(frame), &["OK", "Cancel"], Some(&text), move |ok, typed| match (ok, typed) {
                    (true, Some(t)) => {
                        let s = NSString::from_str(&t);
                        handler.call((Retained::as_ptr(&s) as *mut NSString,));
                    }
                    _ => handler.call((std::ptr::null_mut(),)),
                });
            }

            /// WebKit's PDF viewer's download button hands the file over whole; without this the
            /// button did nothing (browser tabs had it already). Saved in Downloads like any download.
            #[unsafe(method(_webView:saveDataToFile:suggestedFilename:mimeType:originatingURL:))]
            fn save_data(&self, _web: &AnyObject, data: &AnyObject, name: &NSString, _mime: Option<&NSString>, url: Option<&AnyObject>) {
                // SAFETY: NSData's bytes/length, copied before returning; NSURL's absoluteString.
                let (bytes, url) = unsafe {
                    let len: usize = msg_send![data, length];
                    let ptr: *const u8 = msg_send![data, bytes];
                    let bytes = if ptr.is_null() || len == 0 { Vec::new() } else { std::slice::from_raw_parts(ptr, len).to_vec() };
                    let url = url
                        .and_then(|u| {
                            let s: Option<Retained<NSString>> = msg_send![u, absoluteString];
                            s.map(|s| s.to_string())
                        })
                        .unwrap_or_default();
                    (bytes, url)
                };
                let ivars = self.ivars();
                crate::downloads::save_data(&ivars.app, ivars.source, None, &name.to_string(), &url, bytes);
            }
        }
    );

    impl Proxy {
        fn new(mtm: MainThreadMarker, label: &str, source: &'static str, app: AppHandle, inner: Retained<AnyObject>) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(Ivars { label: label.to_string(), source, app, inner });
            // SAFETY: NSObject's init.
            unsafe { msg_send![super(this), init] }
        }
    }

    struct Installed {
        web: Weak<AnyObject>,
        proxy: Retained<Proxy>,
    }

    thread_local! {
        /// Main thread only: each webview's proxy, by label (WebKit holds delegates weakly).
        static PROXIES: RefCell<BTreeMap<String, Installed>> = const { RefCell::new(BTreeMap::new()) };
    }

    pub fn install(web: &AnyObject, label: &str, source: &'static str, app: AppHandle) {
        let Some(mtm) = MainThreadMarker::new() else { return };
        // SAFETY: WKWebView's public UIDelegate property; the proxy answers everything it doesn't
        // handle with wry's delegate and lives as long as the webview (`PROXIES`).
        unsafe {
            let inner: Option<Retained<AnyObject>> = msg_send![web, UIDelegate];
            let Some(inner) = inner else { return };
            let proxy = Proxy::new(mtm, label, source, app, inner);
            let () = msg_send![web, setUIDelegate: &*proxy];
            PROXIES.with(|p| {
                let mut p = p.borrow_mut();
                // A webview made again under the same label: the old one is gone (or closing), so is its proxy's use.
                // Others whose webview is gone are dropped too.
                p.retain(|_, i| i.web.load().is_some());
                if let Some(old) = p.remove(label) {
                    if let Some(old_web) = old.web.load() {
                        if !std::ptr::eq(Retained::as_ptr(&old_web), web) {
                            let () = msg_send![&*old_web, setUIDelegate: &*old.proxy.ivars().inner];
                        }
                    }
                }
                p.insert(label.to_string(), Installed { web: Weak::from(web), proxy });
            });
        }
    }

    fn frame_host(frame: &AnyObject) -> String {
        // SAFETY: WKFrameInfo's securityOrigin and WKSecurityOrigin's host (public).
        unsafe {
            let origin: Option<Retained<AnyObject>> = msg_send![frame, securityOrigin];
            origin
                .and_then(|o| {
                    let host: Option<Retained<NSString>> = msg_send![&*o, host];
                    host.map(|h| h.to_string())
                })
                .unwrap_or_default()
        }
    }

    const FIRST_BUTTON: isize = 1000;

    /// A sheet on the webview's window with the page's text; `done(ok, typed text)` runs once, always
    /// (WebKit insists its handler is called). A page that isn't on screen (parked: another tab in front),
    /// or a window that already shows a sheet, gets the default answer (no) at once.
    fn sheet(web: &AnyObject, label: &str, message: &str, host: &str, buttons: &[&str], field: Option<&str>, done: impl FnOnce(bool, Option<String>) + 'static) {
        let Some(mtm) = MainThreadMarker::new() else { return done(false, None) };
        let _ = mtm;
        // SAFETY: NSView/NSWindow/NSAlert/NSTextField public API, on the main thread.
        unsafe {
            let hidden: Bool = msg_send![web, isHiddenOrHasHiddenAncestor];
            let window: *mut AnyObject = msg_send![web, window];
            if hidden.as_bool() || window.is_null() {
                return done(false, None);
            }
            let attached: *mut AnyObject = msg_send![&*window, attachedSheet];
            if !attached.is_null() {
                return done(false, None);
            }
            let alert: Retained<AnyObject> = msg_send![class!(NSAlert), new];
            let text = NSString::from_str(&cut(message));
            let from = NSString::from_str(&if host.is_empty() { String::new() } else { format!("From {host}") });
            let () = msg_send![&*alert, setMessageText: &*text];
            let () = msg_send![&*alert, setInformativeText: &*from];
            for b in buttons {
                let title = NSString::from_str(b);
                let _: *mut AnyObject = msg_send![&*alert, addButtonWithTitle: &*title];
            }
            let input: Option<Retained<AnyObject>> = field.map(|f| {
                let value = NSString::from_str(&cut(f));
                let input: Retained<AnyObject> = msg_send![class!(NSTextField), textFieldWithString: &*value];
                let () = msg_send![&*input, setFrame: NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(300.0, 24.0))];
                let () = msg_send![&*alert, setAccessoryView: &*input];
                input
            });
            if let Some(input) = &input {
                let sheet_window: *mut AnyObject = msg_send![&*alert, window];
                if !sheet_window.is_null() {
                    let () = msg_send![&*sheet_window, setInitialFirstResponder: &**input];
                }
            }
            asking_set().insert(label.to_string());
            let label = label.to_string();
            let done = RefCell::new(Some(done));
            let answered = RcBlock::new(move |response: isize| {
                asking_set().remove(&label);
                let typed = input.as_ref().map(|i| {
                    let s: Retained<NSString> = msg_send![&**i, stringValue];
                    s.to_string()
                });
                if let Some(done) = done.borrow_mut().take() {
                    done(response == FIRST_BUTTON, typed);
                }
            });
            let () = msg_send![&*alert, beginSheetModalForWindow: &*window, completionHandler: &*answered];
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_cannot_fill_the_screen() {
        assert_eq!(cut(&"x".repeat(5000)).chars().count(), MAX_TEXT);
        assert_eq!(cut("Delete?"), "Delete?");
    }

    #[test]
    fn the_script_puts_back_alert_and_confirm_in_the_top_frame_only() {
        assert!(NATIVE_DIALOGS_SCRIPT.contains("window.top !== window"));
        assert!(NATIVE_DIALOGS_SCRIPT.contains(r#"["alert", "confirm"]"#));
    }
}
