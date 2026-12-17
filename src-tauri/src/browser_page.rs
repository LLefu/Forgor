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
//! Site notifications: WKWebView has no `Notification`, so every tab's page gets a
//! stand-in (`NOTIFY_SCRIPT`) that tells Forgor through a WebKit message handler of
//! its own (`webkit.messageHandlers.forgorBrowser`; not a Tauri command, and unlike
//! navigating to `forgor-browser:` it can't interrupt a page that is loading). The
//! page only hears what the person chose for its site; whether a notification is
//! shown is decided here: allowed sites only, never a private tab's, a few per tab
//! at a time.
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
    /// alert | confirm | prompt | leave | auth | camera | microphone | camera-microphone | notifications | location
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
pub(crate) fn shows_error(domain: &str, code: i64) -> bool {
    !matches!((domain, code), ("NSURLErrorDomain", -999) | ("WebKitErrorDomain", 102) | ("WebKitErrorDomain", 204))
}

/// NSURLErrorServerCertificateHasBadDate … NotYetValid: a certificate the person may accept.
pub(crate) fn is_certificate(domain: &str, code: i64) -> bool {
    domain == "NSURLErrorDomain" && (-1204..=-1201).contains(&code)
}

pub(crate) fn host_of(url: &str) -> String {
    url::Url::parse(url).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_default()
}

/// The site of an address as its page names it (`location.host`): the host, with its port
/// when it isn't the usual one. Permissions are kept per site.
fn site_of(url: &str) -> String {
    let Ok(url) = url::Url::parse(url) else { return String::new() };
    match (url.host_str(), url.port()) {
        (Some(host), Some(port)) => format!("{host}:{port}"),
        (Some(host), None) => host.to_string(),
        _ => String::new(),
    }
}

// ------------------------------------------------------------------ site notifications

/// The person's choice per site (host, with its port when it has one): may notify or not.
/// Sent by the main page (`browser_notify_permissions`), which keeps them.
static NOTIFY: Mutex<BTreeMap<String, bool>> = Mutex::new(BTreeMap::new());
/// Private tabs: their sites never notify, and aren't asked about.
static PRIVATE: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
/// When each tab's latest notifications came.
static NOTIFIED: Mutex<BTreeMap<String, Vec<std::time::Instant>>> = Mutex::new(BTreeMap::new());

/// A tab shows at most this many notifications within `NOTIFY_WINDOW`; more are dropped.
const NOTIFY_LIMIT: usize = 3;
const NOTIFY_WINDOW: std::time::Duration = std::time::Duration::from_secs(10);
/// Sites with a choice (more are ignored).
const MAX_SITES: usize = 2000;
const MAX_TITLE: usize = 120;
const MAX_BODY: usize = 300;
/// What a page may post at once (characters).
const MAX_MESSAGE: usize = 8000;
/// The name of the pages' channel: `webkit.messageHandlers.forgorBrowser`.
#[cfg(target_os = "macos")]
const MESSAGES: &str = "forgorBrowser";
/// Marks the notification script among a tab's user scripts (it's swapped when the choices change).
const NOTIFY_MARKER: &str = "/*forgor-notify*/";

