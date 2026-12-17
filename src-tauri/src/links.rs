//! "Open N links" on a todo: its web links in one new window of the default
//! browser (the user's choice over tabs in whatever window is in front).
//! Slack and Gmail links never get here: the page opens those in Forgor's tabs.

#[cfg(target_os = "macos")]
use std::process::Command;

use tauri::{AppHandle, Url, Webview};
use tauri_plugin_opener::OpenerExt;

/// More than this is refused (the page asks before sending over 10).
const MAX_LINKS: usize = 50;

/// Only plain web addresses, without a login in them.
fn web_links(urls: &[String]) -> Result<Vec<Url>, String> {
    if urls.is_empty() || urls.len() > MAX_LINKS {
        return Err(format!("Between 1 and {MAX_LINKS} links."));
    }
    urls.iter()
        .map(|u| {
            let url = Url::parse(u).map_err(|_| format!("Not a web link: {u}"))?;
            if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() {
                return Err(format!("Not a web link: {u}"));
            }
            Ok(url)
        })
        .collect()
}

/// How a browser opens several addresses in a new window of its own.
#[derive(Debug, PartialEq)]
enum Family {
    /// Chrome, Edge, Brave, Vivaldi, Opera, Chromium: `--new-window a b c`.
    Chromium,
    /// `-new-window a` then the others as tabs in it.
    Firefox,
    /// AppleScript: a new document, then tabs.
    Safari,
    Other,
}

fn family(bundle_id: &str) -> Family {
    let id = bundle_id.to_ascii_lowercase();
    if ["com.google.chrome", "com.microsoft.edgemac", "com.brave.browser", "com.vivaldi.vivaldi", "com.operasoftware.opera", "org.chromium.chromium"].iter().any(|b| id.starts_with(b)) {
        Family::Chromium
    } else if id.starts_with("org.mozilla.firefox") {
        Family::Firefox
    } else if id == "com.apple.safari" {
        Family::Safari
    } else {
        Family::Other
    }
}

#[tauri::command]
pub async fn open_links_window(app: AppHandle, webview: Webview, urls: Vec<String>) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("Not allowed from this page.".into());
    }
    let urls = web_links(&urls)?;
    #[cfg(target_os = "macos")]
    if let Some((app_path, bundle_id)) = default_browser() {
        let list: Vec<&str> = urls.iter().map(|u| u.as_str()).collect();
        let done = match family(&bundle_id) {
            Family::Chromium => Command::new("/usr/bin/open").arg("-na").arg(&app_path).arg("--args").arg("--new-window").args(&list).status().is_ok_and(|s| s.success()),
            Family::Firefox => Command::new("/usr/bin/open").arg("-na").arg(&app_path).arg("--args").arg("-new-window").args(&list).status().is_ok_and(|s| s.success()),
            Family::Safari => Command::new("/usr/bin/osascript").arg("-e").arg(SAFARI_SCRIPT).args(&list).status().is_ok_and(|s| s.success()),
            Family::Other => false,
        };
        if done {
            return Ok(());
        }
    }
    // Any other browser (and Windows for now): each link the usual way.
    for url in urls {
        app.opener().open_url(url.as_str(), None::<&str>).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The addresses come in as `argv`, never inside the script text.
#[cfg(target_os = "macos")]
const SAFARI_SCRIPT: &str = r#"on run argv
  tell application "Safari"
    make new document with properties {URL:item 1 of argv}
    repeat with i from 2 to count of argv
      tell front window to make new tab at end of tabs with properties {URL:item i of argv}
    end repeat
    activate
  end tell
end run"#;

/// The app that opens https links, and its bundle id.
#[cfg(target_os = "macos")]
fn default_browser() -> Option<(std::path::PathBuf, String)> {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSBundle, NSString, NSURL};
    let probe = NSURL::URLWithString(&NSString::from_str("https://example.com"))?;
    let app_url = NSWorkspace::sharedWorkspace().URLForApplicationToOpenURL(&probe)?;
    let path = app_url.path()?.to_string();
    let bundle = NSBundle::bundleWithURL(&app_url)?;
    let id = bundle.bundleIdentifier()?.to_string();
    Some((path.into(), id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_links() {
        assert!(web_links(&["https://a.example/x".into(), "http://b.example".into()]).is_ok());
        assert!(web_links(&[]).is_err());
        assert!(web_links(&["file:///etc/passwd".into()]).is_err());
        assert!(web_links(&["javascript:alert(1)".into()]).is_err());
        assert!(web_links(&["https://user:pw@a.example".into()]).is_err());
        assert!(web_links(&vec!["https://a.example".to_string(); 51]).is_err());
    }

    #[test]
    fn browser_families() {
        assert_eq!(family("com.google.Chrome"), Family::Chromium);
        assert_eq!(family("com.google.Chrome.beta"), Family::Chromium);
        assert_eq!(family("org.mozilla.firefox"), Family::Firefox);
        assert_eq!(family("com.apple.Safari"), Family::Safari);
        assert_eq!(family("company.thebrowser.Browser"), Family::Other);
    }
}
