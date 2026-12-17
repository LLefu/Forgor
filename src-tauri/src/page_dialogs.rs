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
//!
//! The HubSpot tab gets more (`attach_extras`): "Leave this page?" (beforeunload) and HTTP
//! sign-in (Basic/Digest) as native sheets too, and its load errors reported, so the page can
//! show an error page instead of a blank tab. The sign-in and the errors are navigation-delegate
//! messages, so that webview also gets a proxy in front of wry's navigation delegate (wry's has
//! neither). The password only ever lives in the sheet's field and WebKit's credential: it never
//! passes through Forgor's page (where plugins run), is never written anywhere and never logged.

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
        let _ = crate::windows::with_webview(&view, move |wv| {
            // SAFETY: on macOS `inner()` is the WKWebView, and this runs on the main thread.
            let web = unsafe { &*(wv.inner() as *const objc2::runtime::AnyObject) };
            mac::install(web, &label, source, app);
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (view, source);
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
/// Why a page didn't load (the HubSpot tab's error page).
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LoadError {
    pub url: String,
    pub host: String,
    pub code: i64,
    pub domain: String,
    pub message: String,
    /// The site's certificate isn't trusted (shown, never opened anyway here).
    pub certificate: bool,
}

/// What a webview's pages get beyond alert/confirm/prompt (only the HubSpot tab, so far).
#[derive(Clone, Copy, Default)]
pub(crate) struct Extras {
    /// "Leave this page?" (beforeunload) as a sheet: Leave / Stay.
    pub leave: bool,
    /// A password-protected site (HTTP Basic/Digest) asks for a user name and password in a sheet.
    pub sign_in: bool,
    /// A page that didn't load is told here (the page shows its error page).
    pub load_failed: Option<fn(&tauri::AppHandle, LoadError)>,
}

/// Gives a webview the extras (macOS), after `attach`.
pub(crate) fn attach_extras(view: &Webview, extras: Extras) {
    #[cfg(target_os = "macos")]
    {
        let label = view.label().to_string();
        let _ = crate::windows::with_webview(&view, move |wv| {
            // SAFETY: on macOS `inner()` is the WKWebView, and this runs on the main thread.
            let web = unsafe { &*(wv.inner() as *const objc2::runtime::AnyObject) };
            mac::install_extras(web, &label, extras);
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (view, extras);
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
/// How long a "Leave this page?" or a sign-in waits for its webview to be on screen (another
/// tab in front, a Forgor menu covering it for a moment) and for the window's other sheet to go.
const WAIT_SHOWN: std::time::Duration = std::time::Duration::from_secs(3);
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
/// A second sign-in for the same site while the first sheet is still up waits this long for it.
const WAIT_SHEET: std::time::Duration = std::time::Duration::from_secs(120);

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
/// The sign-in sheet's text: who asks, what it says, and whether the last try was wrong.
fn sign_in_text(host: &str, realm: &str, failed: bool, secure: bool) -> (String, String) {
    let mut lines = Vec::new();
    if failed {
        lines.push("The user name or password wasn't right. Try again.".to_string());
    }
    let realm: String = realm.trim().chars().take(200).collect();
    if !realm.is_empty() {
        lines.push(format!("The site says: “{realm}”"));
    }
    if !secure {
        lines.push("This site doesn't use a secure connection: the password is sent readable.".to_string());
    }
    (format!("Sign in to {host}"), lines.join("\n"))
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
    use objc2::{class, define_class, msg_send, sel, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_foundation::{NSError, NSPoint, NSRect, NSSize, NSString};
    use std::cell::{Cell, RefCell};
    use std::collections::BTreeMap;
    use std::time::Instant;
    use tauri::AppHandle;

    pub struct Ivars {
        label: String,
        source: &'static str,
        app: AppHandle,
        /// wry's UI delegate (WebKit holds delegates weakly; `PROXIES` keeps this one).
        inner: Retained<AnyObject>,
        /// "Leave this page?" is asked (`Extras::leave`).
        leave: Cell<bool>,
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
                // Without the extra, WebKit leaves the page as before (wry has no such method).
                if sel == sel!(_webView:runBeforeUnloadConfirmPanelWithMessage:initiatedByFrame:completionHandler:) && !self.ivars().leave.get() {
                    // SAFETY: wry's delegate's respondsToSelector:.
                    return unsafe { msg_send![&*self.ivars().inner, respondsToSelector: sel] };
                }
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
                let Some(window) = free_window(web) else { return handler.call(()) };
                let alert = new_alert(&message.to_string(), &from_line(&frame_host(frame)), &["OK"]);
                show(&window, &alert, &self.ivars().label, move |_| handler.call(()));
            }

            #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
            fn confirm(&self, web: &AnyObject, message: &NSString, frame: &AnyObject, handler: &Block<dyn Fn(Bool)>) {
                let handler = handler.copy();
                let Some(window) = free_window(web) else { return handler.call((Bool::NO,)) };
                let alert = new_alert(&message.to_string(), &from_line(&frame_host(frame)), &["OK", "Cancel"]);
                show(&window, &alert, &self.ivars().label, move |ok| handler.call((Bool::new(ok),)));
            }

            #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
            fn prompt(&self, web: &AnyObject, message: &NSString, default: Option<&NSString>, frame: &AnyObject, handler: &Block<dyn Fn(*mut NSString)>) {
                let handler = handler.copy();
                let Some(window) = free_window(web) else { return handler.call((std::ptr::null_mut(),)) };
                let alert = new_alert(&message.to_string(), &from_line(&frame_host(frame)), &["OK", "Cancel"]);
                let text = default.map(|d| d.to_string()).unwrap_or_default();
                let input = text_field(class!(NSTextField), &cut(&text), "", 300.0, 0.0);
                // SAFETY: NSAlert's public accessoryView / window.
                unsafe {
                    let () = msg_send![&*alert, setAccessoryView: &*input];
                    first_responder(&alert, &input);
                }
                show(&window, &alert, &self.ivars().label, move |ok| {
                    if ok {
                        let s = string_value(&input);
                        let s = NSString::from_str(&s);
                        handler.call((Retained::as_ptr(&s) as *mut NSString,));
                    } else {
                        handler.call((std::ptr::null_mut(),));
                    }
                });
            }

            /// A page with unsaved changes (beforeunload) asks before it's left: reloading, going
            /// back, or any of Forgor's own loads in this tab (`loadRequest:`, `reload`). WebKit
            /// only asks when the page was interacted with (typed into, clicked).
            #[unsafe(method(_webView:runBeforeUnloadConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
            fn leave(&self, web: &AnyObject, _message: Option<&NSString>, frame: &AnyObject, handler: &Block<dyn Fn(Bool)>) {
                let handler = handler.copy();
                let ivars = self.ivars();
                let (label, host) = (ivars.label.clone(), frame_host(frame));
                let Some(web) = retain(web) else { return handler.call((Bool::NO,)) };
                let until = Instant::now() + WAIT_SHOWN;
                when_free(ivars.app.clone(), web, until, until, move |window| {
                    // Not on screen (or another sheet up) for a while: stay. Nobody is looking, and
                    // leaving would lose the page's changes without a word; the person finds the
                    // page as they left it.
                    let Some(window) = window else { return handler.call((Bool::NO,)) };
                    // Browsers don't show the page's own text here (it was used to scare people).
                    let alert = new_alert("Leave this page?", &format!("Changes you made may not be saved.{}", from_suffix(&host)), &["Leave", "Stay"]);
                    escape_is_last_button(&alert);
                    show(&window, &alert, &label, move |ok| handler.call((Bool::new(ok),)));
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
            let this = Self::alloc(mtm).set_ivars(Ivars { label: label.to_string(), source, app, inner, leave: Cell::new(false) });
            // SAFETY: NSObject's init.
            unsafe { msg_send![super(this), init] }
        }
    }

    pub struct NavIvars {
        label: String,
        app: AppHandle,
        /// wry's navigation delegate, held strongly (a weak one came back empty in browser tabs,
        /// and a message forwarded to nothing ended the app).
        inner: Retained<AnyObject>,
        extras: Extras,
    }

    define_class!(
        /// Stands in front of wry's navigation delegate (the HubSpot tab): HTTP sign-in and load
        /// errors, which wry's delegate doesn't handle. Everything else goes on to wry's (its
        /// navigation rules, new windows, downloads, page loads).
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "ForgorPageNavigationDelegate"]
        #[ivars = NavIvars]
        pub struct NavProxy;

        impl NavProxy {
            #[unsafe(method(respondsToSelector:))]
            fn responds(&self, sel: Sel) -> Bool {
                let extras = self.ivars().extras;
                let off = (sel == sel!(webView:didReceiveAuthenticationChallenge:completionHandler:) && !extras.sign_in)
                    || (sel == sel!(webView:didFailProvisionalNavigation:withError:) && extras.load_failed.is_none());
                if !off {
                    // SAFETY: NSObject's own respondsToSelector: (this class's methods).
                    let own: Bool = unsafe { msg_send![super(self), respondsToSelector: sel] };
                    if own.as_bool() {
                        return own;
                    }
                }
                // SAFETY: wry's delegate's respondsToSelector:.
                unsafe { msg_send![&*self.ivars().inner, respondsToSelector: sel] }
            }

            #[unsafe(method(forwardingTargetForSelector:))]
            fn forward(&self, _sel: Sel) -> *mut AnyObject {
                Retained::as_ptr(&self.ivars().inner) as *mut AnyObject
            }

            #[unsafe(method(webView:didReceiveAuthenticationChallenge:completionHandler:))]
            fn challenge(&self, web: &AnyObject, challenge: &AnyObject, handler: &Block<dyn Fn(isize, *mut AnyObject)>) {
                let handler = handler.copy();
                // SAFETY: NSURLAuthenticationChallenge's public protectionSpace.
                let space: Option<Retained<AnyObject>> = unsafe { msg_send![challenge, protectionSpace] };
                let method = space.as_deref().map(|s| string(s, "authenticationMethod")).unwrap_or_default();
                // Server trust (certificates) and client certificates: WebKit's own handling, unchanged.
                if !matches!(method.as_str(), "NSURLAuthenticationMethodHTTPBasic" | "NSURLAuthenticationMethodHTTPDigest") {
                    return handler.call((PERFORM_DEFAULT, std::ptr::null_mut()));
                }
                let (Some(web), Some(challenge)) = (retain(web), retain(challenge)) else { return handler.call((PERFORM_DEFAULT, std::ptr::null_mut())) };
                let ivars = self.ivars();
                let label = ivars.label.clone();
                let now = Instant::now();
                when_free(ivars.app.clone(), web, now + WAIT_SHOWN, now + WAIT_SHEET, move |window| {
                    // Not on screen: the site's own "401" page (Reload asks again).
                    let Some(window) = window else { return handler.call((PERFORM_DEFAULT, std::ptr::null_mut())) };
                    sign_in(&window, &challenge, &label, handler);
                });
            }

            #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
            fn failed(&self, _web: &AnyObject, _navigation: Option<&AnyObject>, error: &NSError) {
                let Some(told) = self.ivars().extras.load_failed else { return };
                let domain = error.domain().to_string();
                let code = error.code() as i64;
                if !crate::browser_page::shows_error(&domain, code) {
                    return;
                }
                let url = crate::browser_page::failing_url(error);
                let host = crate::browser_page::host_of(&url);
                let certificate = crate::browser_page::is_certificate(&domain, code);
                told(&self.ivars().app, LoadError { host, code, certificate, message: error.localizedDescription().to_string(), domain, url });
            }
        }
    );

    impl NavProxy {
        fn new(mtm: MainThreadMarker, label: &str, app: AppHandle, inner: Retained<AnyObject>, extras: Extras) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(NavIvars { label: label.to_string(), app, inner, extras });
            // SAFETY: NSObject's init.
            unsafe { msg_send![super(this), init] }
        }
    }

    /// NSURLSessionAuthChallengeDisposition.
    const USE_CREDENTIAL: isize = 0;
    const PERFORM_DEFAULT: isize = 1;
    /// NSURLCredentialPersistenceForSession: WebKit keeps it in memory until Forgor quits, so the
    /// site's other requests don't ask again; never on disk (Permanent would be the keychain).
    const FOR_SESSION: usize = 1;

    struct Installed {
        web: Weak<AnyObject>,
        proxy: Retained<Proxy>,
        nav: Option<Retained<NavProxy>>,
    }

    thread_local! {
        /// Main thread only: each webview's proxies, by label (WebKit holds delegates weakly).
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
                            if let Some(nav) = &old.nav {
                                let () = msg_send![&*old_web, setNavigationDelegate: &*nav.ivars().inner];
                            }
                        }
                    }
                }
                p.insert(label.to_string(), Installed { web: Weak::from(web), proxy, nav: None });
            });
        }
    }

    /// After `install`: the extras, and for sign-in / errors a proxy in front of wry's navigation delegate.
    pub fn install_extras(web: &AnyObject, label: &str, extras: Extras) {
        let Some(mtm) = MainThreadMarker::new() else { return };
        PROXIES.with(|p| {
            let mut p = p.borrow_mut();
            let Some(installed) = p.get_mut(label) else { return };
            if !installed.web.load().is_some_and(|w| std::ptr::eq(Retained::as_ptr(&w), web)) {
                return;
            }
            if installed.proxy.ivars().leave.replace(extras.leave) != extras.leave {
                // WebKit reads which methods a delegate has when it's set: set it again so it sees
                // the "Leave this page?" one (via wry's for a moment: setting the same object twice
                // might be skipped). Main thread, so nothing reaches the delegate in between.
                // SAFETY: WKWebView's public UIDelegate setter, with wry's delegate and the proxy.
                unsafe {
                    let () = msg_send![web, setUIDelegate: &*installed.proxy.ivars().inner];
                    let () = msg_send![web, setUIDelegate: &*installed.proxy];
                }
            }
            if installed.nav.is_some() || !(extras.sign_in || extras.load_failed.is_some()) {
                return;
            }
            // SAFETY: WKWebView's public navigationDelegate property; the proxy holds wry's strongly.
            unsafe {
                let inner: Option<Retained<AnyObject>> = msg_send![web, navigationDelegate];
                let Some(inner) = inner else { return };
                let nav = NavProxy::new(mtm, label, installed.proxy.ivars().app.clone(), inner, extras);
                let () = msg_send![web, setNavigationDelegate: &*nav];
                installed.nav = Some(nav);
            }
        });
    }

    fn retain(obj: &AnyObject) -> Option<Retained<AnyObject>> {
        // SAFETY: retaining an Objective-C object we were handed (kept past this call).
        unsafe { Retained::retain(obj as *const AnyObject as *mut AnyObject) }
    }

    fn string(obj: &AnyObject, sel: &str) -> String {
        // SAFETY: only called with getters that return an NSString or nil.
        let s: Option<Retained<NSString>> = unsafe {
            match sel {
                "host" => msg_send![obj, host],
                "authenticationMethod" => msg_send![obj, authenticationMethod],
                "realm" => msg_send![obj, realm],
                "user" => msg_send![obj, user],
                _ => None,
            }
        };
        s.map(|s| s.to_string()).unwrap_or_default()
    }

    fn frame_host(frame: &AnyObject) -> String {
        // SAFETY: WKFrameInfo's public securityOrigin.
        let origin: Option<Retained<AnyObject>> = unsafe { msg_send![frame, securityOrigin] };
        origin.map(|o| string(&o, "host")).unwrap_or_default()
    }

    fn from_line(host: &str) -> String {
        if host.is_empty() { String::new() } else { format!("From {host}") }
    }

    fn from_suffix(host: &str) -> String {
        if host.is_empty() { String::new() } else { format!("\nFrom {host}") }
    }

    /// The webview's window when the page may ask now: on screen (not parked behind another tab)
    /// and with no other sheet up. Otherwise `None`: the page gets the default answer.
    fn free_window(web: &AnyObject) -> Option<Retained<AnyObject>> {
        // SAFETY: NSView/NSWindow public API, on the main thread.
        unsafe {
            let hidden: Bool = msg_send![web, isHiddenOrHasHiddenAncestor];
            let window: Option<Retained<AnyObject>> = msg_send![web, window];
            let window = window.filter(|_| !hidden.as_bool())?;
            let attached: *mut AnyObject = msg_send![&*window, attachedSheet];
            attached.is_null().then_some(window)
        }
    }

    /// Calls `go(Some(window))` on the main thread once the webview is on screen and its window has
    /// no other sheet, or `go(None)` once it was hidden past `shown_by` or the other sheet stayed
    /// past `sheet_by`. Always calls `go` exactly once (it holds a WebKit completion handler).
    fn when_free(app: AppHandle, web: Retained<AnyObject>, shown_by: Instant, sheet_by: Instant, go: impl FnOnce(Option<Retained<AnyObject>>) + 'static) {
        struct Wait {
            app: AppHandle,
            web: Retained<AnyObject>,
            shown_by: Instant,
            sheet_by: Instant,
            go: Box<dyn FnOnce(Option<Retained<AnyObject>>)>,
        }
        fn step(w: Wait) {
            // SAFETY: NSView/NSWindow public API, on the main thread.
            let (hidden, sheet) = unsafe {
                let hidden: Bool = msg_send![&*w.web, isHiddenOrHasHiddenAncestor];
                let window: Option<Retained<AnyObject>> = msg_send![&*w.web, window];
                let sheet = window.as_ref().is_some_and(|win| {
                    let attached: *mut AnyObject = msg_send![&**win, attachedSheet];
                    !attached.is_null()
                });
                (hidden.as_bool() || window.is_none(), sheet)
            };
            let now = Instant::now();
            if !hidden && !sheet {
                return (w.go)(free_window(&w.web));
            }
            if (hidden && now >= w.shown_by) || (sheet && now >= w.sheet_by) {
                return (w.go)(None);
            }
            // Looks again in 100 ms. If the app can't run it (quitting), the handler still gets its answer.
            struct Send(Wait);
            // SAFETY: only ever touched on the main thread (handed straight back to it).
            unsafe impl std::marker::Send for Send {}
            let app = w.app.clone();
            let boxed = Send(w);
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(100));
                let slot = std::sync::Arc::new(std::sync::Mutex::new(Some(boxed)));
                let again = slot.clone();
                let ran = app.run_on_main_thread(move || {
                    // The whole wrapper moves in (a field alone would be captured without its Send).
                    if let Some(boxed) = again.lock().unwrap_or_else(|e| e.into_inner()).take() {
                        let boxed = boxed;
                        step(boxed.0);
                    }
                });
                if ran.is_err() {
                    // Not on the main thread: can't touch the objects. Leaking beats calling WebKit off-thread.
                    std::mem::forget(slot);
                }
            });
        }
        step(Wait { app, web, shown_by, sheet_by, go: Box::new(go) });
    }

    fn new_alert(message: &str, info: &str, buttons: &[&str]) -> Retained<AnyObject> {
        // SAFETY: NSAlert's public API, on the main thread.
        unsafe {
            let alert: Retained<AnyObject> = msg_send![class!(NSAlert), new];
            let text = NSString::from_str(&cut(message));
            let info = NSString::from_str(&cut(info));
            let () = msg_send![&*alert, setMessageText: &*text];
            let () = msg_send![&*alert, setInformativeText: &*info];
            for b in buttons {
                let title = NSString::from_str(b);
                let _: *mut AnyObject = msg_send![&*alert, addButtonWithTitle: &*title];
            }
            alert
        }
    }

    /// Esc presses the alert's last button (Stay, Cancel).
    fn escape_is_last_button(alert: &AnyObject) {
        // SAFETY: NSAlert's buttons (an NSArray of NSButton) and NSButton's keyEquivalent.
        unsafe {
            let buttons: Retained<AnyObject> = msg_send![alert, buttons];
            let count: usize = msg_send![&*buttons, count];
            if count < 2 {
                return;
            }
            let last: Retained<AnyObject> = msg_send![&*buttons, objectAtIndex: count - 1];
            let esc = NSString::from_str("\u{1b}");
            let () = msg_send![&*last, setKeyEquivalent: &*esc];
        }
    }

    fn text_field(class: &objc2::runtime::AnyClass, value: &str, placeholder: &str, width: f64, y: f64) -> Retained<AnyObject> {
        // SAFETY: NSTextField / NSSecureTextField public API, on the main thread.
        unsafe {
            let field: Retained<AnyObject> = msg_send![class, new];
            let value = NSString::from_str(value);
            let () = msg_send![&*field, setStringValue: &*value];
            if !placeholder.is_empty() {
                let placeholder = NSString::from_str(placeholder);
                let () = msg_send![&*field, setPlaceholderString: &*placeholder];
            }
            let () = msg_send![&*field, setFrame: NSRect::new(NSPoint::new(0.0, y), NSSize::new(width, 24.0))];
            field
        }
    }

    fn string_value(field: &AnyObject) -> String {
        // SAFETY: NSControl's stringValue.
        let s: Retained<NSString> = unsafe { msg_send![field, stringValue] };
        s.to_string()
    }

    /// The field that has the keys when the sheet opens.
    ///
    /// # Safety
    /// Main thread; `alert` an NSAlert, `field` a view inside its accessory view.
    unsafe fn first_responder(alert: &AnyObject, field: &AnyObject) {
        let window: *mut AnyObject = msg_send![alert, window];
        if !window.is_null() {
            let () = msg_send![&*window, setInitialFirstResponder: field];
        }
    }

    const FIRST_BUTTON: isize = 1000;

    /// Shows `alert` as a sheet on `window`; `done(first button)` runs once, always (WebKit insists
    /// its handler is called). While it shows, snapshot.rs takes the window's pixels (`asking`).
    fn show(window: &AnyObject, alert: &AnyObject, label: &str, done: impl FnOnce(bool) + 'static) {
        asking_set().insert(label.to_string());
        let label = label.to_string();
        let done = RefCell::new(Some(done));
        let answered = RcBlock::new(move |response: isize| {
            asking_set().remove(&label);
            if let Some(done) = done.borrow_mut().take() {
                done(response == FIRST_BUTTON);
            }
        });
        // SAFETY: NSAlert's public beginSheetModalForWindow:completionHandler:, on the main thread.
        unsafe {
            let () = msg_send![alert, beginSheetModalForWindow: window, completionHandler: &*answered];
        }
    }

    /// A password-protected site: a sheet with the user name and password (the password field is
    /// an NSSecureTextField). The password goes from that field into WebKit's credential, nowhere else.
    fn sign_in(window: &AnyObject, challenge: &AnyObject, label: &str, handler: RcBlock<dyn Fn(isize, *mut AnyObject)>) {
        // SAFETY: NSURLAuthenticationChallenge / NSURLProtectionSpace / NSURLCredential public API.
        let (host, realm, failed, secure, user) = unsafe {
            let space: Option<Retained<AnyObject>> = msg_send![challenge, protectionSpace];
            let Some(space) = space else { return handler.call((PERFORM_DEFAULT, std::ptr::null_mut())) };
            let failures: isize = msg_send![challenge, previousFailureCount];
            let secure: Bool = msg_send![&*space, receivesCredentialSecurely];
            let proposed: Option<Retained<AnyObject>> = msg_send![challenge, proposedCredential];
            // Only the user name of the last try comes back into the sheet, never its password.
            let user = if failures > 0 { proposed.as_deref().map(|c| string(c, "user")).unwrap_or_default() } else { String::new() };
            (string(&space, "host"), string(&space, "realm"), failures > 0, secure.as_bool(), user)
        };
        let (title, info) = sign_in_text(&host, &realm, failed, secure);
        let alert = new_alert(&title, &info, &["Sign in", "Cancel"]);
        let user_field = text_field(class!(NSTextField), &cut(&user), "User name", 300.0, 32.0);
        let password_field = text_field(class!(NSSecureTextField), "", "Password", 300.0, 0.0);
        // SAFETY: NSView / NSAlert public API, on the main thread.
        unsafe {
            let fields: Retained<AnyObject> = msg_send![class!(NSView), new];
            let () = msg_send![&*fields, setFrame: NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(300.0, 56.0))];
            let () = msg_send![&*fields, addSubview: &*user_field];
            let () = msg_send![&*fields, addSubview: &*password_field];
            let () = msg_send![&*user_field, setNextKeyView: &*password_field];
            let () = msg_send![&*password_field, setNextKeyView: &*user_field];
            let () = msg_send![&*alert, setAccessoryView: &*fields];
            first_responder(&alert, if user.is_empty() { &user_field } else { &password_field });
        }
        show(window, &alert, label, move |ok| {
            if !ok {
                // Cancel: the site's own "401" page, as in browsers.
                return handler.call((PERFORM_DEFAULT, std::ptr::null_mut()));
            }
            let user = NSString::from_str(&string_value(&user_field));
            // SAFETY: NSControl's stringValue (an NSString handed straight to the credential).
            let password: Retained<NSString> = unsafe { msg_send![&*password_field, stringValue] };
            // SAFETY: NSURLCredential's public constructor.
            let credential: Retained<AnyObject> = unsafe { msg_send![class!(NSURLCredential), credentialWithUser: &*user, password: &*password, persistence: FOR_SESSION] };
            // The field forgets it (the sheet's window may outlive this for a moment).
            let empty = NSString::from_str("");
            // SAFETY: NSControl's setStringValue:.
            unsafe {
                let () = msg_send![&*password_field, setStringValue: &*empty];
            }
            handler.call((USE_CREDENTIAL, Retained::as_ptr(&credential) as *mut AnyObject));
        });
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
    fn the_sign_in_sheet_says_who_asks_and_when_the_last_try_was_wrong() {
        let (title, info) = sign_in_text("staging.acme.com", "Staging", false, true);
        assert_eq!(title, "Sign in to staging.acme.com");
        assert_eq!(info, "The site says: “Staging”");
        let (_, info) = sign_in_text("staging.acme.com", "", true, false);
        assert!(info.starts_with("The user name or password wasn't right."), "{info}");
        assert!(info.contains("sent readable"), "{info}");
        // A site can't fill the sheet with its realm.
        let (_, info) = sign_in_text("x", &"r".repeat(5000), false, true);
        assert!(info.chars().count() < 250);
    }

    #[test]
    fn the_script_puts_back_alert_and_confirm_in_the_top_frame_only() {
        assert!(NATIVE_DIALOGS_SCRIPT.contains("window.top !== window"));
        assert!(NATIVE_DIALOGS_SCRIPT.contains(r#"["alert", "confirm"]"#));
    }
}
