//! A middle click on a link in a site's tab (Slack, Gmail, Calendar, Meet,
//! HubSpot, T3 Code): WebKit has no "open in a new tab" of its own (it would
//! follow the link in place), so `script` catches the click and the page
//! tries to open a `forgor-link://open?u=…` address, which the tab's
//! `on_navigation` cancels and hands to `handle`. That tells the main page
//! (`link://open`), which opens the link the way Forgor opens links (Slack's
//! in Slack's tab, others in a browser tab next to this one, or the default
//! browser). These pages have no Tauri commands, and a page asking this can
//! only open web addresses in tabs, a few at a time. Browser tabs do the same
//! through their own script (`browser_view.rs`).

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use url::Url;

const SCHEME: &str = "forgor-link";
pub const EVENT: &str = "link://open";

/// At most this many links per tab in `WINDOW` (a page can't open tabs without end).
const LIMIT: usize = 10;
const WINDOW: Duration = Duration::from_secs(10);

/// The page script (every frame; frames hand the link to the top page).
/// `own_links`: links to the page's own site are left to it (T3 Code's
/// threads are its own pages, not something to open elsewhere).
pub fn script(own_links: bool) -> String {
    SCRIPT.replace("OWN_LINKS", if own_links { "true" } else { "false" })
}

const SCRIPT: &str = r#"
(() => {
  if (window.__forgorMiddleClick) return;
  window.__forgorMiddleClick = true;
  const top = window.top === window;
  const tell = (href) => {
    if (top) { try { location.href = "forgor-link://open?u=" + encodeURIComponent(href); } catch (_) {} }
    else { try { window.top.postMessage({ forgorLink: href }, "*"); } catch (_) {} }
  };
  if (top) {
    window.addEventListener("message", (e) => {
      const href = e.data && e.data.forgorLink;
      if (typeof href === "string" && /^https?:\/\//i.test(href)) tell(href);
    });
  }
  let last = { href: "", at: 0 };
  // auxclick where WebKit sends it, click (button 1) where it doesn't: whichever comes first.
  const middle = (e) => {
    if (e.button !== 1 || e.defaultPrevented) return;
    const path = e.composedPath ? e.composedPath() : [e.target];
    const a = path.find((n) => n && n.tagName === "A" && typeof n.href === "string" && n.href);
    if (!a || !/^https?:$/.test(a.protocol)) return;
    if (OWN_LINKS && a.origin === location.origin) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const now = Date.now();
    if (last.href === a.href && now - last.at < 500) return;
    last = { href: a.href, at: now };
    tell(a.href);
  };
  window.addEventListener("auxclick", middle, true);
  window.addEventListener("click", middle, true);
  // No autoscroll / paste on the press itself.
  window.addEventListener("mousedown", (e) => {
    if (e.button !== 1) return;
    const path = e.composedPath ? e.composedPath() : [e.target];
    if (path.some((n) => n && n.tagName === "A" && n.href)) e.preventDefault();
  }, true);
})();
"#;

#[derive(Serialize, Clone)]
struct LinkOpen {
    url: String,
    /// The tab's webview (`slack`, `gmail`, `calendar`, `meet`, `hubspot`, `code`).
    from: String,
}

/// True when `url` is the page asking for a link (cancel the navigation); the
/// link then goes to the main page, when it's a web address and the tab isn't
/// over its limit.
pub fn handle(app: &AppHandle, from: &str, url: &Url) -> bool {
    let Some(asked) = asked(url) else { return false };
    if let Some(link) = asked {
        pass(app, from, &link);
    }
    true
}

/// None: not a `forgor-link:` address. Some(None): one, but not for a web address.
pub fn asked(url: &Url) -> Option<Option<Url>> {
    (url.scheme() == SCHEME).then(|| link_of(url))
}

/// Hands a middle-clicked link to the main page (unless the tab is over its limit).
pub fn pass(app: &AppHandle, from: &str, link: &Url) {
    if may_open(from) {
        let _ = app.emit_to("main", EVENT, LinkOpen { url: link.to_string(), from: from.to_string() });
    }
}

/// The web address a `forgor-link://open?u=…` asks for.
fn link_of(url: &Url) -> Option<Url> {
    if url.host_str() != Some("open") {
        return None;
    }
    let raw = url.query_pairs().find(|(k, _)| k == "u").map(|(_, v)| v.into_owned())?;
    if raw.len() > 8192 {
        return None;
    }
    let link = Url::parse(&raw).ok()?;
    matches!(link.scheme(), "http" | "https").then_some(link)
}

fn may_open(from: &str) -> bool {
    static OPENED: Mutex<Option<HashMap<String, Vec<Instant>>>> = Mutex::new(None);
    let mut opened = OPENED.lock().unwrap_or_else(|e| e.into_inner());
    let times = opened.get_or_insert_with(HashMap::new).entry(from.to_string()).or_default();
    let now = Instant::now();
    times.retain(|t| now.duration_since(*t) < WINDOW);
    if times.len() >= LIMIT {
        return false;
    }
    times.push(now);
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_addresses_are_passed_on() {
        let ask = |u: &str| link_of(&Url::parse(&format!("forgor-link://open?u={}", urlencoding(u))).unwrap()).map(|l| l.to_string());
        assert_eq!(ask("https://example.com/a?b=1").as_deref(), Some("https://example.com/a?b=1"));
        assert_eq!(ask("http://localhost:3000/").as_deref(), Some("http://localhost:3000/"));
        for bad in ["javascript:alert(1)", "file:///etc/passwd", "tauri://localhost", "forgor-link://open?u=x", "example.com", ""] {
            assert_eq!(ask(bad), None, "{bad}");
        }
        assert_eq!(link_of(&Url::parse("forgor-link://other?u=https%3A%2F%2Fexample.com").unwrap()), None);
    }

    #[test]
    fn a_page_cannot_open_tabs_without_end() {
        for _ in 0..LIMIT {
            assert!(may_open("test-limit"));
        }
        assert!(!may_open("test-limit"));
        assert!(may_open("test-other"));
    }

    #[test]
    fn t3_keeps_its_own_links() {
        assert!(script(true).contains("if (true && a.origin"));
        assert!(script(false).contains("if (false && a.origin"));
    }

    fn urlencoding(s: &str) -> String {
        url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
    }
}
