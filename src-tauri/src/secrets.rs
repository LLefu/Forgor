//! Small secrets in the OS keychain, by name: the plugin store's publish keys
//! ("store:<plugin id>"), plugins' sign-in refresh tokens ("oauth:…",
//! oauth.rs), the T3 session ("t3:session"), and the Jira / Bitbucket API
//! tokens ("jira:<email> @ <site>", "bitbucket:<email>"). Never in the database
//! or settings.
//!
//! macOS: all of them are one keychain item (service "Forgor", account
//! "secrets", a JSON map), read once per run. macOS asks per item and per app
//! build, so separate items meant a stack of prompts at every start after an
//! update. Items from before (one per secret, under the services below) are
//! read once when first needed and moved into it.
//! Windows/Linux: one item per secret, as before (Windows Credential Manager
//! caps an item at 2.5 KB, and doesn't prompt). Cached per run there too.
//!
//! The webview (and so every plugin) only reaches the store's keys through
//! the commands below: other secrets never leave Rust.
//!
//! macOS dev builds (debug) keep the map in a file instead, `dev-secrets.json` in the dev app's
//! data folder (0600): macOS remembers "Always Allow" per build for apps not signed with an Apple
//! developer certificate (the item's partition is the build's cdhash), so every Rust rebuild asked
//! for the keychain password again. The first run copies the keychain item into the file (one
//! last prompt); after that a dev build never reads or writes the keychain, so it also leaves the
//! installed Forgor's items alone. Release builds are unchanged.
use std::{
    collections::{HashMap, HashSet},
    sync::Mutex,
};

const SERVICE: &str = "Forgor";

/// Where a secret lived before (and still lives on Windows/Linux): (service, account).
fn own_item(name: &str) -> (&'static str, &str) {
    if let Some(rest) = name.strip_prefix("jira:") {
        ("Forgor Jira", rest)
    } else if let Some(rest) = name.strip_prefix("bitbucket:") {
        ("Forgor Bitbucket", rest)
    } else {
        (SERVICE, name)
    }
}

fn item(service: &str, account: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(service, account).map_err(|e| format!("Keychain unavailable: {e}"))
}

fn read_item(service: &str, account: &str) -> Result<Option<String>, String> {
    match item(service, account)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("Couldn't read from the keychain: {e}")),
    }
}

fn remove_item(service: &str, account: &str) -> Result<(), String> {
    match item(service, account)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Couldn't remove it from the keychain: {e}")),
    }
}

/// Everything known this run. One lock for all keychain access, so a page
/// firing several requests at once leads to one prompt, not several.
struct Store {
    /// macOS: the shared item's contents once read (None: not read yet).
    /// Elsewhere: the secrets read so far.
    values: Option<HashMap<String, String>>,
    /// Names already looked up in their own item (found or not).
    looked_up: Option<HashSet<String>>,
}

static STORE: Mutex<Store> = Mutex::new(Store { values: None, looked_up: None });

/// Debug builds: the file that stands in for the keychain (set at startup, lib.rs). Unset (tests,
/// release builds): the keychain.
static DEV_FILE: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();

/// Called once at startup in debug builds with the dev app's data folder.
pub fn use_dev_file(data_dir: std::path::PathBuf) {
    if cfg!(all(debug_assertions, target_os = "macos")) {
        let _ = DEV_FILE.set(data_dir.join("dev-secrets.json"));
    }
}

fn store() -> std::sync::MutexGuard<'static, Store> {
    STORE.lock().unwrap_or_else(|e| e.into_inner())
}

#[cfg(target_os = "macos")]
mod backend {
    use super::*;

    const SHARED: &str = "secrets";

    fn values(store: &mut Store) -> Result<&mut HashMap<String, String>, String> {
        if store.values.is_none() {
            if let Some(path) = DEV_FILE.get() {
                if let Ok(json) = std::fs::read_to_string(path) {
                    // Damaged = an error, never "empty" (the next write would wipe it).
                    let map = serde_json::from_str(&json).map_err(|_| format!("{} is damaged.", path.display()))?;
                    store.values = Some(map);
                    return Ok(store.values.as_mut().unwrap());
                }
            }
            let map = match read_item(SERVICE, SHARED)? {
                // A damaged item is an error, never "empty": the next write would wipe it.
                Some(json) => serde_json::from_str(&json).map_err(|_| "Forgor's keychain item is damaged.".to_string())?,
                None => HashMap::new(),
            };
            if DEV_FILE.get().is_some() {
                // First dev run with the file: copy the keychain's secrets into it.
                save(&map)?;
            }
            store.values = Some(map);
        }
        Ok(store.values.as_mut().unwrap())
    }

    fn save(map: &HashMap<String, String>) -> Result<(), String> {
        let json = serde_json::to_string(map).map_err(|e| e.to_string())?;
        if let Some(path) = DEV_FILE.get() {
            return save_dev_file(path, &json);
        }
        item(SERVICE, SHARED)?.set_password(&json).map_err(|e| format!("Couldn't save in the keychain: {e}"))
    }

