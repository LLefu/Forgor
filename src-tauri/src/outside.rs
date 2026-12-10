//! The one way a child webview's page opens something in the default browser.
//!
//! Pages decide when that happens (a redirect, a link, a new window), so a page that keeps
//! redirecting could open the browser forever: a signed-out Gmail tab bounced between
//! mail.google.com and Google's Workspace page and opened tens of thousands of browser tabs
//! (Dec 2026). So: the same address at most once per `SAME_WINDOW`, and at most `BURST` in
//! `BURST_WINDOW` and `PER_MINUTE` a minute overall; the rest is dropped (with a warning).

use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::AppHandle;
use url::Url;

const SAME_WINDOW: Duration = Duration::from_secs(30);
const BURST: usize = 3;
const BURST_WINDOW: Duration = Duration::from_secs(5);
const PER_MINUTE: usize = 10;
const MINUTE: Duration = Duration::from_secs(60);

#[derive(Default)]
struct Opened {
    recent: VecDeque<(Instant, String)>,
}

impl Opened {
    /// Whether `address` may open now; remembers it when so.
    fn allow(&mut self, address: &str, now: Instant) -> bool {
        while self.recent.front().is_some_and(|(at, _)| now.duration_since(*at) > MINUTE.max(SAME_WINDOW)) {
            self.recent.pop_front();
        }
        let within = |d: Duration| self.recent.iter().filter(|(at, _)| now.duration_since(*at) <= d).count();
        let same = self.recent.iter().any(|(at, a)| a == address && now.duration_since(*at) <= SAME_WINDOW);
        if same || within(BURST_WINDOW) >= BURST || within(MINUTE) >= PER_MINUTE {
            return false;
        }
        self.recent.push_back((now, address.to_string()));
        true
    }
}

static OPENED: Mutex<Option<Opened>> = Mutex::new(None);

/// The address without its fragment: a redirect loop may only change the `#`.
fn key(url: &Url) -> String {
    let mut u = url.clone();
    u.set_fragment(None);
    u.to_string()
}

/// Opens a web or mail address in the default browser, unless too many went out just now.
pub(crate) fn open_outside(app: &AppHandle, url: &Url) {
    if !matches!(url.scheme(), "http" | "https" | "mailto") {
        return;
    }
    // Forgor is the default browser itself: straight to its tabs (what macOS would do anyway).
    if url.scheme() != "mailto" && crate::default_browser::is_default() {
        crate::default_browser::receive(app, [url.to_string()]);
        return;
    }
    let allowed = {
        let mut opened = OPENED.lock().unwrap_or_else(|e| e.into_inner());
        opened.get_or_insert_with(Opened::default).allow(&key(url), Instant::now())
    };
    if !allowed {
        eprintln!("[outside] not opening {} in the browser: too many just now", url.host_str().unwrap_or(url.scheme()));
        return;
    }
    use tauri_plugin_opener::OpenerExt;
    let _ = app.opener().open_url(url.as_str(), None::<&str>);
}

/// Google's signed-out landing pages: mail.google.com / calendar.google.com send a signed-out
/// session there. They are not a page the user asked for, so the tab goes to Google's sign-in
/// instead of opening them in the browser (which, going back, redirected again: the loop).
pub(crate) fn google_signed_out(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("");
    let path = url.path();
    host == "workspace.google.com"
        || (host == "www.google.com" && (path.contains("/gmail/") || path.contains("/calendar/") || path.starts_with("/intl/")))
}

/// Google's sign-in page that comes back to `service_home`.
pub(crate) fn google_sign_in(service_home: &str) -> String {
    let mut url = Url::parse("https://accounts.google.com/ServiceLogin").expect("fixed address");
    url.query_pairs_mut().append_pair("continue", service_home);
    url.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_redirect_loop_opens_the_browser_once() {
        let mut o = Opened::default();
        let t = Instant::now();
        assert!(o.allow("https://workspace.google.com/", t));
        for i in 1..10_000u64 {
            assert!(!o.allow("https://workspace.google.com/", t + Duration::from_millis(i)));
        }
    }

    #[test]
    fn bursts_and_minutes_are_capped() {
        let mut o = Opened::default();
        let t = Instant::now();
        let n = (0..100).filter(|i| o.allow(&format!("https://a.example/{i}"), t + Duration::from_millis(*i))).count();
        assert_eq!(n, BURST);
        let mut o = Opened::default();
        let n = (0..30u64).filter(|i| o.allow(&format!("https://a.example/{i}"), t + Duration::from_secs(i * 2))).count();
        assert_eq!(n, PER_MINUTE);
        // Normal use: a link now and then always opens.
        let mut o = Opened::default();
        assert!((0..20u64).all(|i| o.allow(&format!("https://a.example/{i}"), t + Duration::from_secs(i * 10))));
    }

    #[test]
    fn signed_out_pages_are_recognised() {
        let u = |s: &str| Url::parse(s).unwrap();
        assert!(google_signed_out(&u("https://workspace.google.com/intl/en/gmail/")));
        assert!(google_signed_out(&u("https://www.google.com/intl/nl/gmail/about/")));
        assert!(!google_signed_out(&u("https://www.google.com/search?q=x")));
        assert!(!google_signed_out(&u("https://drive.google.com/")));
        assert!(google_sign_in("https://mail.google.com/mail/").starts_with("https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmail.google.com"));
    }
}