/// Stands in for `Notification` in a browser tab's page (the top frame; WKWebView has none,
/// and Tauri's notification plugin puts in one that asks Forgor's commands, which these pages
/// may not use: a frozen class behind a setter that ignores writes makes that script stop,
/// whichever runs first). `permission` is the person's choice for the site as it was when
/// the page loaded (`__SITES__`), updated through `__forgorNotifyState` when they answer.
/// What it tells the page is for the page's own behaviour only: Forgor checks every
/// notification itself.
const NOTIFY_SCRIPT: &str = r#"/*forgor-notify*/
(() => {
  if (window.top !== window) return;
  const SITES = new Map(__SITES__);
  const OFF = __OFF__;
  let state = OFF ? "denied" : (SITES.get(location.host) || "default");
  const post = (m) => {
    try { window.webkit.messageHandlers.forgorBrowser.postMessage(JSON.stringify(m)); return true; } catch (_) { return false; }
  };
  const text = (v, max) => (v === undefined || v === null ? "" : String(v)).slice(0, max);
  let waiting = null;
  const statuses = [];
  const setState = (s) => {
    if (OFF || (s !== "granted" && s !== "denied" && s !== "default")) return;
    const changed = s !== state;
    state = s;
    if (waiting) { const w = waiting; waiting = null; w.resolve(s); }
    if (changed) for (const st of statuses) { try { st(); } catch (_) {} }
  };
  try { Object.defineProperty(window, "__forgorNotifyState", { value: setState, writable: false, configurable: false, enumerable: false }); } catch (_) {}
  const requestPermission = (callback) => {
    let p;
    if (state !== "default") p = Promise.resolve(state);
    else if (waiting) p = waiting.promise;
    else {
      let resolve;
      p = new Promise((r) => { resolve = r; });
      waiting = { promise: p, resolve };
      if (!post({ kind: "notify-ask" })) setState("denied");
    }
    if (typeof callback === "function") p.then((s) => { try { callback(s); } catch (_) {} });
    return p;
  };
  const show = (title, options) => state === "granted" && post({ kind: "notify", title: text(title, 400), body: text(options && options.body, 1200), silent: !!(options && options.silent === true) });
  const fire = (n, type) => setTimeout(() => {
    const e = new Event(type);
    try { n.dispatchEvent(e); } catch (_) {}
    const on = n["on" + type];
    if (typeof on === "function") { try { on.call(n, e); } catch (_) {} }
  }, 0);
  class Notification extends EventTarget {
    static get permission() { return state; }
    static requestPermission(callback) { return requestPermission(callback); }
    static get maxActions() { return 0; }
    constructor(title, options) {
      if (!arguments.length) throw new TypeError("Failed to construct 'Notification': 1 argument required, but only 0 present.");
      super();
      const o = options && typeof options === "object" ? options : {};
      this.title = String(title);
      this.body = text(o.body, 1e6);
      this.tag = text(o.tag, 1e6);
      this.icon = text(o.icon, 1e6);
      this.image = text(o.image, 1e6);
      this.badge = text(o.badge, 1e6);
      this.lang = text(o.lang, 100);
      this.dir = o.dir || "auto";
      this.data = o.data === undefined ? null : o.data;
      this.silent = o.silent === undefined ? null : !!o.silent;
      this.requireInteraction = !!o.requireInteraction;
      this.renotify = !!o.renotify;
      this.timestamp = typeof o.timestamp === "number" ? o.timestamp : Date.now();
      this.actions = [];
      this.onclick = this.onshow = this.onerror = this.onclose = null;
      fire(this, show(title, o) ? "show" : "error");
    }
    close() { fire(this, "close"); }
  }
  Object.freeze(Notification);
  try { Object.defineProperty(window, "Notification", { get: () => Notification, set() {}, configurable: false, enumerable: false }); } catch (_) {}
  // Pages also ask the Permissions API, or notify through their service worker's registration.
  try {
    if (navigator.permissions && navigator.permissions.query) {
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (d) => {
        if (!d || d.name !== "notifications") return query(d);
        const st = new EventTarget();
        const now = () => (state === "default" ? "prompt" : state);
        let last = now();
        Object.defineProperty(st, "name", { value: "notifications", enumerable: true });
        Object.defineProperty(st, "state", { get: now, enumerable: true });
        st.onchange = null;
        statuses.push(() => {
          if (now() === last) return;
          last = now();
          const e = new Event("change");
          st.dispatchEvent(e);
          if (typeof st.onchange === "function") st.onchange(e);
        });
        if (statuses.length > 20) statuses.shift();
        return Promise.resolve(st);
      };
    }
  } catch (_) {}
  try {
    const R = window.ServiceWorkerRegistration;
    if (R && R.prototype) {
      R.prototype.showNotification = function (title, options) {
        if (state !== "granted") return Promise.reject(new TypeError("No notification permission has been granted for this origin."));
        show(title, options);
        return Promise.resolve();
      };
      R.prototype.getNotifications = function () { return Promise.resolve([]); };
    }
  } catch (_) {}
})();
"#;

/// The notification script for a tab, with the sites' choices as they are now. A private
/// tab's sites, and every site where Forgor can't hear the page (not macOS), are told "denied".
pub(crate) fn notify_script(private: bool) -> String {
    let off = private || !cfg!(target_os = "macos");
    let sites = if off {
        "[]".to_string()
    } else {
        let choices = lock(&NOTIFY);
        let states: Vec<(&str, &str)> = choices.iter().map(|(host, ok)| (host.as_str(), if *ok { "granted" } else { "denied" })).collect();
        serde_json::to_string(&states).unwrap_or_else(|_| "[]".into())
    };
    NOTIFY_SCRIPT.replace("__SITES__", &sites).replace("__OFF__", if off { "true" } else { "false" })
}

/// What a tab's page is told about its site: "granted", "denied" or "default" (not asked yet).
fn notify_state(tab: &str, host: &str) -> &'static str {
    if lock(&PRIVATE).contains(tab) {
        return "denied";
    }
    match lock(&NOTIFY).get(host) {
        Some(true) => "granted",
        Some(false) => "denied",
        None => "default",
    }
}

/// A host as pages name their site (`location.host`): letters, digits, dots, dashes, a port.
fn valid_host(host: &str) -> bool {
    !host.is_empty() && host.len() <= 260 && host.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_' | b':' | b'[' | b']'))
}

/// The sites' choices from the main page ("allow" / "block"); true when they changed.
fn keep_notify_choices(choices: BTreeMap<String, String>) -> bool {
    let cleaned: BTreeMap<String, bool> = choices
        .into_iter()
        .filter(|(host, _)| valid_host(host))
        .filter_map(|(host, choice)| match choice.as_str() {
            "allow" => Some((host, true)),
            "block" => Some((host, false)),
            _ => None,
        })
        .take(MAX_SITES)
        .collect();
    let mut now = lock(&NOTIFY);
    if *now == cleaned {
        return false;
    }
    *now = cleaned;
    true
}

