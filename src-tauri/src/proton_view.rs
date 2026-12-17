//! Proton Pass's own web app (pass.proton.me) in a child webview, shown in a
//! panel under the Proton button of the Browser's toolbar (a try-out: if it
//! looks right it stays, else Forgor draws its own panel). Built like the
//! Calendar tab (calendar_view.rs; slack_view.rs explains the safety model: a
//! remote page with no capabilities, commands that only answer the main
//! webview). Made the first time the panel opens and kept, so it stays signed in
//! and opens instantly after that.
//!
//! It keeps to Proton's own sites (pass.proton.me, the account and sign-in
//! pages on proton.me); any other address (a login's website) opens in the
//! default browser. Its page has no Tauri access: nothing in it reaches Forgor.

use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewBuilder, WebviewUrl};
use crate::access::only_main;


pub const LABEL: &str = "proton";
const HOME: &str = "https://pass.proton.me/";

/// Proton's own pages: Pass, the account and sign-in pages, and proton.me itself.
fn proton_site(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("");
    url.scheme() == "https" && (host == "proton.me" || host.ends_with(".proton.me"))
}

fn navigation_allowed(app: &AppHandle, url: &Url) -> bool {
    match url.scheme() {
        "about" | "blob" | "data" => true,
        _ if proton_site(url) => true,
        _ => {
            crate::app_links::elsewhere(app, LABEL, None, url);
            false
        }
    }
}

/// Safari's: it's WebKit, and Proton supports Safari.
#[cfg(target_os = "macos")]
fn user_agent() -> Option<String> {
    Some("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15".into())
}
#[cfg(not(target_os = "macos"))]
fn user_agent() -> Option<String> {
    None
}

static CREATING: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Proton Pass's command line is signing in on its page in this panel (passwords.rs): one sign-in
/// for both, since the account page's cookies also sign Pass's web app in.
static SIGNING_IN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Shows `pass-cli login`'s sign-in page (checked by the caller: https://account.proton.me/…) in the panel.
pub fn show_sign_in(app: &AppHandle, page: &Url) -> Result<(), String> {
    let view = ensure(app)?;
    SIGNING_IN.store(true, std::sync::atomic::Ordering::Relaxed);
    view.navigate(page.clone()).map_err(|e| e.to_string())
}

/// `pass-cli login` ended: the panel goes back to Pass (signed in through the account's cookies).
pub fn sign_in_done(app: &AppHandle) {
    if SIGNING_IN.swap(false, std::sync::atomic::Ordering::Relaxed) {
        if let (Some(view), Ok(home)) = (app.get_webview(LABEL), HOME.parse::<Url>()) {
            let _ = view.navigate(home);
        }
    }
}

/// The search the panel was opened with, typed again when Proton's page (re)loads: on the first
/// open the page isn't there yet, and signing in loads it anew.
static SEARCH: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

/// Types `__TEXT__` into Pass's search box ("Search in all items…"), the way typing would (React
/// only notices the input event after the native setter), waiting up to 10 s for the box to exist.
pub(crate) const SEARCH_SCRIPT: &str = r#"(() => {
  const text = __TEXT__;
  let tries = 0;
  const go = () => {
    const box = document.querySelector('input[type="search"], input[placeholder^="Search" i]');
    if (!box) { if (++tries < 40) setTimeout(go, 250); return; }
    if (box.value === text) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.dispatchEvent(new Event("change", { bubbles: true }));
  };
  go();
})();"#;

/// A site's name as the search gets it: letters, digits, dots, dashes, a port.
pub(crate) fn valid_search(text: &str) -> bool {
    text.len() <= 253 && text.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b':'))
}

fn type_search(view: &Webview, text: &str) {
    let _ = view.eval(SEARCH_SCRIPT.replace("__TEXT__", &serde_json::to_string(text).unwrap_or_default()));
}

