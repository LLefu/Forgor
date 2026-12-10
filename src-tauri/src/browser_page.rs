//! What a browser tab's page asks of the person, and what the webview reports
//! that the watcher can't read (browser_view.rs does the rest).
//!
//! wry's WebKit delegates don't implement page dialogs (`alert`, `confirm`,
//! `prompt`, leaving a page with unsaved changes), HTTP sign-in, load errors or
//! certificate trust, and grant every camera/microphone request. On macOS each
//! tab therefore gets a **proxy** in front of wry's own delegates: it answers
//! those itself and passes every other message on to wry's
//! (`respondsToSelector:` / `forwardingTargetForSelector:`), so wry's
//! navigation rules, pop-ups and downloads keep working.
//!
//! A question becomes an `ask` event for the main page, which shows Forgor's
//! own dialog (or the permission bar) and answers through `browser_view_answer`.
//! WebKit's completion handlers wait here (main thread) until then; a handler
//! must **always** be called (WebKit raises an Objective-C exception for one
//! dropped uncalled, which ends the app), so a closed tab's questions get their
//! default answers (`forget_tab`).
//!
//! Browser tabs keep their cookies and site data in a store of their own
//! (`STORE`, macOS 14+), apart from the Slack, Gmail, Calendar and HubSpot tabs:
//! clearing browsing data must not sign the person out there. Private tabs use
//! a store that's never written to disk (`incognito`).
use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Webview};

/// The browser tabs' own website data store (any fixed id; wry hands it to WebKit).
pub(crate) const STORE: [u8; 16] = [0x46, 0x6f, 0x72, 0x67, 0x6f, 0x72, 0x42, 0x72, 0x6f, 0x77, 0x73, 0x65, 0x72, 0x01, 0x00, 0x01];

/// At most this many questions wait per tab; more get their default answer.
const MAX_WAITING: usize = 4;
/// Page text is cut to this many characters.
const MAX_TEXT: usize = 2000;

static APP: OnceLock<AppHandle> = OnceLock::new();
static NEXT: AtomicU64 = AtomicU64::new(1);

/// A question waiting for the person.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Ask {
    pub id: u64,
    pub tab: String,
    /// alert | confirm | prompt | leave | auth | camera | microphone | camera-microphone
    pub kind: String,
    /// The site asking.
    pub host: String,
    pub message: String,
    /// prompt: its default text; auth: the realm.
    pub text: String,
    /// auth: the previous user name and password were refused.
    pub failed: bool,
}

/// Why a page didn't load.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PageError {
    pub url: String,
    pub host: String,
    pub code: i64,
    pub domain: String,
    pub message: String,
    /// The site's certificate isn't trusted (expired, self-signed, wrong name…): it can be
    /// opened anyway (`browser_view_trust`).
    pub certificate: bool,
}

/// Every waiting question (any thread may list them; the handlers live on the main thread).
static ASKS: Mutex<BTreeMap<u64, Ask>> = Mutex::new(BTreeMap::new());
/// Tabs whose page may show no more dialogs (the person said so).
static MUTED: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
/// (tab, host) pairs that just failed on their certificate: only those may be trusted.
static CERT_FAILED: Mutex<BTreeSet<(String, String)>> = Mutex::new(BTreeSet::new());
/// Hosts whose certificate the person chose to accept (until Forgor quits).
static TRUSTED: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
/// Tabs Forgor asked to close (`try_close`): WebKit's `webViewDidClose:` for one of them
/// means the page agreed (a page's own `window.close()` isn't acted on).
static CLOSING: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
/// Tabs that showed an error (so a new load clears it).
static ERRORED: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn cut(text: &str) -> String {
    text.chars().take(MAX_TEXT).collect()
}

pub(crate) fn waiting() -> Vec<Ask> {
    lock(&ASKS).values().cloned().collect()
}

fn is_dialog(kind: &str) -> bool {
    matches!(kind, "alert" | "confirm" | "prompt" | "leave")
}

/// A new question: `None` when it must get its default answer right away.
fn new_ask(tab: &str, kind: &str, host: String, message: &str, text: &str, failed: bool) -> Option<Ask> {
    if is_dialog(kind) && lock(&MUTED).contains(tab) {
        return None;
    }
    let mut asks = lock(&ASKS);
    if asks.values().filter(|a| a.tab == tab).count() >= MAX_WAITING {
        return None;
    }
    let ask = Ask { id: NEXT.fetch_add(1, Ordering::Relaxed), tab: tab.into(), kind: kind.into(), host, message: cut(message), text: cut(text), failed };
    asks.insert(ask.id, ask.clone());
    Some(ask)
}

fn page_failed(tab: &str, error: PageError) {
    if error.certificate {
        lock(&CERT_FAILED).insert((tab.to_string(), error.host.clone()));
    }
    lock(&ERRORED).insert(tab.to_string());
    if let Some(app) = APP.get() {
        crate::browser_view::emit_error(app, tab, Some(error));
    }
}

fn page_started(tab: &str) {
    if lock(&ERRORED).remove(tab) {
        if let Some(app) = APP.get() {
            crate::browser_view::emit_error(app, tab, None);
        }
    }
}

