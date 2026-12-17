//! Keeper's own web vault (keepersecurity.com/vault, or the account's region) in a panel under
//! the Keeper button of the Browser's toolbar, like Proton Pass's (proton_view.rs; slack_view.rs
//! explains the safety model: a remote page with no capabilities, commands that only answer the
//! main webview). No autofill: the person's choice.
//!
//! Several accounts (clients use Keeper, and Keeper's own extension holds one): one webview per
//! account (label `keeper-<account>`), each with a website data store of its own (macOS 14+), so
//! every account stays signed in side by side. Made the first time its panel shows, kept after.
//!
//! The panel follows a company's single sign-on (any https page loads in place, as sign-in
//! redirects need); new windows (a login's website) open in the default browser, Keeper's own in place.

use std::collections::HashMap;
use std::sync::Mutex;

use sha2::{Digest, Sha256};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewBuilder, WebviewUrl};
use crate::access::only_main;


const PREFIX: &str = "keeper-";

/// An account's id as the page names it: short, plain.
fn valid_account(id: &str) -> bool {
    !id.is_empty() && id.len() <= 16 && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

pub fn is_label(label: &str) -> bool {
    label.strip_prefix(PREFIX).is_some_and(valid_account)
}

fn label(account: &str) -> String {
    format!("{PREFIX}{account}")
}

/// Keeper's data centers: the web vault of each.
fn vault_url(region: &str) -> Option<&'static str> {
    Some(match region {
        "us" => "https://keepersecurity.com/vault/",
        "eu" => "https://keepersecurity.eu/vault/",
        "au" => "https://keepersecurity.com.au/vault/",
        "ca" => "https://keepersecurity.ca/vault/",
        "jp" => "https://keepersecurity.jp/vault/",
        _ => return None,
    })
}