/// Pop-ups (Browser): sites whose pages may open windows without a click, as kept by the main
/// page, plus private tabs' own choices (only for private tabs, only until Forgor quits).
#[derive(Default, PartialEq)]
struct PopupChoices {
    allowed: BTreeSet<String>,
    private_allowed: BTreeSet<String>,
    private_blocked: BTreeSet<String>,
}

static POPUPS: Mutex<PopupChoices> = Mutex::new(PopupChoices { allowed: BTreeSet::new(), private_allowed: BTreeSet::new(), private_blocked: BTreeSet::new() });
static POPUPS_TOLD: Mutex<BTreeMap<String, Vec<std::time::Instant>>> = Mutex::new(BTreeMap::new());
/// At most this many blocked pop-ups per tab are told per `NOTIFY_WINDOW`.
const POPUP_LIMIT: usize = 5;
const MAX_POPUP_URL: usize = 2048;

/// Whether `site`'s pages may open windows by themselves in `tab` (else WebKit blocks every
/// window.open that doesn't come from a click, and the page script says so).
pub(crate) fn popups_allowed(tab: &str, site: &str) -> bool {
    let c = lock(&POPUPS);
    if lock(&PRIVATE).contains(tab) {
        if c.private_blocked.contains(site) {
            return false;
        }
        if c.private_allowed.contains(site) {
            return true;
        }
    }
    c.allowed.contains(site)
}

fn clean_sites(sites: Vec<String>) -> BTreeSet<String> {
    sites.into_iter().filter(|h| valid_host(h)).take(MAX_SITES).collect()
}

/// The pop-up choices from the main page; true when they changed.
fn keep_popup_choices(allowed: Vec<String>, private_allowed: Vec<String>, private_blocked: Vec<String>) -> bool {
    let cleaned = PopupChoices { allowed: clean_sites(allowed), private_allowed: clean_sites(private_allowed), private_blocked: clean_sites(private_blocked) };
    let mut now = lock(&POPUPS);
    if *now == cleaned {
        return false;
    }
    *now = cleaned;
    true
}