/// Which load errors are worth a page: not a load that was stopped or replaced
/// (-999), turned into a download or refused by Forgor's own rules (WebKit 102), or
/// handled by a plug-in (204).
fn shows_error(domain: &str, code: i64) -> bool {
    !matches!((domain, code), ("NSURLErrorDomain", -999) | ("WebKitErrorDomain", 102) | ("WebKitErrorDomain", 204))
}

/// NSURLErrorServerCertificateHasBadDate … NotYetValid: a certificate the person may accept.
fn is_certificate(domain: &str, code: i64) -> bool {
    domain == "NSURLErrorDomain" && (-1204..=-1201).contains(&code)
}

fn host_of(url: &str) -> String {
    url::Url::parse(url).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_default()
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use block2::{Block, RcBlock};
    use objc2::encode::{Encoding, RefEncode};
    use objc2::rc::{Retained, Weak};
    use objc2::runtime::{AnyObject, Bool, NSObject, Sel};
    use objc2::{class, define_class, msg_send, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_foundation::{NSArray, NSError, NSString, NSUUID};
    use std::cell::RefCell;

    /// `SecTrustRef` (only passed along).
    #[repr(C)]
    pub struct SecTrust {
        _private: [u8; 0],
    }
    // SAFETY: matches the type's Objective-C encoding `^{__SecTrust=}`.
    unsafe impl RefEncode for SecTrust {
        const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("__SecTrust", &[]));
    }

    #[link(name = "Security", kind = "framework")]
    extern "C" {
        fn SecTrustCopyExceptions(trust: *mut SecTrust) -> *const std::ffi::c_void;
        fn SecTrustSetExceptions(trust: *mut SecTrust, exceptions: *const std::ffi::c_void) -> bool;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(cf: *const std::ffi::c_void);
    }

    /// A WebKit completion handler waiting for the person.
    pub enum Handler {
        Alert(RcBlock<dyn Fn()>),
        Confirm(RcBlock<dyn Fn(Bool)>),
        /// beforeunload: true = leave the page.
        Leave(RcBlock<dyn Fn(Bool)>),
        Prompt(RcBlock<dyn Fn(*mut NSString)>),
        /// (NSURLSessionAuthChallengeDisposition, NSURLCredential?)
        Auth(RcBlock<dyn Fn(isize, *mut AnyObject)>),
        /// WKPermissionDecision: 1 grant, 2 deny.
        Media(RcBlock<dyn Fn(isize)>),
    }

    const USE_CREDENTIAL: isize = 0;
    const PERFORM_DEFAULT: isize = 1;
    const GRANT: isize = 1;
    const DENY: isize = 2;

    impl Handler {
        /// What happens when nobody answers (closed tab, muted page, too many questions).
        pub fn default_answer(self) {
            match self {
                Handler::Alert(h) => h.call(()),
                Handler::Confirm(h) => h.call((Bool::NO,)),
                Handler::Leave(h) => h.call((Bool::YES,)),
                Handler::Prompt(h) => h.call((std::ptr::null_mut(),)),
                // The site's own "401" page.
                Handler::Auth(h) => h.call((PERFORM_DEFAULT, std::ptr::null_mut())),
                Handler::Media(h) => h.call((DENY,)),
            }
        }

        pub fn answer(self, ok: bool, text: &str, user: &str, password: &str) {
            match self {
                Handler::Alert(h) => h.call(()),
                Handler::Confirm(h) => h.call((Bool::new(ok),)),
                Handler::Leave(h) => h.call((Bool::new(ok),)),
                Handler::Prompt(h) => {
                    if ok {
                        let s = NSString::from_str(text);
                        h.call((Retained::as_ptr(&s) as *mut NSString,));
                    } else {
                        h.call((std::ptr::null_mut(),));
                    }
                }
                Handler::Auth(h) => {
                    if ok {
                        let (u, p) = (NSString::from_str(user), NSString::from_str(password));
                        // SAFETY: NSURLCredential's public constructor; persistence 1 = for this session.
                        let credential: Retained<AnyObject> = unsafe { msg_send![class!(NSURLCredential), credentialWithUser: &*u, password: &*p, persistence: 1usize] };
                        h.call((USE_CREDENTIAL, Retained::as_ptr(&credential) as *mut AnyObject));
                    } else {
                        h.call((PERFORM_DEFAULT, std::ptr::null_mut()));
                    }
                }
                Handler::Media(h) => h.call((if ok { GRANT } else { DENY },)),
            }
        }
    }

    thread_local! {
        /// Main thread only: the handlers of `ASKS`.
        static HANDLERS: RefCell<BTreeMap<u64, (String, Handler)>> = const { RefCell::new(BTreeMap::new()) };
    }

    fn ask(tab: &str, kind: &str, host: String, message: &str, text: &str, failed: bool, handler: Handler) {
        let Some(ask) = new_ask(tab, kind, host, message, text, failed) else {
            handler.default_answer();
            return;
        };
        HANDLERS.with(|h| h.borrow_mut().insert(ask.id, (tab.to_string(), handler)));
        if let Some(app) = APP.get() {
            crate::browser_view::emit_ask(app, ask);
        }
    }

    /// Main thread.
    pub fn answer(id: u64, ok: bool, text: &str, user: &str, password: &str) {
        let taken = HANDLERS.with(|h| h.borrow_mut().remove(&id));
        lock(&ASKS).remove(&id);
        if let Some((_, handler)) = taken {
            handler.answer(ok, text, user, password);
        }
    }

    /// Main thread: every question of a tab gets its default answer; wry's delegates go back.
    pub fn forget_tab(tab: &str) {
        uninstall(tab);
        let taken: Vec<(u64, Handler)> = HANDLERS.with(|h| {
            let mut h = h.borrow_mut();
            let ids: Vec<u64> = h.iter().filter(|(_, (t, _))| t == tab).map(|(id, _)| *id).collect();
            ids.into_iter().filter_map(|id| h.remove(&id).map(|(_, handler)| (id, handler))).collect()
        });
        let mut asks = lock(&ASKS);
        for (id, _) in &taken {
            asks.remove(id);
        }
        drop(asks);
        for (_, handler) in taken {
            handler.default_answer();
        }
    }

    fn string(obj: &AnyObject, sel: &str) -> String {
        // SAFETY: only called with getters that return an NSString or nil.
        let s: Option<Retained<NSString>> = unsafe {
            match sel {
                "host" => msg_send![obj, host],
                "authenticationMethod" => msg_send![obj, authenticationMethod],
                "realm" => msg_send![obj, realm],
                _ => None,
            }
        };
        s.map(|s| s.to_string()).unwrap_or_default()
    }

    /// The host of the frame that asked (WKFrameInfo → WKSecurityOrigin).
    fn frame_host(frame: &AnyObject) -> String {
        // SAFETY: WKFrameInfo's public securityOrigin.
        let origin: Option<Retained<AnyObject>> = unsafe { msg_send![frame, securityOrigin] };
        origin.map(|o| string(&o, "host")).unwrap_or_default()
    }

    pub struct ProxyIvars {
        tab: String,
        /// wry's delegate. Nothing it holds holds this proxy (WebKit's delegate references are
        /// weak; `PROXIES` keeps it), so there's no cycle.
        inner: Retained<AnyObject>,
    }

    define_class!(
        /// Stands in front of wry's UI or navigation delegate of one browser tab.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "ForgorBrowserDelegate"]
        #[ivars = ProxyIvars]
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
            fn alert(&self, _web: &AnyObject, message: &NSString, frame: &AnyObject, handler: &Block<dyn Fn()>) {
                ask(&self.ivars().tab, "alert", frame_host(frame), &message.to_string(), "", false, Handler::Alert(handler.copy()));
            }

            #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
            fn confirm(&self, _web: &AnyObject, message: &NSString, frame: &AnyObject, handler: &Block<dyn Fn(Bool)>) {
                ask(&self.ivars().tab, "confirm", frame_host(frame), &message.to_string(), "", false, Handler::Confirm(handler.copy()));
            }

            #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
            fn prompt(&self, _web: &AnyObject, message: &NSString, default: Option<&NSString>, frame: &AnyObject, handler: &Block<dyn Fn(*mut NSString)>) {
                let text = default.map(|d| d.to_string()).unwrap_or_default();
                ask(&self.ivars().tab, "prompt", frame_host(frame), &message.to_string(), &text, false, Handler::Prompt(handler.copy()));
            }

            #[unsafe(method(_webView:runBeforeUnloadConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
            fn leave(&self, _web: &AnyObject, _message: Option<&NSString>, frame: &AnyObject, handler: &Block<dyn Fn(Bool)>) {
                // Browsers don't show the page's own text here (it was used to scare people).
                ask(&self.ivars().tab, "leave", frame_host(frame), "", "", false, Handler::Leave(handler.copy()));
            }

            #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
            fn media(&self, _web: &AnyObject, origin: &AnyObject, _frame: &AnyObject, kind: isize, handler: &Block<dyn Fn(isize)>) {
                let what = match kind {
                    0 => "camera",
                    1 => "microphone",
                    _ => "camera-microphone",
                };
                ask(&self.ivars().tab, what, string(origin, "host"), "", "", false, Handler::Media(handler.copy()));
            }

            #[unsafe(method(webView:didReceiveAuthenticationChallenge:completionHandler:))]
            fn challenge(&self, _web: &AnyObject, challenge: &AnyObject, handler: &Block<dyn Fn(isize, *mut AnyObject)>) {
                // SAFETY: NSURLAuthenticationChallenge's public properties.
                let (space, failures): (Option<Retained<AnyObject>>, isize) = unsafe { (msg_send![challenge, protectionSpace], msg_send![challenge, previousFailureCount]) };
                let Some(space) = space else {
                    handler.call((PERFORM_DEFAULT, std::ptr::null_mut()));
                    return;
                };
                let method = string(&space, "authenticationMethod");
                let host = string(&space, "host");
                match method.as_str() {
                    "NSURLAuthenticationMethodServerTrust" => {
                        if !lock(&TRUSTED).contains(&host) {
                            handler.call((PERFORM_DEFAULT, std::ptr::null_mut()));
                            return;
                        }
                        // SAFETY: the protection space's own trust, handed back as a credential.
                        unsafe {
                            let trust: *mut SecTrust = msg_send![&*space, serverTrust];
                            if trust.is_null() {
                                handler.call((PERFORM_DEFAULT, std::ptr::null_mut()));
                                return;
                            }
                            // The network stack evaluates the trust again: it passes once this
                            // certificate's failures are its exceptions.
                            let exceptions = SecTrustCopyExceptions(trust);
                            if !exceptions.is_null() {
                                SecTrustSetExceptions(trust, exceptions);
                                CFRelease(exceptions);
                            }
                            let credential: Retained<AnyObject> = msg_send![class!(NSURLCredential), credentialForTrust: trust];
                            handler.call((USE_CREDENTIAL, Retained::as_ptr(&credential) as *mut AnyObject));
                        }
                    }
                    "NSURLAuthenticationMethodHTTPBasic" | "NSURLAuthenticationMethodHTTPDigest" | "NSURLAuthenticationMethodNTLM" => {
                        let realm = string(&space, "realm");
                        ask(&self.ivars().tab, "auth", host, "", &realm, failures > 0, Handler::Auth(handler.copy()));
                    }
                    // Client certificates and the like: what WebKit does by itself.
                    _ => handler.call((PERFORM_DEFAULT, std::ptr::null_mut())),
                }
            }

            #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
            fn policy(&self, web: &AnyObject, action: &AnyObject, handler: &Block<dyn Fn(isize)>) {
                // The ad blocker's rules for the page or frame go in before it exists; while the
                // blocker is still starting (right after Forgor starts), the load waits for it.
                if crate::adblock::waiting() {
                    // SAFETY: retaining WebKit's objects to finish the decision a moment later.
                    let (web, action) = unsafe { (Retained::retain(web as *const AnyObject as *mut AnyObject), Retained::retain(action as *const AnyObject as *mut AnyObject)) };
                    if let (Some(web), Some(action)) = (web, action) {
                        let pending = Pending { tab: self.ivars().tab.clone(), inner: self.ivars().inner.clone(), web, action, handler: handler.copy(), until: std::time::Instant::now() + ADBLOCK_WAIT };
                        return later(pending);
                    }
                }
                decide(&self.ivars().tab, &self.ivars().inner, web, action, handler);
            }

            #[unsafe(method(_webView:contentRuleListWithIdentifier:performedAction:forURL:))]
            fn rule_list_action(&self, _web: &AnyObject, identifier: &NSString, action: &AnyObject, _url: Option<&AnyObject>) {
                crate::adblock::performed_action(&self.ivars().tab, &identifier.to_string(), action);
            }

            #[unsafe(method(webViewDidClose:))]
            fn did_close(&self, _web: &AnyObject) {
                let tab = &self.ivars().tab;
                if lock(&CLOSING).remove(tab) {
                    if let Some(app) = APP.get() {
                        crate::browser_view::emit_closed(app, tab);
                    }
                }
            }

            #[unsafe(method(webView:didStartProvisionalNavigation:))]
            fn started(&self, _web: &AnyObject, _navigation: Option<&AnyObject>) {
                page_started(&self.ivars().tab);
            }

            #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
            fn failed(&self, _web: &AnyObject, _navigation: Option<&AnyObject>, error: &NSError) {
                let domain = error.domain().to_string();
                let code = error.code() as i64;
                if !shows_error(&domain, code) {
                    return;
                }
                let url = failing_url(error);
                let host = host_of(&url);
                let error = PageError { host, code, certificate: is_certificate(&domain, code), message: error.localizedDescription().to_string(), domain, url };
                page_failed(&self.ivars().tab, error);
            }
        }
    );

    /// How long a page load waits for the ad blocker to get ready (then it loads without).
    const ADBLOCK_WAIT: std::time::Duration = std::time::Duration::from_secs(4);

    /// A navigation waiting for the ad blocker.
    struct Pending {
        tab: String,
        inner: Retained<AnyObject>,
        web: Retained<AnyObject>,
        action: Retained<AnyObject>,
        handler: block2::RcBlock<dyn Fn(isize)>,
        until: std::time::Instant,
    }

    /// Looks again in 50 ms (main thread), deciding once the blocker is ready or the time is up.
    fn later(pending: Pending) {
        struct Send(Pending);
        // SAFETY: only ever touched on the main thread (handed straight back to it).
        unsafe impl std::marker::Send for Send {}
        let Some(app) = APP.get().cloned() else {
            return decide(&pending.tab, &pending.inner, &pending.web, &pending.action, &pending.handler);
        };
        let boxed = Send(pending);
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(50));
            let app2 = app.clone();
            let _ = app2.run_on_main_thread(move || {
                // The whole wrapper moves in (a field alone would be captured without its Send).
                let boxed = boxed;
                let p = boxed.0;
                if crate::adblock::waiting() && std::time::Instant::now() < p.until {
                    later(p);
                } else {
                    decide(&p.tab, &p.inner, &p.web, &p.action, &p.handler);
                }
            });
            let _ = app;
        });
    }

    /// Adds the ad blocker's rules, then lets wry's delegate decide (allow when it has no say).
    fn decide(tab: &str, inner: &AnyObject, web: &AnyObject, action: &AnyObject, handler: &Block<dyn Fn(isize)>) {
        crate::adblock::before_navigation(web, tab, action);
        // SAFETY: wry's delegate's own method, with WebKit's arguments as they came.
        unsafe {
            let has: Bool = msg_send![inner, respondsToSelector: objc2::sel!(webView:decidePolicyForNavigationAction:decisionHandler:)];
            if has.as_bool() {
                let () = msg_send![inner, webView: web, decidePolicyForNavigationAction: action, decisionHandler: handler];
            } else {
                handler.call((1,));
            }
        }
    }

    /// The address that failed: `NSErrorFailingURLKey` (an NSURL), else the older string key.
    fn failing_url(error: &NSError) -> String {
        let info = error.userInfo();
        for key in ["NSErrorFailingURLKey", "NSErrorFailingURLStringKey"] {
            let key = NSString::from_str(key);
            // SAFETY: NSDictionary's objectForKey:; an NSURL's absoluteString, an NSString's description (itself).
            let text = unsafe {
                let value: Option<Retained<AnyObject>> = msg_send![&*info, objectForKey: &*key];
                let Some(value) = value else { continue };
                let is_url: Bool = msg_send![&*value, respondsToSelector: objc2::sel!(absoluteString)];
                let text: Option<Retained<NSString>> = if is_url.as_bool() { msg_send![&*value, absoluteString] } else { Some(msg_send![&*value, description]) };
                text.map(|t| t.to_string()).unwrap_or_default()
            };
            if !text.is_empty() {
                return text;
            }
        }
        String::new()
    }

    impl Proxy {
        fn new(mtm: MainThreadMarker, tab: &str, inner: Retained<AnyObject>) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(ProxyIvars { tab: tab.to_string(), inner });
            // SAFETY: NSObject's init.
            unsafe { msg_send![super(this), init] }
        }
    }

    struct Installed {
        web: Weak<AnyObject>,
        ui: Retained<Proxy>,
        nav: Retained<Proxy>,
    }

    thread_local! {
        /// Main thread only: each tab's proxies (WebKit holds delegates weakly).
        static PROXIES: RefCell<BTreeMap<String, Installed>> = const { RefCell::new(BTreeMap::new()) };
    }

    /// The tab closes: wry's own delegates go back in front, then the proxies go.
    fn uninstall(tab: &str) {
        let Some(installed) = PROXIES.with(|p| p.borrow_mut().remove(tab)) else { return };
        if let Some(web) = installed.web.load() {
            // SAFETY: WKWebView's public delegate setters, with wry's own delegates.
            unsafe {
                let () = msg_send![&*web, setUIDelegate: &*installed.ui.ivars().inner];
                let () = msg_send![&*web, setNavigationDelegate: &*installed.nav.ivars().inner];
            }
        }
    }

    /// Puts the proxies in front of wry's delegates (main thread).
    pub fn install(web: &AnyObject, tab: &str) {
        let Some(mtm) = MainThreadMarker::new() else { return };
        // SAFETY: WKWebView's public delegate properties; the proxies live as long as the webview
        // (associated objects) and answer everything they don't handle with wry's delegate.
        unsafe {
            let ui: Option<Retained<AnyObject>> = msg_send![web, UIDelegate];
            let nav: Option<Retained<AnyObject>> = msg_send![web, navigationDelegate];
            let (Some(ui), Some(nav)) = (ui, nav) else { return };
            let ui_proxy = Proxy::new(mtm, tab, ui);
            let nav_proxy = Proxy::new(mtm, tab, nav);
            let () = msg_send![web, setUIDelegate: &*ui_proxy];
            let () = msg_send![web, setNavigationDelegate: &*nav_proxy];
            uninstall(tab);
            PROXIES.with(|p| p.borrow_mut().insert(tab.to_string(), Installed { web: Weak::from(web), ui: ui_proxy, nav: nav_proxy }));
        }
        crate::adblock::attach(web, tab);
    }

    /// The pages before (nearest first) and after the current one.
    pub fn history(web: &AnyObject) -> (Vec<(String, String)>, Vec<(String, String)>) {
        fn items(list: Option<Retained<NSArray<AnyObject>>>) -> Vec<(String, String)> {
            let Some(list) = list else { return Vec::new() };
            list.iter()
                .map(|item| {
                    // SAFETY: WKBackForwardListItem's public URL and title.
                    unsafe {
                        let url: Option<Retained<AnyObject>> = msg_send![&*item, URL];
                        let url = url
                            .and_then(|u| {
                                let s: Option<Retained<NSString>> = msg_send![&*u, absoluteString];
                                s
                            })
                            .map(|s| s.to_string())
                            .unwrap_or_default();
                        let title: Option<Retained<NSString>> = msg_send![&*item, title];
                        (url, title.map(|t| t.to_string()).unwrap_or_default())
                    }
                })
                .collect()
        }
        // SAFETY: WKBackForwardList's public lists (oldest first).
        unsafe {
            let list: Retained<AnyObject> = msg_send![web, backForwardList];
            let mut back = items(msg_send![&*list, backList]);
            back.reverse();
            (back, items(msg_send![&*list, forwardList]))
        }
    }

    /// Goes `offset` pages back (negative) or forward in the tab's history.
    pub fn go_to(web: &AnyObject, offset: isize) {
        // SAFETY: WKBackForwardList / WKWebView public calls.
        unsafe {
            let list: Retained<AnyObject> = msg_send![web, backForwardList];
            let item: Option<Retained<AnyObject>> = msg_send![&*list, itemAtIndex: offset];
            if let Some(item) = item {
                let _: Option<Retained<AnyObject>> = msg_send![web, goToBackForwardListItem: &*item];
            }
        }
    }

    /// Asks the page whether it may close (its beforeunload: "Leave this page?"). True: close
    /// now (nothing to ask); else `webViewDidClose:` follows when the page agrees.
    pub fn try_close(web: &AnyObject) -> bool {
        // SAFETY: WKWebView's private _tryClose (checked first), returning BOOL.
        unsafe {
            let has: Bool = msg_send![web, respondsToSelector: objc2::sel!(_tryClose)];
            if !has.as_bool() {
                return true;
            }
            let now: Bool = msg_send![web, _tryClose];
            now.as_bool()
        }
    }

    /// The browser tabs' store; None before macOS 14 (they then share the default one).
    fn store() -> Option<Retained<AnyObject>> {
        // SAFETY: WKWebsiteDataStore's public class methods (dataStoreForIdentifier: is macOS 14+).
        unsafe {
            let cls = class!(WKWebsiteDataStore);
            let has: Bool = msg_send![cls, respondsToSelector: objc2::sel!(dataStoreForIdentifier:)];
            if !has.as_bool() {
                return None;
            }
            let id = NSUUID::from_bytes(STORE);
            Some(msg_send![cls, dataStoreForIdentifier: &*id])
        }
    }

    pub fn has_own_store() -> bool {
        store().is_some()
    }

    fn data_types(cookies: bool, cache: bool) -> Retained<AnyObject> {
        let mut names: Vec<&str> = Vec::new();
        if cookies {
            names.extend(["WKWebsiteDataTypeCookies", "WKWebsiteDataTypeLocalStorage", "WKWebsiteDataTypeSessionStorage", "WKWebsiteDataTypeIndexedDBDatabases", "WKWebsiteDataTypeWebSQLDatabases", "WKWebsiteDataTypeServiceWorkerRegistrations", "WKWebsiteDataTypeFileSystem", "WKWebsiteDataTypeMediaKeys", "WKWebsiteDataTypeHashSalt", "WKWebsiteDataTypeSearchFieldRecentSearches"]);
        }
        if cache {
            names.extend(["WKWebsiteDataTypeDiskCache", "WKWebsiteDataTypeMemoryCache", "WKWebsiteDataTypeOfflineWebApplicationCache", "WKWebsiteDataTypeFetchCache"]);
        }
        let strings: Vec<Retained<NSString>> = names.iter().map(|n| NSString::from_str(n)).collect();
        let array = NSArray::from_retained_slice(&strings);
        // SAFETY: NSSet's public constructor.
        unsafe { msg_send![class!(NSSet), setWithArray: &*array] }
    }

    /// Removes cookies/site data and/or the cache changed since `since` (seconds since 1970).
    pub fn clear(since: f64, cookies: bool, cache: bool, done: impl FnOnce(Result<(), String>) + 'static) {
        let Some(store) = store() else {
            done(Err("Clearing browsing data needs macOS 14 or newer.".into()));
            return;
        };
        let types = data_types(cookies, cache);
        let done = RefCell::new(Some(done));
        // WebKit drops the work (and never calls back) when the store goes before it's done.
        let keep = RefCell::new(Some(store.clone()));
        let block = RcBlock::new(move || {
            keep.take();
            if let Some(done) = done.take() {
                done(Ok(()));
            }
        });
        // SAFETY: WKWebsiteDataStore's public removeDataOfTypes:modifiedSince:completionHandler:.
        unsafe {
            let date: Retained<AnyObject> = msg_send![class!(NSDate), dateWithTimeIntervalSince1970: since];
            let () = msg_send![&*store, removeDataOfTypes: &*types, modifiedSince: &*date, completionHandler: &*block];
        }
    }

    /// Removes one site's cookies and data (records are per registrable domain).
    pub fn clear_site(site: String, done: impl FnOnce(Result<(), String>) + 'static) {
        let Some(store) = store() else {
            done(Err("Clearing site data needs macOS 14 or newer.".into()));
            return;
        };
        let types = data_types(true, true);
        let done = RefCell::new(Some(done));
        let remove_store = RefCell::new(Some(store.clone()));
        let remove_types = types.clone();
        let block = RcBlock::new(move |records: *mut NSArray<AnyObject>| {
            let Some(done) = done.take() else { return };
            let Some(remove_store) = remove_store.take() else { return };
            // SAFETY: the array WebKit hands the block (records of the store).
            let matching: Vec<Retained<AnyObject>> = unsafe { records.as_ref() }
                .map(|list| {
                    list.iter()
                        .filter(|r| {
                            // SAFETY: WKWebsiteDataRecord's public displayName.
                            let name: Option<Retained<NSString>> = unsafe { msg_send![&**r, displayName] };
                            name.is_some_and(|n| super::same_site(&n.to_string(), &site))
                        })
                        .collect()
                })
                .unwrap_or_default();
            if matching.is_empty() {
                done(Ok(()));
                return;
            }
            let array = NSArray::from_retained_slice(&matching);
            let done = RefCell::new(Some(done));
            let keep = RefCell::new(Some(remove_store.clone()));
            let finished = RcBlock::new(move || {
                keep.take();
                if let Some(done) = done.take() {
                    done(Ok(()));
                }
            });
            // SAFETY: WKWebsiteDataStore's public removeDataOfTypes:forDataRecords:completionHandler:.
            unsafe {
                let () = msg_send![&*remove_store, removeDataOfTypes: &*remove_types, forDataRecords: &*array, completionHandler: &*finished];
            }
        });
        // SAFETY: WKWebsiteDataStore's public fetchDataRecordsOfTypes:completionHandler:.
        unsafe {
            let () = msg_send![&*store, fetchDataRecordsOfTypes: &*types, completionHandler: &*block];
        }
    }
}