fn keeper_site(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("");
    url.scheme() == "https"
        && ["keepersecurity.com", "keepersecurity.eu", "keepersecurity.com.au", "keepersecurity.ca", "keepersecurity.jp"]
            .iter()
            .any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

fn navigation_allowed(app: &AppHandle, label: &str, url: &Url) -> bool {
    match url.scheme() {
        // Keeper, and a company's sign-in pages on the way (Microsoft, Google, Okta…).
        "https" | "about" | "blob" | "data" => true,
        _ => {
            crate::app_links::elsewhere(app, label, None, url);
            false
        }
    }
}

/// Safari's: it's WebKit, and Keeper's web vault supports Safari.
#[cfg(target_os = "macos")]
fn user_agent() -> Option<String> {
    Some("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15".into())
}
#[cfg(not(target_os = "macos"))]
fn user_agent() -> Option<String> {
    None
}

/// The account's own cookies and site data, never shared with another account or the browser tabs.
fn store_of(account: &str) -> [u8; 16] {
    let hash = Sha256::digest(format!("forgor-keeper:{account}").as_bytes());
    let mut id = [0u8; 16];
    id.copy_from_slice(&hash[..16]);
    id
}

static CREATING: Mutex<()> = Mutex::new(());
/// Each made webview's region, and the search to type again when its page (re)loads.
static REGIONS: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
static SEARCH: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn type_search(view: &Webview, text: &str) {
    let _ = view.eval(crate::proton_view::SEARCH_SCRIPT.replace("__TEXT__", &serde_json::to_string(text).unwrap_or_default()));
}

fn ensure(app: &AppHandle, account: &str, region: &str) -> Result<Webview, String> {
    if !valid_account(account) {
        return Err("Not a Keeper account.".into());
    }
    let home: Url = vault_url(region).ok_or("Not a Keeper region.")?.parse().map_err(|e: url::ParseError| e.to_string())?;
    let _creating = lock(&CREATING);
    let name = label(account);
    if let Some(view) = app.get_webview(&name) {
        // The region changed in the settings: that data center's vault.
        let mut regions = lock(&REGIONS);
        let map = regions.get_or_insert_with(HashMap::new);
        if map.get(account).map(String::as_str) != Some(region) {
            map.insert(account.to_string(), region.to_string());
            view.navigate(home).map_err(|e| e.to_string())?;
        }
        return Ok(view);
    }
    let window = app.get_window("main").ok_or("No main window.")?;
    let nav_app = app.clone();
    let popup_app = app.clone();
    let popup_label = name.clone();
    let nav_label = name.clone();
    let load_account = account.to_string();
    let mut builder = WebviewBuilder::new(&name, WebviewUrl::External(home))
        .devtools(cfg!(debug_assertions))
        .disable_drag_drop_handler()
        .on_navigation(move |url| navigation_allowed(&nav_app, &nav_label, url))
        .on_page_load(move |view, payload| {
            if let tauri::webview::PageLoadEvent::Finished = payload.event() {
                let text = lock(&SEARCH).as_ref().and_then(|m| m.get(&load_account).cloned()).unwrap_or_default();
                if !text.is_empty() {
                    type_search(&view, &text);
                }
            }
        })
        .on_download(crate::downloads::handler(app.clone(), "Keeper"))
        // The page's own alert/confirm/prompt (Tauri's dialog plugin answered confirm with yes).
        .initialization_script(crate::page_dialogs::NATIVE_DIALOGS_SCRIPT)
        .on_new_window(move |url, _| {
            if keeper_site(&url) {
                if let Some(view) = popup_app.get_webview(&popup_label) {
                    let _ = view.navigate(url);
                }
            } else {
                crate::app_links::elsewhere(&popup_app, &popup_label, None, &url);
            }
            tauri::webview::NewWindowResponse::Deny
        })
        .data_store_identifier(store_of(account));
    if let Some(ua) = user_agent() {
        builder = builder.user_agent(&ua);
    }
    let view = window.add_child(builder, LogicalPosition::new(0.0, 0.0), LogicalSize::new(720.0, 480.0)).map_err(|e| e.to_string())?;
    crate::page_dialogs::attach(&view, "Keeper");
    crate::browser_fill::attach_view(&view);
    crate::code_view::park(&view)?;
    lock(&REGIONS).get_or_insert_with(HashMap::new).insert(account.to_string(), region.to_string());
    Ok(view)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn keeper_view_place(app: AppHandle, webview: Webview, account: String, region: String, x: f64, y: f64, width: f64, height: f64, viewport: f64, window: Option<String>) -> Result<(), String> {
    only_main(&webview)?;
    let view = ensure(&app, &account, &region)?;
    let window = crate::windows::host(&app, window.as_deref())?;
    crate::windows::place(&view, &window, x, y, width, height, viewport)
}

/// The panel opened on a site: the vault's search gets its domain ("" leaves the search as it is).
#[tauri::command]
pub async fn keeper_view_search(app: AppHandle, webview: Webview, account: String, region: String, text: String) -> Result<(), String> {
    only_main(&webview)?;
    if !crate::proton_view::valid_search(&text) {
        return Err("Not a site's name.".into());
    }
    if !valid_account(&account) {
        return Err("Not a Keeper account.".into());
    }
    lock(&SEARCH).get_or_insert_with(HashMap::new).insert(account.clone(), text.clone());
    if !text.is_empty() {
        type_search(&ensure(&app, &account, &region)?, &text);
    }
    Ok(())
}

#[tauri::command]
pub async fn keeper_view_hide(app: AppHandle, webview: Webview, account: String) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = valid_account(&account).then(|| app.get_webview(&label(&account))).flatten() {
        crate::code_view::park(&view)?;
        crate::windows::focus_page(&app, &view);
    }
    Ok(())
}

#[tauri::command]
pub async fn keeper_view_reload(app: AppHandle, webview: Webview, account: String) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = valid_account(&account).then(|| app.get_webview(&label(&account))).flatten() {
        view.eval("location.reload()").map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// An account removed (`account`), or the plugin/Browser switched off (none): its page(s) go.
#[tauri::command]
pub async fn keeper_view_close(app: AppHandle, webview: Webview, account: Option<String>) -> Result<(), String> {
    only_main(&webview)?;
    for (name, view) in app.webviews() {
        let Some(id) = name.strip_prefix(PREFIX) else { continue };
        if valid_account(id) && account.as_deref().is_none_or(|a| a == id) {
            crate::windows::close_webview(&view).map_err(|e| e.to_string())?;
            if let Some(map) = lock(&REGIONS).as_mut() {
                map.remove(id);
            }
        }
    }
    Ok(())
}

/// An account removed: its cookies and site data go too, so a later account doesn't find it signed in.
#[tauri::command]
pub async fn keeper_view_forget(app: AppHandle, webview: Webview, account: String) -> Result<(), String> {
    only_main(&webview)?;
    if !valid_account(&account) {
        return Err("Not a Keeper account.".into());
    }
    if let Some(view) = app.get_webview(&label(&account)) {
        crate::windows::close_webview(&view).map_err(|e| e.to_string())?;
        std::thread::sleep(std::time::Duration::from_millis(500));
    }
    crate::browser_page::remove_store(&app, store_of(&account));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accounts_and_labels() {
        assert!(valid_account("main") && valid_account("a1b2"));
        for no in ["", "Main", "a-b", "../x", &"a".repeat(17)] {
            assert!(!valid_account(no), "{no}");
        }
        assert!(is_label("keeper-main"));
        assert!(!is_label("keeper-") && !is_label("proton") && !is_label("keeper-A"));
        assert_ne!(store_of("main"), store_of("client"));
        assert_ne!(store_of("main"), crate::browser_page::STORE);
    }

    #[test]
    fn regions_and_sites() {
        assert_eq!(vault_url("eu"), Some("https://keepersecurity.eu/vault/"));
        assert_eq!(vault_url("xx"), None);
        for ok in ["https://keepersecurity.com/vault/", "https://keepersecurity.eu/vault/#x", "https://docs.keepersecurity.com/"] {
            assert!(keeper_site(&ok.parse().unwrap()), "{ok}");
        }
        for no in ["http://keepersecurity.com/", "https://keepersecurity.com.evil.example/", "https://notkeepersecurity.com/"] {
            assert!(!keeper_site(&no.parse().unwrap()), "{no}");
        }
    }
}