pub(crate) fn set_popup_choices(app: &AppHandle, allowed: Vec<String>, private_allowed: Vec<String>, private_blocked: Vec<String>) {
    if !keep_popup_choices(allowed, private_allowed, private_blocked) {
        return;
    }
    #[cfg(target_os = "macos")]
    let _ = app.run_on_main_thread(mac::refresh_popups);
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

/// A blocked pop-up's address as the main page may see it: a web address, else "" (about:blank…).
fn popup_url(url: &str) -> String {
    match url::Url::parse(url) {
        Ok(u) if matches!(u.scheme(), "http" | "https") && url.len() <= MAX_POPUP_URL => u.to_string(),
        _ => String::new(),
    }
}

/// Whether one more blocked pop-up of this tab is told now (a page can try without end).
fn may_tell_popup(tab: &str) -> bool {
    let mut all = lock(&POPUPS_TOLD);
    let times = all.entry(tab.to_string()).or_default();
    let now = std::time::Instant::now();
    times.retain(|at| now.duration_since(*at) < NOTIFY_WINDOW);
    if times.len() >= POPUP_LIMIT {
        return false;
    }
    times.push(now);
    true
}

/// Whether the tab may show one more notification now (a page can't notify without end).
fn may_notify(tab: &str) -> bool {
    let mut all = lock(&NOTIFIED);
    let times = all.entry(tab.to_string()).or_default();
    let now = std::time::Instant::now();
    times.retain(|at| now.duration_since(*at) < NOTIFY_WINDOW);
    if times.len() >= NOTIFY_LIMIT {
        return false;
    }
    times.push(now);
    true
}

/// Page text on one line, without control characters, cut to `max`.
fn clean(text: &str, max: usize) -> String {
    let flat: String = text.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    flat.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(max).collect()
}

/// What a page said through its channel.
#[derive(Debug, PartialEq)]
enum Said {
    /// `Notification.requestPermission()`.
    NotifyAsk,
    /// `new Notification(title, { body, silent })`.
    Notify { title: String, body: String, silent: bool },
    /// WebKit blocked a `window.open` without a click (PAGE_SCRIPT in browser_view.rs).
    PopupBlocked { url: String },
}

fn page_message(text: &str) -> Option<Said> {
    #[derive(serde::Deserialize)]
    struct Message {
        kind: String,
        #[serde(default)]
        title: String,
        #[serde(default)]
        body: String,
        #[serde(default)]
        silent: bool,
        #[serde(default)]
        url: String,
    }
    if text.chars().count() > MAX_MESSAGE {
        return None;
    }
    let message: Message = serde_json::from_str(text).ok()?;
    match message.kind.as_str() {
        "notify-ask" => Some(Said::NotifyAsk),
        "notify" => Some(Said::Notify { title: message.title, body: message.body, silent: message.silent }),
        "popup-blocked" => Some(Said::PopupBlocked { url: popup_url(&message.url) }),
        _ => None,
    }
}

/// A page shows a notification: only an allowed site's gets to the main page, a few per tab at a time.
fn site_notifies(tab: &str, host: &str, title: &str, body: &str) -> Option<(String, String)> {
    if notify_state(tab, host) != "granted" {
        return None;
    }
    let (title, body) = (clean(title, MAX_TITLE), clean(body, MAX_BODY));
    if (title.is_empty() && body.is_empty()) || !may_notify(tab) {
        return None;
    }
    Some((title, body))
}

/// The address a load error names (the HubSpot tab's error page uses it too).
#[cfg(target_os = "macos")]
pub(crate) use mac::failing_url;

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
        /// A site asked to show notifications: its page hears the answer (WebKit isn't waiting).
        Notify { web: Weak<AnyObject>, host: String },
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
                // Not answered: the page may ask again.
                Handler::Notify { web, host } => {
                    if let Some(web) = web.load() {
                        tell_page(&web, &host, "default");
                    }
                }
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
                Handler::Notify { web, host } => {
                    // "Allow" counts at once (the main page's list of choices is on its way):
                    // a notification right after it must get through. "Block" keeps nothing
                    // here: a site without a choice can't notify either.
                    let changed = ok && lock(&NOTIFY).insert(host.clone(), true) != Some(true);
                    if let Some(web) = web.load() {
                        tell_page(&web, &host, if ok { "granted" } else { "denied" });
                    }
                    // The list then arrives unchanged, so the tabs' scripts get the choice now
                    // (or the site's next page would start at "not asked" again).
                    if changed {
                        refresh_notify();
                    }
                }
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
                "absoluteString" => msg_send![obj, absoluteString],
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

    /// A WKSecurityOrigin's site as its pages name it (`location.host`): with the port when
    /// it isn't the protocol's own. Permissions are kept under this.
    fn origin_site(origin: &AnyObject) -> String {
        let host = string(origin, "host");
        // SAFETY: WKSecurityOrigin's public port (0: the protocol's own).
        let port: isize = unsafe { msg_send![origin, port] };
        let host = if host.contains(':') && !host.starts_with('[') { format!("[{host}]") } else { host };
        if host.is_empty() || port <= 0 {
            host
        } else {
            format!("{host}:{port}")
        }
    }

    /// The site of the page a webview shows now.
    fn page_site(web: &AnyObject) -> String {
        // SAFETY: WKWebView's public URL and NSURL's absoluteString.
        let url = unsafe {
            let url: Option<Retained<AnyObject>> = msg_send![web, URL];
            let text: Option<Retained<NSString>> = match url {
                Some(url) => msg_send![&*url, absoluteString],
                None => None,
            };
            text.map(|t| t.to_string()).unwrap_or_default()
        };
        site_of(&url)
    }

    fn controller_of(web: &AnyObject) -> Option<Retained<AnyObject>> {
        // SAFETY: WKWebView's configuration and its userContentController (public).
        unsafe {
            let config: Option<Retained<AnyObject>> = msg_send![web, configuration];
            let config = config?;
            msg_send![&*config, userContentController]
        }
    }

    // -------------------------------------------------------------- site notifications

    /// Tells the page in `web` what the person chose for its site ("granted", "denied", or
    /// "default": not answered), if it still shows that site.
    fn tell_page(web: &AnyObject, site: &str, state: &str) {
        if page_site(web) != site {
            return;
        }
        let script = NSString::from_str(&format!("window.__forgorNotifyState&&window.__forgorNotifyState({state:?})"));
        let none: Option<&Block<dyn Fn(*mut AnyObject, *mut NSError)>> = None;
        // SAFETY: WKWebView's public evaluateJavaScript:completionHandler: (the handler may be nil).
        unsafe {
            let () = msg_send![web, evaluateJavaScript: &*script, completionHandler: none];
        }
    }

    /// What a page posted to `webkit.messageHandlers.forgorBrowser` (NOTIFY_SCRIPT, or the page
    /// itself: nothing here trusts it). Only the top frame's, named by WebKit's own origin.
    fn page_said(tab: &str, message: &AnyObject) {
        // SAFETY: WKScriptMessage's public body, frameInfo and webView; WKFrameInfo's public
        // isMainFrame and securityOrigin; an NSString's length and description (itself).
        let (text, site, web) = unsafe {
            let body: Option<Retained<AnyObject>> = msg_send![message, body];
            let Some(body) = body else { return };
            let is_text: bool = msg_send![&*body, isKindOfClass: class!(NSString)];
            if !is_text {
                return;
            }
            let length: usize = msg_send![&*body, length];
            if length > MAX_MESSAGE {
                return;
            }
            let text: Retained<NSString> = msg_send![&*body, description];
            let frame: Option<Retained<AnyObject>> = msg_send![message, frameInfo];
            let Some(frame) = frame else { return };
            let main: bool = msg_send![&*frame, isMainFrame];
            if !main {
                return;
            }
            let origin: Option<Retained<AnyObject>> = msg_send![&*frame, securityOrigin];
            let Some(origin) = origin else { return };
            let web: Option<Retained<AnyObject>> = msg_send![message, webView];
            (text.to_string(), origin_site(&origin), web)
        };
        if site.is_empty() {
            return;
        }
        match page_message(&text) {
            Some(Said::NotifyAsk) => {
                let Some(web) = web else { return };
                match notify_state(tab, &site) {
                    "default" => {
                        // Already asked for this site in this tab (the page loaded again): that answer reaches it.
                        if lock(&ASKS).values().any(|a| a.tab == tab && a.kind == "notifications" && a.host == site) {
                            return;
                        }
                        ask(tab, "notifications", site.clone(), "", "", false, Handler::Notify { web: Weak::from(&*web), host: site });
                    }
                    state => tell_page(&web, &site, state),
                }
            }
            Some(Said::Notify { title, body, silent }) => {
                if let (Some((title, body)), Some(app)) = (site_notifies(tab, &site, &title, &body), APP.get()) {
                    crate::browser_view::emit_notify(app, tab, &site, title, body, silent);
                }
            }
            Some(Said::PopupBlocked { url }) => {
                // Allowed there: the window opened (as a tab or a pop-up), nothing was blocked.
                if !popups_allowed(tab, &site) && may_tell_popup(tab) {
                    if let Some(app) = APP.get() {
                        crate::browser_view::emit_popup(app, tab, &site, url);
                    }
                }
            }
            None => {}
        }
    }

    pub struct MessagesIvars {
        tab: String,
    }

    define_class!(
        /// Hears what a browser tab's page posts to `webkit.messageHandlers.forgorBrowser`.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "ForgorBrowserMessages"]
        #[ivars = MessagesIvars]
        pub struct Messages;

        impl Messages {
            #[unsafe(method(userContentController:didReceiveScriptMessage:))]
            fn received(&self, _controller: &AnyObject, message: &AnyObject) {
                page_said(&self.ivars().tab, message);
            }
        }
    );

    impl Messages {
        fn new(mtm: MainThreadMarker, tab: &str) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(MessagesIvars { tab: tab.to_string() });
            // SAFETY: NSObject's init.
            unsafe { msg_send![super(this), init] }
        }
    }

    /// Gives the tab's pages their channel to Forgor (the controller keeps the handler).
    fn listen(web: &AnyObject, mtm: MainThreadMarker, tab: &str) {
        let Some(controller) = controller_of(web) else { return };
        let (messages, name) = (Messages::new(mtm, tab), NSString::from_str(MESSAGES));
        // SAFETY: WKUserContentController's public message handler methods. Removed first: a
        // name added twice raises an Objective-C exception.
        unsafe {
            let () = msg_send![&*controller, removeScriptMessageHandlerForName: &*name];
            let () = msg_send![&*controller, addScriptMessageHandler: &*messages, name: &*name];
        }
    }

    /// Swaps the tab's notification script (put in when its webview was made) for `source`.
    fn swap_notify_script(web: &AnyObject, source: &str) {
        let Some(controller) = controller_of(web) else { return };
        let marker = NSString::from_str(NOTIFY_MARKER);
        // SAFETY: WKUserContentController's public userScripts / addUserScript: /
        // removeAllUserScripts and WKUserScript's public source and initializer (0 = at document
        // start); WebKit's private `_removeUserScript:` is checked first, and without it all
        // user scripts go and the others are put back in their order.
        unsafe {
            let all: Retained<NSArray<AnyObject>> = msg_send![&*controller, userScripts];
            // The list is live: copied before anything is removed.
            let all: Vec<Retained<AnyObject>> = all.iter().collect();
            let ours = |script: &AnyObject| -> bool {
                let text: Option<Retained<NSString>> = msg_send![script, source];
                text.is_some_and(|t| {
                    let has: bool = msg_send![&*t, containsString: &*marker];
                    has
                })
            };
            let old: Vec<&Retained<AnyObject>> = all.iter().filter(|s| ours(s)).collect();
            let can: bool = msg_send![&*controller, respondsToSelector: objc2::sel!(_removeUserScript:)];
            if can {
                for script in &old {
                    let () = msg_send![&*controller, _removeUserScript: &***script];
                }
            } else if !old.is_empty() {
                let () = msg_send![&*controller, removeAllUserScripts];
                for script in all.iter().filter(|s| !ours(s)) {
                    let () = msg_send![&*controller, addUserScript: &**script];
                }
            }
            let source = NSString::from_str(source);
            let script: objc2::rc::Allocated<AnyObject> = msg_send![class!(WKUserScript), alloc];
            let script: Retained<AnyObject> = msg_send![script, initWithSource: &*source, injectionTime: 0isize, forMainFrameOnly: true];
            let () = msg_send![&*controller, addUserScript: &*script];
        }
    }

    /// The sites' choices changed (main thread): every tab's pages get them from now on, and
    /// the page a tab shows now hears its site's.
    pub fn refresh_notify() {
        let tabs: Vec<(String, Retained<AnyObject>)> = PROXIES.with(|p| p.borrow().iter().filter_map(|(tab, installed)| installed.web.load().map(|web| (tab.clone(), web))).collect());
        for (tab, web) in tabs {
            // A private tab's script never changes (its sites are always told "denied").
            if lock(&PRIVATE).contains(&tab) {
                continue;
            }
            swap_notify_script(&web, &notify_script(false));
            let site = page_site(&web);
            if !site.is_empty() {
                tell_page(&web, &site, notify_state(&tab, &site));
            }
        }
    }

    /// Pages may open windows without a click only on allowed sites (WebKit's own blocking;
    /// macOS lets every page do it by default). Set before each main-frame load and when the
    /// choices change.
    fn allow_popups(web: &AnyObject, allow: bool) {
        // SAFETY: WKWebView's public configuration → WKPreferences (the same object the webview
        // uses, not a copy), and its public setter.
        unsafe {
            let conf: Option<Retained<AnyObject>> = msg_send![web, configuration];
            let Some(conf) = conf else { return };
            let prefs: Option<Retained<AnyObject>> = msg_send![&*conf, preferences];
            if let Some(prefs) = prefs {
                let () = msg_send![&*prefs, setJavaScriptCanOpenWindowsAutomatically: Bool::new(allow)];
            }
        }
    }

    /// The site a navigation loads in the tab's main frame, None for frames and new windows.
    fn main_frame_site(action: &AnyObject) -> Option<String> {
        // SAFETY: WKNavigationAction's public targetFrame/request, WKFrameInfo's isMainFrame,
        // NSURLRequest's URL, NSURL's absoluteString.
        unsafe {
            let frame: Option<Retained<AnyObject>> = msg_send![action, targetFrame];
            let main: bool = msg_send![&*frame?, isMainFrame];
            if !main {
                return None;
            }
            let request: Option<Retained<AnyObject>> = msg_send![action, request];
            let url: Option<Retained<AnyObject>> = msg_send![&*request?, URL];
            let text: Option<Retained<NSString>> = msg_send![&*url?, absoluteString];
            Some(site_of(&text?.to_string()))
        }
    }

    pub fn refresh_popups() {
        let tabs: Vec<(String, Retained<AnyObject>)> = PROXIES.with(|p| p.borrow().iter().filter_map(|(tab, installed)| installed.web.load().map(|web| (tab.clone(), web))).collect());
        for (tab, web) in tabs {
            allow_popups(&web, popups_allowed(&tab, &page_site(&web)));
        }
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
                ask(&self.ivars().tab, what, origin_site(origin), "", "", false, Handler::Media(handler.copy()));
            }

            /// A site asks for your location (`navigator.geolocation`; WebKit's private delegate call,
            /// macOS 12+). Without it WebKit refused every site. macOS then asks once whether
            /// Forgor may use the location at all (Info.plist's usage text).
            #[unsafe(method(_webView:requestGeolocationPermissionForOrigin:initiatedByFrame:decisionHandler:))]
            fn location(&self, _web: &AnyObject, origin: &AnyObject, _frame: &AnyObject, handler: &Block<dyn Fn(isize)>) {
                ask(&self.ivars().tab, "location", origin_site(origin), "", "", false, Handler::Media(handler.copy()));
            }

            /// The same before macOS 12 (WebKit uses the call above where it has it).
            #[unsafe(method(_webView:requestGeolocationPermissionForFrame:decisionHandler:))]
            fn location_old(&self, _web: &AnyObject, frame: &AnyObject, handler: &Block<dyn Fn(Bool)>) {
                ask(&self.ivars().tab, "location", frame_host(frame), "", "", false, Handler::Confirm(handler.copy()));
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

            /// WebKit's PDF viewer's download button hands the file over whole (Safari asks where
            /// to save it); without this the button did nothing. Saved in Downloads like any download.
            #[unsafe(method(_webView:saveDataToFile:suggestedFilename:mimeType:originatingURL:))]
            fn save_data(&self, _web: &AnyObject, data: &AnyObject, name: &NSString, _mime: Option<&NSString>, url: Option<&AnyObject>) {
                // SAFETY: NSData's bytes/length, copied before returning; NSURL's absoluteString.
                let bytes = unsafe {
                    let len: usize = msg_send![data, length];
                    let ptr: *const u8 = msg_send![data, bytes];
                    if ptr.is_null() || len == 0 { Vec::new() } else { std::slice::from_raw_parts(ptr, len).to_vec() }
                };
                let url = url.map(|u| string(u, "absoluteString")).unwrap_or_default();
                if let Some(app) = APP.get() {
                    crate::downloads::save_data(app, "Browser", Some(self.ivars().tab.clone()), &name.to_string(), &url, bytes);
                }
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
        if let Some(site) = main_frame_site(action) {
            allow_popups(web, popups_allowed(tab, &site));
        }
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
    pub fn failing_url(error: &NSError) -> String {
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
            if let Some(controller) = controller_of(&web) {
                let name = NSString::from_str(MESSAGES);
                // SAFETY: WKUserContentController's public removeScriptMessageHandlerForName:.
                unsafe {
                    let () = msg_send![&*controller, removeScriptMessageHandlerForName: &*name];
                }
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
        allow_popups(web, false);
        listen(web, mtm, tab);
        crate::adblock::attach(web, tab);
        crate::browser_fill::attach(web, tab);
        crate::geolocation::attach(web);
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

    /// Deletes another webview's data store (a Keeper account removed: keeper_view.rs), macOS 14+.
    pub fn remove_store(id: [u8; 16]) {
        // SAFETY: WKWebsiteDataStore's public removeDataStoreForIdentifier:completionHandler: (macOS 14+),
        // checked first; the block takes the NSError (ignored: a store still in use stays).
        unsafe {
            let cls = class!(WKWebsiteDataStore);
            let has: Bool = msg_send![cls, respondsToSelector: objc2::sel!(removeDataStoreForIdentifier:completionHandler:)];
            if !has.as_bool() {
                return;
            }
            let uuid = NSUUID::from_bytes(id);
            let block = RcBlock::new(|_error: *mut AnyObject| {});
            let () = msg_send![cls, removeDataStoreForIdentifier: &*uuid, completionHandler: &*block];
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

/// A data record's name ("example.com") belongs to the host ("www.example.com"; a port after it doesn't count).
fn same_site(record: &str, host: &str) -> bool {
    let host = match host.rsplit_once(':') {
        Some((name, port)) if !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) => name,
        _ => host,
    };
    let (record, host) = (record.trim_start_matches('.').to_ascii_lowercase(), host.to_ascii_lowercase());
    !record.is_empty() && (host == record || host.ends_with(&format!(".{record}")))
}

// ------------------------------------------------------------------ used by browser_view.rs

pub(crate) fn set_app(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

pub(crate) fn app() -> Option<&'static AppHandle> {
    APP.get()
}

/// Puts Forgor's handlers in front of wry's (macOS; elsewhere WebKit/WebView2 keep their own).
/// `private`: a private tab (its sites never notify).
pub(crate) fn install(view: &Webview, tab: &str, private: bool) {
    if private {
        lock(&PRIVATE).insert(tab.to_string());
    } else {
        lock(&PRIVATE).remove(tab);
    }
    #[cfg(target_os = "macos")]
    {
        let tab = tab.to_string();
        let _ = crate::windows::with_webview(&view, move |wv| {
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
    lock(&PRIVATE).remove(tab);
    lock(&NOTIFIED).remove(tab);
    lock(&POPUPS_TOLD).remove(tab);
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

/// Which sites may show notifications, as the person chose (the main page keeps the choices
/// and sends them all at start and on every change): pages are told, and only an allowed
/// site's notifications get through.
pub(crate) fn set_notify_choices(app: &AppHandle, choices: BTreeMap<String, String>) {
    if !keep_notify_choices(choices) {
        return;
    }
    #[cfg(target_os = "macos")]
    let _ = app.run_on_main_thread(mac::refresh_notify);
    #[cfg(not(target_os = "macos"))]
    let _ = app;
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
    crate::windows::with_webview(&view, move |wv| {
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
        let _ = crate::windows::with_webview(&view, move |wv| {
            // SAFETY: on macOS `inner()` is the WKWebView, and this runs on the main thread.
            let web = unsafe { &*(wv.inner() as *const objc2::runtime::AnyObject) };
            mac::go_to(web, offset);
        });
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    view.eval(format!("history.go({offset})")).map_err(|e| e.to_string())
}

/// Deletes a webview data store by its identifier (macOS 14+; elsewhere nothing to do).
pub(crate) fn remove_store(app: &AppHandle, id: [u8; 16]) {
    #[cfg(target_os = "macos")]
    let _ = app.run_on_main_thread(move || mac::remove_store(id));
    #[cfg(not(target_os = "macos"))]
    let _ = (app, id);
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

#[cfg(target_os = "macos")]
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
        let _ = (app, since);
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
        // The site info's "Clear site data" names the site with its port.
        assert!(same_site("localhost", "localhost:3000"));
        assert!(same_site("example.com", "dev.example.com:8443"));
    }

    #[test]
    fn sites_are_named_like_their_pages_name_them() {
        assert_eq!(site_of("https://mail.example.com/inbox?a=1"), "mail.example.com");
        assert_eq!(site_of("http://localhost:3000/"), "localhost:3000");
        // The protocol's own port isn't part of it (`location.host` leaves it out too).
        assert_eq!(site_of("https://example.com:443/"), "example.com");
        assert_eq!(site_of("http://[::1]:8080/x"), "[::1]:8080");
        assert_eq!(site_of("about:blank"), "");
        assert_eq!(site_of("nonsense"), "");
    }

    #[test]
    fn only_allowed_sites_notify() {
        let choices = |list: &[(&str, &str)]| -> BTreeMap<String, String> { list.iter().map(|(h, c)| (h.to_string(), c.to_string())).collect() };
        // Everything about the sites' choices in one test: the list is shared.
        assert!(keep_notify_choices(choices(&[("chat.example", "allow"), ("ads.example", "block"), ("odd.example", "maybe"), ("bad host", "allow"), ("__proto__", "allow")])));
        // The same list again changes nothing (no scripts swapped).
        assert!(!keep_notify_choices(choices(&[("chat.example", "allow"), ("ads.example", "block"), ("__proto__", "allow")])));
        assert_eq!(notify_state("n1", "chat.example"), "granted");
        assert_eq!(notify_state("n1", "ads.example"), "denied");
        assert_eq!(notify_state("n1", "odd.example"), "default");
        assert_eq!(notify_state("n1", "bad host"), "default");
        assert_eq!(notify_state("n1", "new.example"), "default");

        // What the page is told when it loads: the choices as pairs (a name like __proto__ is just a site).
        let script = notify_script(false);
        assert!(script.starts_with(NOTIFY_MARKER));
        if cfg!(target_os = "macos") {
            assert!(script.contains(r#"new Map([["__proto__","granted"],["ads.example","denied"],["chat.example","granted"]])"#), "{script}");
            assert!(script.contains("const OFF = false;"));
        }
        // A private tab's pages hear "denied" and no site names.
        let private = notify_script(true);
        assert!(private.contains("new Map([])") && private.contains("const OFF = true;") && !private.contains("chat.example"));
        assert!(!script.contains("__SITES__") && !script.contains("__OFF__") && !private.contains("__SITES__"));

        // Allowed: it gets through, cleaned up. Blocked, not asked or in a private tab: never.
        assert_eq!(site_notifies("n1", "chat.example", "  Bob\u{7}\n says ", "hi\tthere\n\nall"), Some(("Bob says".into(), "hi there all".into())));
        assert_eq!(site_notifies("n1", "ads.example", "Buy", "now"), None);
        assert_eq!(site_notifies("n1", "new.example", "Hello", ""), None);
        lock(&PRIVATE).insert("n-private".into());
        assert_eq!(notify_state("n-private", "chat.example"), "denied");
        assert_eq!(site_notifies("n-private", "chat.example", "Hello", ""), None);
        lock(&PRIVATE).remove("n-private");
        // Nothing to show isn't a notification (and doesn't count towards the limit).
        assert_eq!(site_notifies("n2", "chat.example", " \n ", ""), None);
        // A few at a time per tab; another tab has its own count.
        for i in 0..NOTIFY_LIMIT {
            assert!(site_notifies("n2", "chat.example", &format!("Message {i}"), "").is_some());
        }
        assert_eq!(site_notifies("n2", "chat.example", "One too many", ""), None);
        assert!(site_notifies("n3", "chat.example", "Another tab", "").is_some());
        // Long text is cut.
        let (title, body) = site_notifies("n4", "chat.example", &"t".repeat(500), &"b".repeat(5000)).unwrap();
        assert_eq!((title.chars().count(), body.chars().count()), (MAX_TITLE, MAX_BODY));
        for tab in ["n1", "n2", "n3", "n4"] {
            lock(&NOTIFIED).remove(tab);
        }
    }

    #[test]
    fn pop_ups_only_where_allowed() {
        assert!(keep_popup_choices(vec!["games.example".into(), "bad host".into()], vec!["chat.example".into()], vec!["games.example".into()]));
        assert!(!keep_popup_choices(vec!["games.example".into()], vec!["chat.example".into()], vec!["games.example".into()]));
        assert!(popups_allowed("p1", "games.example"));
        assert!(!popups_allowed("p1", "chat.example"));
        assert!(!popups_allowed("p1", "bad host"));
        // A private tab: its own choices first.
        lock(&PRIVATE).insert("p2".into());
        assert!(popups_allowed("p2", "chat.example"));
        assert!(!popups_allowed("p2", "games.example"));
        lock(&PRIVATE).remove("p2");
        // What the main page hears about a blocked one.
        assert_eq!(popup_url("https://ads.example/x?y=1"), "https://ads.example/x?y=1");
        assert_eq!(popup_url("about:blank"), "");
        assert_eq!(popup_url("javascript:alert(1)"), "");
        assert!(matches!(page_message(r#"{"kind":"popup-blocked","url":"https://a.example/"}"#), Some(Said::PopupBlocked { url }) if url == "https://a.example/"));
        for _ in 0..POPUP_LIMIT {
            assert!(may_tell_popup("p3"));
        }
        assert!(!may_tell_popup("p3"));
        lock(&POPUPS_TOLD).remove("p3");
        keep_popup_choices(vec![], vec![], vec![]);
    }

    #[test]
    fn a_page_can_only_say_what_is_listed() {
        assert_eq!(page_message(r#"{"kind":"notify-ask"}"#), Some(Said::NotifyAsk));
        assert_eq!(page_message(r#"{"kind":"notify","title":"Hi","body":"there","extra":1}"#), Some(Said::Notify { title: "Hi".into(), body: "there".into(), silent: false }));
        assert_eq!(page_message(r#"{"kind":"notify","title":"Hi","silent":true}"#), Some(Said::Notify { title: "Hi".into(), body: String::new(), silent: true }));
        assert_eq!(page_message(r#"{"kind":"notify"}"#), Some(Said::Notify { title: String::new(), body: String::new(), silent: false }));
        for bad in [r#"{"kind":"shortcut","id":"close-tab"}"#, r#"{"kind":"notify","title":5}"#, r#"{"kind":"notify","silent":"yes"}"#, r#"{"title":"Hi"}"#, "notify", "", "[]", "null"] {
            assert_eq!(page_message(bad), None, "{bad}");
        }
        let long = format!(r#"{{"kind":"notify","title":"{}"}}"#, "x".repeat(MAX_MESSAGE));
        assert_eq!(page_message(&long), None);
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