/// A data record's name ("example.com") belongs to the host ("www.example.com").
fn same_site(record: &str, host: &str) -> bool {
    let (record, host) = (record.trim_start_matches('.').to_ascii_lowercase(), host.to_ascii_lowercase());
    !record.is_empty() && (host == record || host.ends_with(&format!(".{record}")))
}

// ------------------------------------------------------------------ used by browser_view.rs

pub(crate) fn set_app(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

/// Puts Forgor's handlers in front of wry's (macOS; elsewhere WebKit/WebView2 keep their own).
pub(crate) fn install(view: &Webview, tab: &str) {
    #[cfg(target_os = "macos")]
    {
        let tab = tab.to_string();
        let _ = view.with_webview(move |wv| {
            // SAFETY: on macOS `inner()` is the WKWebView, and this runs on the main thread.
            let web = unsafe { &*(wv.inner() as *const objc2::runtime::AnyObject) };
            mac::install(web, &tab);
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (view, tab);
}

/// A tab closes: its questions get their default answers first (WebKit insists).
pub(crate) fn forget_tab(app: &AppHandle, tab: &str) {
    lock(&CLOSING).remove(tab);
    lock(&ERRORED).remove(tab);
    lock(&MUTED).remove(tab);
    lock(&CERT_FAILED).retain(|(t, _)| t != tab);
    #[cfg(target_os = "macos")]
    {
        let tab = tab.to_string();
        let _ = app.run_on_main_thread(move || mac::forget_tab(&tab));
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

pub(crate) fn answer(app: &AppHandle, id: u64, ok: bool, text: String, user: String, password: String, mute: bool) -> Result<(), String> {
    let tab = lock(&ASKS).get(&id).map(|a| a.tab.clone()).ok_or("That question was already answered.")?;
    if mute {
        lock(&MUTED).insert(tab);
    }
    #[cfg(target_os = "macos")]
    app.run_on_main_thread(move || mac::answer(id, ok, &text, &user, &password)).map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "macos"))]
    let _ = (app, ok, text, user, password);
    Ok(())
}

/// The person accepts a certificate that just failed in this tab (until Forgor quits).
pub(crate) fn trust(tab: &str, host: &str) -> Result<(), String> {
    if !lock(&CERT_FAILED).contains(&(tab.to_string(), host.to_string())) {
        return Err("That site's certificate didn't fail here.".into());
    }
    lock(&TRUSTED).insert(host.to_string());
    Ok(())
}

#[cfg(test)]
fn is_trusted(host: &str) -> bool {
    lock(&TRUSTED).contains(host)
}

/// Closing the tab: true = close it now; false = the page is asked first (an `ask` of kind
/// "leave" may come), and a `closed` event says when it may go.
pub(crate) fn try_close(view: &Webview, tab: &str) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        lock(&CLOSING).insert(tab.to_string());
        let now = on_web(view, mac::try_close)?;
        if now {
            lock(&CLOSING).remove(tab);
        }
        Ok(now)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (view, tab);
        Ok(true)
    }
}

#[derive(Serialize)]
pub(crate) struct HistoryItem {
    pub url: String,
    pub title: String,
}

#[derive(Serialize, Default)]
pub(crate) struct TabHistory {
    /// Nearest first.
    pub back: Vec<HistoryItem>,
    pub forward: Vec<HistoryItem>,
}

/// Runs `f` with the tab's WKWebView on the main thread and waits for its answer.
#[cfg(target_os = "macos")]
fn on_web<T: Send + 'static>(view: &Webview, f: impl FnOnce(&objc2::runtime::AnyObject) -> T + Send + 'static) -> Result<T, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    view.with_webview(move |wv| {
        // SAFETY: on macOS `inner()` is the WKWebView, and this runs on the main thread.
        let web = unsafe { &*(wv.inner() as *const objc2::runtime::AnyObject) };
        let _ = tx.send(f(web));
    })
    .map_err(|e| e.to_string())?;
    rx.recv_timeout(std::time::Duration::from_secs(3)).map_err(|_| "The tab didn't answer.".to_string())
}