fn ensure(app: &AppHandle) -> Result<Webview, String> {
    let _creating = CREATING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(view) = app.get_webview(LABEL) {
        return Ok(view);
    }
    let window = app.get_window("main").ok_or("No main window.")?;
    let nav_app = app.clone();
    let popup_app = app.clone();
    let mut builder = WebviewBuilder::new(LABEL, WebviewUrl::External(HOME.parse().map_err(|e: url::ParseError| e.to_string())?))
        .devtools(cfg!(debug_assertions))
        .disable_drag_drop_handler()
        .on_navigation(move |url| navigation_allowed(&nav_app, url))
        .on_page_load(|view, payload| {
            if let tauri::webview::PageLoadEvent::Finished = payload.event() {
                let text = SEARCH.lock().unwrap_or_else(|e| e.into_inner()).clone();
                if !text.is_empty() {
                    type_search(&view, &text);
                }
            }
        })
        .on_download(crate::downloads::handler(app.clone(), "Proton Pass"))
        // The page's own alert/confirm/prompt (Tauri's dialog plugin answered confirm with yes).
        .initialization_script(crate::page_dialogs::NATIVE_DIALOGS_SCRIPT)
        // A login's website ("open in a new tab"): the browser. Proton's own windows (sign-in) stay here.
        .on_new_window(move |url, _| {
            if proton_site(&url) {
                if let Some(view) = popup_app.get_webview(LABEL) {
                    let _ = view.navigate(url);
                }
            } else {
                crate::app_links::elsewhere(&popup_app, LABEL, None, &url);
            }
            tauri::webview::NewWindowResponse::Deny
        });
    if let Some(ua) = user_agent() {
        builder = builder.user_agent(&ua);
    }
    let view = window.add_child(builder, LogicalPosition::new(0.0, 0.0), LogicalSize::new(720.0, 480.0)).map_err(|e| e.to_string())?;
    crate::page_dialogs::attach(&view, "Proton Pass");
    crate::code_view::park(&view)?;
    Ok(view)
}

#[tauri::command]
pub async fn proton_view_place(app: AppHandle, webview: Webview, x: f64, y: f64, width: f64, height: f64, viewport: f64, window: Option<String>) -> Result<(), String> {
    only_main(&webview)?;
    let view = ensure(&app)?;
    let window = crate::windows::host(&app, window.as_deref())?;
    crate::windows::place(&view, &window, x, y, width, height, viewport)
}

/// The panel opened on a site: Pass's search shows its logins (`text`: the site's domain; "" leaves the search as it is).
#[tauri::command]
pub async fn proton_view_search(app: AppHandle, webview: Webview, text: String) -> Result<(), String> {
    only_main(&webview)?;
    if !valid_search(&text) {
        return Err("Not a site's name.".into());
    }
    *SEARCH.lock().unwrap_or_else(|e| e.into_inner()) = text.clone();
    if !text.is_empty() {
        type_search(&ensure(&app)?, &text);
    }
    Ok(())
}

#[tauri::command]
pub async fn proton_view_hide(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        crate::code_view::park(&view)?;
        crate::windows::focus_page(&app, &view);
    }
    Ok(())
}

#[tauri::command]
pub async fn proton_view_reload(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        view.eval("location.reload()").map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The Browser was switched off: the page goes.
#[tauri::command]
pub async fn proton_view_close(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        crate::windows::close_webview(&view).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_search_is_only_ever_a_sites_name() {
        for ok in ["exactonline.nl", "localhost:3000", "a-b.example.co.uk", ""] {
            assert!(valid_search(ok), "{ok}");
        }
        for no in ["\"); alert(1); (\"", "a b", "x<y", &"a".repeat(254)] {
            assert!(!valid_search(no), "{no}");
        }
        assert!(SEARCH_SCRIPT.replace("__TEXT__", &serde_json::to_string("exactonline.nl").unwrap()).contains(r#"const text = "exactonline.nl";"#));
    }

    #[test]
    fn keeps_to_protons_own_sites() {
        for ok in ["https://pass.proton.me/u/0", "https://account.proton.me/login", "https://proton.me/pass"] {
            assert!(proton_site(&ok.parse().unwrap()), "{ok}");
        }
        for no in ["http://pass.proton.me/", "https://proton.me.evil.example/", "https://notproton.me/", "https://github.com/login"] {
            assert!(!proton_site(&no.parse().unwrap()), "{no}");
        }
    }
}