    pub fn read(name: &str) -> Result<Option<String>, String> {
        let mut store = store();
        if let Some(v) = values(&mut store)?.get(name) {
            return Ok(Some(v.clone()));
        }
        if !store.looked_up.get_or_insert_with(HashSet::new).insert(name.to_string()) {
            return Ok(None);
        }
        // Saved before secrets were shared: move it over (the old item stays
        // until the secret is removed; deleting it now could ask once more).
        let (service, account) = own_item(name);
        let Some(value) = read_item(service, account)? else { return Ok(None) };
        let map = values(&mut store)?;
        map.insert(name.to_string(), value.clone());
        save(map)?;
        Ok(Some(value))
    }

    pub fn write(name: &str, value: &str) -> Result<(), String> {
        let mut store = store();
        let map = values(&mut store)?;
        map.insert(name.to_string(), value.to_string());
        save(map)
    }

    pub fn remove(name: &str) -> Result<(), String> {
        let mut store = store();
        let map = values(&mut store)?;
        if map.remove(name).is_some() {
            save(map)?;
        }
        store.looked_up.get_or_insert_with(HashSet::new).insert(name.to_string());
        if DEV_FILE.get().is_some() {
            // A dev build leaves the keychain (the installed Forgor's) alone.
            return Ok(());
        }
        let (service, account) = own_item(name);
        remove_item(service, account)
    }

    /// Written to a temporary file first and renamed, readable only by the user.
    fn save_dev_file(path: &std::path::Path, json: &str) -> Result<(), String> {
        use std::{io::Write, os::unix::fs::OpenOptionsExt};
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let tmp = path.with_extension("json.tmp");
        let mut file = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&tmp).map_err(|e| e.to_string())?;
        file.write_all(json.as_bytes()).map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, path).map_err(|e| format!("Couldn't save the dev secrets: {e}"))
    }
}

#[cfg(not(target_os = "macos"))]
mod backend {
    use super::*;

    pub fn read(name: &str) -> Result<Option<String>, String> {
        let mut store = store();
        let values = store.values.get_or_insert_with(HashMap::new);
        if let Some(v) = values.get(name) {
            return Ok(Some(v.clone()));
        }
        if store.looked_up.as_ref().is_some_and(|l| l.contains(name)) {
            return Ok(None);
        }
        let (service, account) = own_item(name);
        let value = read_item(service, account)?;
        store.looked_up.get_or_insert_with(HashSet::new).insert(name.to_string());
        if let Some(v) = &value {
            store.values.get_or_insert_with(HashMap::new).insert(name.to_string(), v.clone());
        }
        Ok(value)
    }

    pub fn write(name: &str, value: &str) -> Result<(), String> {
        let mut store = store();
        let (service, account) = own_item(name);
        item(service, account)?.set_password(value).map_err(|e| format!("Couldn't save in the keychain: {e}"))?;
        store.values.get_or_insert_with(HashMap::new).insert(name.to_string(), value.to_string());
        Ok(())
    }

    pub fn remove(name: &str) -> Result<(), String> {
        let mut store = store();
        let (service, account) = own_item(name);
        remove_item(service, account)?;
        store.values.get_or_insert_with(HashMap::new).remove(name);
        store.looked_up.get_or_insert_with(HashSet::new).insert(name.to_string());
        Ok(())
    }
}

/// What the webview may read and write: the store's publish keys only.
fn webview_may(name: &str) -> Result<(), String> {
    let valid = name.len() <= 100 && name.chars().all(|c| c.is_ascii_alphanumeric() || ":._-".contains(c));
    match name.strip_prefix("store:") {
        Some(id) if valid && !id.is_empty() => Ok(()),
        _ => Err(format!("Not a secret the app may read: {name}")),
    }
}

#[tauri::command]
pub fn secret_get(name: String) -> Result<Option<String>, String> {
    webview_may(&name)?;
    read(name)
}

#[tauri::command]
pub fn secret_set(name: String, value: String) -> Result<(), String> {
    webview_may(&name)?;
    write(name, value)
}

#[tauri::command]
pub fn secret_delete(name: String) -> Result<(), String> {
    webview_may(&name)?;
    remove(name)
}

pub fn read(name: String) -> Result<Option<String>, String> {
    backend::read(&name)
}

pub fn write(name: String, value: String) -> Result<(), String> {
    backend::write(&name, &value)
}

pub fn remove(name: String) -> Result<(), String> {
    backend::remove(&name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_webview_only_reaches_the_store_keys() {
        assert!(webview_may("store:hello").is_ok());
        assert!(webview_may("store:").is_err());
        assert!(webview_may("store:a b").is_err());
        assert!(webview_may("oauth:mail:0123abcd").is_err());
        assert!(webview_may("jira:me@x.com @ https://acme.atlassian.net").is_err());
        assert!(secret_get("oauth:mail:0123abcd".into()).is_err());
        assert!(secret_set("jira".into(), "x".into()).is_err());
        assert!(secret_delete("oauth:mail:0123abcd".into()).is_err());
    }

    #[test]
    fn old_items_are_found_where_they_were() {
        assert_eq!(own_item("jira:me@x.com @ https://acme.atlassian.net"), ("Forgor Jira", "me@x.com @ https://acme.atlassian.net"));
        assert_eq!(own_item("bitbucket:me@x.com"), ("Forgor Bitbucket", "me@x.com"));
        assert_eq!(own_item("store:hello"), ("Forgor", "store:hello"));
        assert_eq!(own_item("t3:session"), ("Forgor", "t3:session"));
    }
}