pub(crate) fn history(view: &Webview) -> Result<TabHistory, String> {
    #[cfg(target_os = "macos")]
    {
        let (back, forward) = on_web(view, mac::history)?;
        let item = |(url, title): (String, String)| HistoryItem { url, title };
        Ok(TabHistory { back: back.into_iter().map(item).collect(), forward: forward.into_iter().map(item).collect() })
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = view;
        Ok(TabHistory::default())
    }
}

pub(crate) fn go_to(view: &Webview, offset: isize) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let _ = view.with_webview(move |wv| {
            // SAFETY: on macOS `inner()` is the WKWebView, and this runs on the main thread.
            let web = unsafe { &*(wv.inner() as *const objc2::runtime::AnyObject) };
            mac::go_to(web, offset);
        });
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    view.eval(format!("history.go({offset})")).map_err(|e| e.to_string())
}

/// Whether browser tabs have a data store of their own (else clearing would reach Slack, Gmail…).
pub(crate) fn own_store(app: &AppHandle) -> bool {
    #[cfg(target_os = "macos")]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        if app.run_on_main_thread(move || { let _ = tx.send(mac::has_own_store()); }).is_err() {
            return false;
        }
        rx.recv_timeout(std::time::Duration::from_secs(3)).unwrap_or(false)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        false
    }
}

fn wait_main(app: &AppHandle, start: impl FnOnce(Box<dyn FnOnce(Result<(), String>)>) + Send + 'static) -> Result<(), String> {
    let (tx, rx) = std::sync::mpsc::channel::<Result<(), String>>();
    app.run_on_main_thread(move || start(Box::new(move |r| { let _ = tx.send(r); }))).map_err(|e| e.to_string())?;
    rx.recv_timeout(std::time::Duration::from_secs(30)).map_err(|_| "Clearing took too long.".to_string())?
}

pub(crate) fn clear(app: &AppHandle, since: f64, cookies: bool, cache: bool) -> Result<(), String> {
    if !cookies && !cache {
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    return wait_main(app, move |done| mac::clear(since, cookies, cache, done));
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, since, wait_main);
        Err("Clearing browsing data works on macOS only for now.".into())
    }
}

pub(crate) fn clear_site(app: &AppHandle, host: String) -> Result<(), String> {
    if host.is_empty() {
        return Err("No site.".into());
    }
    #[cfg(target_os = "macos")]
    return wait_main(app, move |done| mac::clear_site(host, done));
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, host);
        Err("Clearing site data works on macOS only for now.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stopped_and_refused_loads_show_no_error() {
        assert!(!shows_error("NSURLErrorDomain", -999));
        assert!(!shows_error("WebKitErrorDomain", 102));
        assert!(shows_error("NSURLErrorDomain", -1003));
        assert!(shows_error("NSURLErrorDomain", -1202));
    }

    #[test]
    fn only_bad_certificates_can_be_accepted() {
        assert!(is_certificate("NSURLErrorDomain", -1202));
        assert!(is_certificate("NSURLErrorDomain", -1201));
        assert!(!is_certificate("NSURLErrorDomain", -1200));
        assert!(!is_certificate("NSURLErrorDomain", -1206));
        assert!(!is_certificate("WebKitErrorDomain", -1202));
    }

    #[test]
    fn a_certificate_is_trusted_only_where_it_failed() {
        assert!(trust("t1", "bad.example").is_err());
        lock(&CERT_FAILED).insert(("t1".into(), "bad.example".into()));
        assert!(trust("t2", "bad.example").is_err());
        assert!(trust("t1", "bad.example").is_ok());
        assert!(is_trusted("bad.example"));
    }

    #[test]
    fn site_records_match_their_subdomains() {
        assert!(same_site("example.com", "www.example.com"));
        assert!(same_site("example.com", "example.com"));
        assert!(!same_site("example.com", "notexample.com"));
        assert!(!same_site("", "example.com"));
    }

    #[test]
    fn a_page_cannot_pile_up_questions() {
        for _ in 0..MAX_WAITING {
            assert!(new_ask("pile", "alert", "x".into(), "hi", "", false).is_some());
        }
        assert!(new_ask("pile", "alert", "x".into(), "hi", "", false).is_none());
        lock(&MUTED).insert("quiet".into());
        assert!(new_ask("quiet", "confirm", "x".into(), "?", "", false).is_none());
        assert!(new_ask("quiet", "camera", "x".into(), "", "", false).is_some());
    }
}
