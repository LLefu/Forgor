//! Passwords for browser tabs and the other child webviews with sign-ins: the fill popup's side in Rust, a hub over password managers
//! ("providers"; Proton Pass now, Keeper later), each switched on by its own built-in plugin.
//!
//! Proton Pass is read through its own command line, `pass-cli` (signed in by the person, its
//! session key in the keychain). The list kept in memory is each login's title, username, sites
//! and passkeys' names, never a secret. A login's secrets (password, one-time code secret,
//! passkey keys) are read from `pass-cli` (~1.5 s per login) when a page's popup shows that login,
//! so picking it fills at once, and are forgotten `KEEP_SECRETS` later. They go from here straight
//! to the page that asked (browser_fill.rs), never to Forgor's main page (community plugins run
//! there).
//!
//! Which page asked is WebKit's word (the frame's security origin), never the page's, and a page
//! only gets logins saved for its own site, and passkeys for a relying party its own host may use.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Url, Webview};

pub const PROTON: &str = "proton";
/// Read the logins again after this long (when a popup asks).
const STALE: Duration = Duration::from_secs(5 * 60);
/// How long a login's secrets stay in memory after the popup showed it.
const KEEP_SECRETS: Duration = Duration::from_secs(2 * 60);
/// Logins whose secrets are read ahead when a popup shows them.
const READ_AHEAD: usize = 5;
/// Proton's sign-in page, the only address `pass-cli login` may have opened.
const SIGN_IN_PAGE: &str = "https://account.proton.me/";

static PROTON_ON: AtomicBool = AtomicBool::new(false);
/// The page of a `pass-cli login` still running.
static SIGN_IN: Mutex<Option<Url>> = Mutex::new(None);
static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

/// One login, without its password.
#[derive(Clone, Debug, PartialEq)]
pub struct Login {
    pub provider: &'static str,
    pub share: String,
    pub id: String,
    pub title: String,
    pub user: String,
    /// (scheme, host) of each site it's saved for.
    pub sites: Vec<(String, String)>,
    pub totp: bool,
    pub passkeys: Vec<PasskeyMeta>,
}

/// A passkey's names (its key is a secret, read with the login's).
#[derive(Clone, Debug, PartialEq, Deserialize, Default)]
#[serde(default)]
pub struct PasskeyMeta {
    pub rp_id: String,
    pub rp_name: String,
    pub user_name: String,
    pub user_display_name: String,
    pub credential_id: Vec<u8>,
    pub user_handle: Vec<u8>,
}

/// Where a message came from, by WebKit's word.
#[derive(Clone, Debug)]
pub struct Frame {
    pub scheme: String,
    pub host: String,
    /// 0: the scheme's own.
    pub port: u16,
    pub main: bool,
}

impl Frame {
    /// The origin as WebAuthn's client data names it.
    fn origin(&self) -> String {
        let host = if self.host.contains(':') && !self.host.starts_with('[') { format!("[{}]", self.host) } else { self.host.clone() };
        let default = matches!((self.scheme.as_str(), self.port), ("https", 443) | ("http", 80));
        if self.port == 0 || default {
            format!("{}://{host}", self.scheme)
        } else {
            format!("{}://{host}:{}", self.scheme, self.port)
        }
    }
}

impl Login {
    fn key(&self) -> String {
        format!("{}/{}/{}", self.provider, self.share, self.id)
    }
}

struct Cache {
    logins: Vec<Login>,
    at: Option<Instant>,
    error: Option<String>,
    loading: bool,
}

static CACHE: Mutex<Cache> = Mutex::new(Cache { logins: Vec::new(), at: None, error: None, loading: false });

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn set_app(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

fn changed() {
    if let Some(app) = APP.get() {
        let _ = app.emit_to("main", "passwords://changed", ());
    }
}

// ------------------------------------------------------------------ pass-cli

fn cli() -> Option<PathBuf> {
    let mut places = Vec::new();
    if let Some(home) = std::env::var_os("HOME") {
        places.push(PathBuf::from(home).join(".local/bin/pass-cli"));
    }
    places.push(PathBuf::from("/opt/homebrew/bin/pass-cli"));
    places.push(PathBuf::from("/usr/local/bin/pass-cli"));
    places.into_iter().find(|p| p.is_file())
}

/// Runs `pass-cli` (macOS: not as Forgor's responsibility, so its keychain item stays its own).
fn run(args: &[&str]) -> Result<String, String> {
    let cli = cli().ok_or("Proton Pass's command line (pass-cli) isn't installed.")?;
    restrict_session_dir();
    let out = crate::disclaim::output(Command::new(cli).args(args)).map_err(|e| format!("pass-cli didn't start: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let err = err.trim();
        let lower = err.to_ascii_lowercase();
        if lower.contains("login") || lower.contains("logged") || lower.contains("session") || lower.contains("authenticat") {
            return Err("Sign in to Proton Pass: the key button in the browser's toolbar.".into());
        }
        return Err(if err.is_empty() { "pass-cli failed.".into() } else { err.chars().take(200).collect() });
    }
    String::from_utf8(out.stdout).map_err(|_| "pass-cli answered something unreadable.".into())
}

/// An id `pass-cli` gave (base64-ish): never anything that reads as an option.
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 200 && !id.starts_with('-') && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'=' | b'+' | b'/'))
}

#[derive(Deserialize)]
struct Vaults {
    vaults: Vec<Vault>,
}
#[derive(Deserialize)]
struct Vault {
    share_id: String,
}
#[derive(Deserialize)]
struct Items {
    items: Vec<Item>,
}
#[derive(Deserialize)]
struct Item {
    id: String,
    share_id: String,
    content: Outer,
}
#[derive(Deserialize)]
struct Outer {
    #[serde(default)]
    title: String,
    content: Kind,
}
#[derive(Deserialize)]
struct Kind {
    #[serde(rename = "Login")]
    login: Option<LoginContent>,
}
/// Only what the popup shows: the password (and the rest) is never read into it.
#[derive(Deserialize, Default)]
#[serde(default)]
struct LoginContent {
    email: String,
    username: String,
    urls: Vec<String>,
    totp_uri: String,
    /// Names only: serde skips each passkey's `content` (its key).
    passkeys: Vec<PasskeyMeta>,
}

fn site(url: &str) -> Option<(String, String)> {
    let url = url.trim();
    let parsed = Url::parse(url).ok().filter(|u| matches!(u.scheme(), "http" | "https")).or_else(|| Url::parse(&format!("https://{url}")).ok())?;
    let host = parsed.host_str()?.to_ascii_lowercase();
    Some((parsed.scheme().to_string(), host))
}

/// One vault's logins, as `pass-cli item list` gives them.
fn parse_logins(text: &str) -> Result<Vec<Login>, String> {
    let items: Items = serde_json::from_str(text).map_err(|e| format!("pass-cli's list changed shape: {e}"))?;
    Ok(items
        .items
        .into_iter()
        .filter_map(|item| {
            let login = item.content.content.login?;
            if !valid_id(&item.id) || !valid_id(&item.share_id) {
                return None;
            }
            let user = if login.username.is_empty() { login.email } else { login.username };
            Some(Login {
                provider: PROTON,
                share: item.share_id,
                id: item.id,
                title: item.content.title.chars().take(200).collect(),
                user: user.chars().take(200).collect(),
                sites: login.urls.iter().filter_map(|u| site(u)).collect(),
                totp: !login.totp_uri.is_empty(),
                passkeys: login.passkeys.into_iter().filter(|p| !p.rp_id.is_empty() && !p.credential_id.is_empty() && p.credential_id.len() <= 1024).collect(),
            })
        })
        .collect())
}

fn load() -> Result<Vec<Login>, String> {
    let vaults: Vaults = serde_json::from_str(&run(&["vault", "list", "--output", "json"])?).map_err(|e| format!("pass-cli's vault list changed shape: {e}"))?;
    let mut all = Vec::new();
    for vault in vaults.vaults.iter().filter(|v| valid_id(&v.share_id)) {
        let text = run(&["item", "list", "--share-id", &vault.share_id, "--filter-type", "login", "--filter-state", "active", "--output", "json", "--show-secrets"])?;
        all.extend(parse_logins(&text)?);
    }
    Ok(all)
}

/// Reads the logins again (one at a time; callers that find it loading wait for it).
fn refresh() {
    {
        let mut cache = lock(&CACHE);
        if cache.loading {
            return;
        }
        cache.loading = true;
    }
    let result = load();
    {
        let mut cache = lock(&CACHE);
        cache.loading = false;
        cache.at = Some(Instant::now());
        match result {
            Ok(logins) => {
                cache.logins = logins;
                cache.error = None;
            }
            Err(e) => {
                cache.logins.clear();
                cache.error = Some(e);
            }
        }
    }
    changed();
}

/// The logins, read first when there are none yet (waits up to 20 s), and again in the
/// background when they're old.
fn logins() -> Result<Vec<Login>, String> {
    let (never, stale) = {
        let cache = lock(&CACHE);
        (cache.at.is_none(), cache.at.is_some_and(|at| at.elapsed() > STALE))
    };
    if never {
        refresh();
        let until = Instant::now() + Duration::from_secs(20);
        while lock(&CACHE).loading && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(100));
        }
    } else if stale {
        std::thread::spawn(refresh);
    }
    let cache = lock(&CACHE);
    match &cache.error {
        Some(e) if cache.logins.is_empty() => Err(e.clone()),
        _ => Ok(cache.logins.clone()),
    }
}

// ------------------------------------------------------------------ matching sites

/// Second-level names under a country's code ("co.uk"): the domain is one part longer there.
const SECOND_LEVEL: [&str; 10] = ["co", "com", "org", "net", "ac", "gov", "edu", "or", "ne", "go"];

fn is_ip(host: &str) -> bool {
    host.starts_with('[') || host.contains(':') || host.parse::<std::net::Ipv4Addr>().is_ok()
}

/// A host's main domain ("start.exactonline.nl" → "exactonline.nl"; IPs and localhost as they are).
pub fn main_domain(host: &str) -> String {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    if is_ip(&host) || !host.contains('.') {
        return host;
    }
    let parts: Vec<&str> = host.split('.').collect();
    let n = parts.len();
    let keep = if n >= 3 && parts[n - 1].len() == 2 && SECOND_LEVEL.contains(&parts[n - 2]) { 3 } else { 2 };
    parts[n.saturating_sub(keep)..].join(".")
}

/// Whether a login is for the page at `scheme://host`: the same main domain (Proton's own
/// rule; IPs and localhost only themselves), and never a login saved for https on a plain http page.
pub fn matches(login: &Login, scheme: &str, host: &str) -> bool {
    let host = host.to_ascii_lowercase();
    login.sites.iter().any(|(s, h)| {
        let same = if is_ip(h) || is_ip(&host) || !h.contains('.') { *h == host } else { main_domain(h) == main_domain(&host) };
        same && (scheme == "https" || s == scheme)
    })
}

fn find(key: &str, frame: &Frame) -> Result<Login, String> {
    let login = lock(&CACHE).logins.iter().find(|l| l.key() == key).cloned().ok_or("That login is gone.")?;
    if !matches(&login, &frame.scheme, &frame.host) {
        return Err("That login isn't for this site.".into());
    }
    Ok(login)
}

// ------------------------------------------------------------------ secrets

/// A login's secrets, kept `KEEP_SECRETS` after a popup showed it.
struct Secret {
    password: String,
    totp_uri: String,
    /// (credential id, key record) per passkey.
    passkeys: Vec<(Vec<u8>, Vec<u8>)>,
}

struct Kept {
    secret: Option<std::sync::Arc<Secret>>,
    at: Instant,
    /// Being read now.
    reading: bool,
}

static SECRETS: Mutex<std::collections::BTreeMap<String, Kept>> = Mutex::new(std::collections::BTreeMap::new());

#[derive(Deserialize)]
struct Full {
    item: FullItem,
}
#[derive(Deserialize)]
struct FullItem {
    content: FullOuter,
}
#[derive(Deserialize)]
struct FullOuter {
    content: FullKind,
}
#[derive(Deserialize)]
struct FullKind {
    #[serde(rename = "Login")]
    login: Option<FullLogin>,
}
#[derive(Deserialize, Default)]
#[serde(default)]
struct FullLogin {
    password: String,
    totp_uri: String,
    passkeys: Vec<FullPasskey>,
}
#[derive(Deserialize, Default)]
#[serde(default)]
struct FullPasskey {
    credential_id: Vec<u8>,
    content: Vec<u8>,
}

fn read_secret(login: &Login) -> Result<Secret, String> {
    let text = run(&["item", "view", "--share-id", &login.share, "--item-id", &login.id, "--output", "json"])?;
    let full: Full = serde_json::from_str(&text).map_err(|e| format!("pass-cli's item changed shape: {e}"))?;
    let login = full.item.content.content.login.ok_or("That item isn't a login.")?;
    Ok(Secret { password: login.password, totp_uri: login.totp_uri, passkeys: login.passkeys.into_iter().map(|p| (p.credential_id, p.content)).collect() })
}

fn forget_old(kept: &mut std::collections::BTreeMap<String, Kept>) {
    kept.retain(|_, k| k.reading || k.at.elapsed() < KEEP_SECRETS);
}

/// Starts reading a login's secrets unless they're here or on their way.
fn read_ahead(login: &Login) {
    {
        let mut kept = lock(&SECRETS);
        forget_old(&mut kept);
        if let Some(k) = kept.get_mut(&login.key()) {
            if k.reading || k.secret.is_some() {
                k.at = Instant::now();
                return;
            }
        }
        kept.insert(login.key(), Kept { secret: None, at: Instant::now(), reading: true });
    }
    let login = login.clone();
    std::thread::spawn(move || {
        let result = read_secret(&login);
        let mut kept = lock(&SECRETS);
        match result {
            Ok(secret) => {
                kept.insert(login.key(), Kept { secret: Some(std::sync::Arc::new(secret)), at: Instant::now(), reading: false });
            }
            Err(_) => {
                kept.remove(&login.key());
            }
        }
    });
}

/// A login's secrets: the ones read ahead (waiting for them when they're on their way), else read now.
fn secret(login: &Login) -> Result<std::sync::Arc<Secret>, String> {
    let until = Instant::now() + Duration::from_secs(15);
    loop {
        {
            let mut kept = lock(&SECRETS);
            forget_old(&mut kept);
            match kept.get(&login.key()) {
                Some(Kept { secret: Some(secret), .. }) => return Ok(secret.clone()),
                Some(Kept { reading: true, .. }) if Instant::now() < until => {}
                _ => break,
            }
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let secret = std::sync::Arc::new(read_secret(login)?);
    lock(&SECRETS).insert(login.key(), Kept { secret: Some(secret.clone()), at: Instant::now(), reading: false });
    Ok(secret)
}

fn forget_secrets() {
    lock(&SECRETS).clear();
}

// ------------------------------------------------------------------ the pages' popup

/// The fill popup's name for a child webview that isn't a browser tab (Slack, Gmail, Calendar,
/// Meet, HubSpot, Keeper): its label behind "page:". A browser tab's id is `[a-z0-9]{1,32}`, so
/// the two never meet.
pub fn page_id(label: &str) -> String {
    format!("page:{label}")
}

/// Whether a fill popup's id is a browser tab's (the toolbar's Proton panel belongs to one).
pub fn is_browser_tab(id: &str) -> bool {
    !id.is_empty() && id.len() <= 32 && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

/// What a page's fill script asked (browser_fill.rs), answered as JSON for that frame only.
/// `tab`: a browser tab's id or `page_id`. `frame` is WebKit's word (the frame's security
/// origin). Runs off the main thread.
pub fn answer(tab: &str, message: &str, frame: &Frame) -> String {
    answer_while(PROTON_ON.load(Ordering::Relaxed), tab, message, frame)
}

/// `answer` with Proton Pass on or off: off, every page gets `{"on":false}` and nothing else.
fn answer_while(on: bool, tab: &str, message: &str, frame: &Frame) -> String {
    let Ok(message) = serde_json::from_str::<Value>(message) else { return "{}".into() };
    let kind = message.get("kind").and_then(Value::as_str).unwrap_or("");
    let text = |key: &str| message.get(key).and_then(Value::as_str).unwrap_or("").to_string();
    let (scheme, host) = (frame.scheme.as_str(), frame.host.as_str());
    if !on || !matches!(scheme, "http" | "https") || host.is_empty() {
        return json!({ "on": false }).to_string();
    }
    match kind {
        "state" => json!({ "on": true }),
        "list" => {
            let codes = message.get("codes").and_then(Value::as_bool).unwrap_or(false);
            match logins() {
                Ok(all) => {
                    let shown: Vec<&Login> = all.iter().filter(|l| matches(l, scheme, host) && (!codes || l.totp)).take(30).collect();
                    // Picking one fills at once: their secrets are read now.
                    shown.iter().take(READ_AHEAD).for_each(|l| read_ahead(l));
                    let logins: Vec<Value> = shown.iter().map(|l| json!({ "key": l.key(), "title": l.title, "user": l.user, "provider": "Proton Pass", "totp": l.totp })).collect();
                    // "Open Proton Pass" opens the browser toolbar's panel: only browser tabs have one.
                    json!({ "on": true, "site": main_domain(host), "logins": logins, "panel": is_browser_tab(tab) })
                }
                Err(e) => json!({ "on": true, "site": main_domain(host), "error": e, "panel": is_browser_tab(tab) }),
            }
        }
        "fill" | "code" => {
            let result = find(&text("key"), frame).and_then(|login| secret(&login).map(|s| (login.user, s)));
            match result {
                Ok((_, s)) if kind == "code" => match totp(&s.totp_uri, now()) {
                    Some(code) => json!({ "code": code }),
                    None => json!({ "error": "No one-time code for that login." }),
                },
                Ok((user, s)) => json!({ "user": user, "password": s.password }),
                Err(e) => json!({ "error": e }),
            }
        }
        "passkeys" => {
            let rp = text("rpId").to_ascii_lowercase();
            if !frame.main || !rp_allowed(frame, &rp) {
                return json!({ "on": true, "passkeys": [] }).to_string();
            }
            let allow: Vec<Vec<u8>> = message.get("allow").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).filter_map(unb64).collect()).unwrap_or_default();
            let all = logins().unwrap_or_default();
            let mut found = Vec::new();
            for login in &all {
                for p in login.passkeys.iter().filter(|p| p.rp_id.eq_ignore_ascii_case(&rp) && (allow.is_empty() || allow.contains(&p.credential_id))) {
                    found.push((login, p));
                }
            }
            found.truncate(20);
            found.iter().take(READ_AHEAD).for_each(|(l, _)| read_ahead(l));
            let passkeys: Vec<Value> = found
                .iter()
                .map(|(l, p)| json!({ "key": l.key(), "cred": b64(&p.credential_id), "title": l.title, "user": if p.user_name.is_empty() { &p.user_display_name } else { &p.user_name }, "provider": "Proton Pass" }))
                .collect();
            json!({ "on": true, "passkeys": passkeys })
        }
        "passkey" => {
            let rp = text("rpId").to_ascii_lowercase();
            let result = (|| {
                if !frame.main || !rp_allowed(frame, &rp) {
                    return Err("This page can't use that passkey.".to_string());
                }
                let login = lock(&CACHE).logins.iter().find(|l| l.key() == text("key")).cloned().ok_or("That login is gone.")?;
                let cred = unb64(&text("cred")).ok_or("That passkey is gone.")?;
                let meta = login.passkeys.iter().find(|p| p.credential_id == cred && p.rp_id.eq_ignore_ascii_case(&rp)).ok_or("That passkey isn't for this site.")?;
                let challenge = unb64(&text("challenge")).filter(|c| !c.is_empty() && c.len() <= 32_000).ok_or("The site's request is odd.")?;
                let secret = secret(&login)?;
                let record = secret.passkeys.iter().find(|(id, _)| *id == cred).map(|(_, r)| r.clone()).ok_or("That passkey's key is missing.")?;
                passkey::assert(&record, &rp, &challenge, &frame.origin(), &meta.user_handle, &cred)
            })();
            match result {
                Ok(assertion) => json!({ "assertion": assertion }),
                Err(e) => json!({ "error": e }),
            }
        }
        "open" => {
            if !is_browser_tab(tab) {
                return json!({}).to_string();
            }
            if let Some(app) = APP.get() {
                let _ = app.emit_to("main", "passwords://open", json!({ "tab": tab }));
            }
            json!({})
        }
        _ => json!({}),
    }
    .to_string()
}

/// Whether the page at `frame` may sign for relying party `rp`: its own host or a parent domain
/// of it, never a bare suffix like "co.uk" (WebAuthn's rule), over https (or localhost).
fn rp_allowed(frame: &Frame, rp: &str) -> bool {
    let host = frame.host.to_ascii_lowercase();
    let secure = frame.scheme == "https" || (frame.scheme == "http" && host == "localhost");
    let own = host == rp || (host.ends_with(&format!(".{rp}")) && !is_ip(&host));
    secure && !rp.is_empty() && own && (rp == "localhost" || (rp.contains('.') && main_domain(rp) == main_domain(&host)))
}

fn b64(bytes: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn unb64(text: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    if text.len() > 48_000 {
        return None;
    }
    base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(text.trim_end_matches('=')).ok()
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

// ------------------------------------------------------------------ one-time codes

fn base32(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let (mut buffer, mut bits) = (0u32, 0u32);
    for c in text.chars().filter(|c| !matches!(c, ' ' | '-' | '=')) {
        let v = match c.to_ascii_uppercase() {
            c @ 'A'..='Z' => c as u32 - 'A' as u32,
            c @ '2'..='7' => c as u32 - '2' as u32 + 26,
            _ => return None,
        };
        buffer = (buffer << 5) | v;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
            buffer &= (1 << bits) - 1;
        }
    }
    (!out.is_empty()).then_some(out)
}

/// The code a TOTP secret (an `otpauth://totp/…` address or a bare base32 secret) gives at `time`.
fn totp(uri: &str, time: u64) -> Option<String> {
    use hmac::{Hmac, Mac};
    let uri = uri.trim();
    if uri.is_empty() {
        return None;
    }
    let (mut secret, mut digits, mut period, mut algorithm) = (uri.to_string(), 6u32, 30u64, "SHA1".to_string());
    if uri.starts_with("otpauth://") {
        let url = Url::parse(uri).ok()?;
        secret.clear();
        for (k, v) in url.query_pairs() {
            match k.to_ascii_lowercase().as_str() {
                "secret" => secret = v.to_string(),
                "digits" => digits = v.parse().ok().filter(|d| (6..=8).contains(d))?,
                "period" => period = v.parse().ok().filter(|p| *p > 0)?,
                "algorithm" => algorithm = v.to_ascii_uppercase(),
                _ => {}
            }
        }
    }
    let key = base32(&secret)?;
    let counter = (time / period).to_be_bytes();
    let hash = match algorithm.as_str() {
        "SHA256" => Hmac::<sha2::Sha256>::new_from_slice(&key).ok()?.chain_update(counter).finalize().into_bytes().to_vec(),
        "SHA512" => Hmac::<sha2::Sha512>::new_from_slice(&key).ok()?.chain_update(counter).finalize().into_bytes().to_vec(),
        _ => Hmac::<sha1::Sha1>::new_from_slice(&key).ok()?.chain_update(counter).finalize().into_bytes().to_vec(),
    };
    let offset = (hash[hash.len() - 1] & 0x0f) as usize;
    let value = u32::from_be_bytes([hash[offset] & 0x7f, hash[offset + 1], hash[offset + 2], hash[offset + 3]]);
    Some(format!("{:0width$}", value % 10u32.pow(digits), width = digits as usize))
}

// ------------------------------------------------------------------ passkeys

/// Signing in with a Proton Pass passkey. Proton keeps each as MessagePack `{c: <bytes>, v: 1}`
/// whose `c` is MessagePack of a passkey-rs `Passkey`: `key` is a COSE EC2 key (ES256, P-256)
/// with its private scalar `d` (-4) and point `x`/`y` (-2/-3).
mod passkey {
    use super::b64;
    use serde_json::{json, Value};
    use sha2::{Digest, Sha256};

    #[derive(Debug, Clone, PartialEq)]
    pub enum Mp {
        Nil,
        Bool(bool),
        Int(i64),
        Float,
        Str(String),
        Bin(Vec<u8>),
        Arr(Vec<Mp>),
        Map(Vec<(Mp, Mp)>),
    }

    impl Mp {
        pub fn get(&self, key: &str) -> Option<&Mp> {
            match self {
                Mp::Map(pairs) => pairs.iter().find(|(k, _)| matches!(k, Mp::Str(s) if s == key)).map(|(_, v)| v),
                _ => None,
            }
        }
        /// Bytes, written either as MessagePack bin or as an array of small numbers (serde's default).
        pub fn bytes(&self) -> Option<Vec<u8>> {
            match self {
                Mp::Bin(b) => Some(b.clone()),
                Mp::Arr(items) => items.iter().map(|i| if let Mp::Int(n) = i { u8::try_from(*n).ok() } else { None }).collect(),
                _ => None,
            }
        }
    }

    pub fn decode(data: &[u8]) -> Option<Mp> {
        let mut at = 0;
        let value = read(data, &mut at, 0)?;
        (at == data.len()).then_some(value)
    }

    fn take<'a>(data: &'a [u8], at: &mut usize, n: usize) -> Option<&'a [u8]> {
        let slice = data.get(*at..at.checked_add(n)?)?;
        *at += n;
        Some(slice)
    }

    fn uint(data: &[u8], at: &mut usize, n: usize) -> Option<u64> {
        Some(take(data, at, n)?.iter().fold(0u64, |acc, b| (acc << 8) | *b as u64))
    }

    fn read(data: &[u8], at: &mut usize, depth: usize) -> Option<Mp> {
        if depth > 32 {
            return None;
        }
        let c = *take(data, at, 1)?.first()?;
        let len = |data: &[u8], at: &mut usize, n: usize| uint(data, at, n).map(|v| v as usize);
        Some(match c {
            0x00..=0x7f => Mp::Int(c as i64),
            0x80..=0x8f => map(data, at, (c & 0x0f) as usize, depth)?,
            0x90..=0x9f => arr(data, at, (c & 0x0f) as usize, depth)?,
            0xa0..=0xbf => text(data, at, (c & 0x1f) as usize)?,
            0xc0 => Mp::Nil,
            0xc2 => Mp::Bool(false),
            0xc3 => Mp::Bool(true),
            0xc4 => {
                let n = len(data, at, 1)?;
                Mp::Bin(take(data, at, n)?.to_vec())
            }
            0xc5 => {
                let n = len(data, at, 2)?;
                Mp::Bin(take(data, at, n)?.to_vec())
            }
            0xc6 => {
                let n = len(data, at, 4)?;
                Mp::Bin(take(data, at, n)?.to_vec())
            }
            0xca => {
                take(data, at, 4)?;
                Mp::Float
            }
            0xcb => {
                take(data, at, 8)?;
                Mp::Float
            }
            0xcc => Mp::Int(uint(data, at, 1)? as i64),
            0xcd => Mp::Int(uint(data, at, 2)? as i64),
            0xce => Mp::Int(uint(data, at, 4)? as i64),
            0xcf => Mp::Int(uint(data, at, 8)? as i64),
            0xd0 => Mp::Int(take(data, at, 1)?[0] as i8 as i64),
            0xd1 => Mp::Int(uint(data, at, 2)? as u16 as i16 as i64),
            0xd2 => Mp::Int(uint(data, at, 4)? as u32 as i32 as i64),
            0xd3 => Mp::Int(uint(data, at, 8)? as i64),
            0xd9 => {
                let n = len(data, at, 1)?;
                text(data, at, n)?
            }
            0xda => {
                let n = len(data, at, 2)?;
                text(data, at, n)?
            }
            0xdb => {
                let n = len(data, at, 4)?;
                text(data, at, n)?
            }
            0xdc => {
                let n = len(data, at, 2)?;
                arr(data, at, n, depth)?
            }
            0xdd => {
                let n = len(data, at, 4)?;
                arr(data, at, n, depth)?
            }
            0xde => {
                let n = len(data, at, 2)?;
                map(data, at, n, depth)?
            }
            0xdf => {
                let n = len(data, at, 4)?;
                map(data, at, n, depth)?
            }
            0xe0..=0xff => Mp::Int(c as i8 as i64),
            _ => return None,
        })
    }

    fn text(data: &[u8], at: &mut usize, n: usize) -> Option<Mp> {
        Some(Mp::Str(String::from_utf8(take(data, at, n)?.to_vec()).ok()?))
    }

    fn arr(data: &[u8], at: &mut usize, n: usize, depth: usize) -> Option<Mp> {
        if n > data.len() {
            return None;
        }
        (0..n).map(|_| read(data, at, depth + 1)).collect::<Option<Vec<_>>>().map(Mp::Arr)
    }

    fn map(data: &[u8], at: &mut usize, n: usize, depth: usize) -> Option<Mp> {
        if n > data.len() {
            return None;
        }
        (0..n).map(|_| Some((read(data, at, depth + 1)?, read(data, at, depth + 1)?))).collect::<Option<Vec<_>>>().map(Mp::Map)
    }

    /// The private scalar and public point (d, x, y) in a Proton passkey record.
    pub fn key_of(record: &[u8]) -> Result<([u8; 32], [u8; 32], [u8; 32]), String> {
        let bad = || "Proton's passkey isn't in a form Forgor knows.".to_string();
        let outer = decode(record).ok_or_else(bad)?;
        let inner = decode(&outer.get("c").and_then(Mp::bytes).ok_or_else(bad)?).ok_or_else(bad)?;
        let key = inner.get("key").ok_or_else(bad)?;
        let assigned = |name: &str| key.get(name).and_then(|v| v.get("c")).and_then(|c| if let Mp::Str(s) = c { Some(s.clone()) } else { None });
        if assigned("kty").as_deref() != Some("EC2") || assigned("alg").as_deref() != Some("ES256") {
            return Err("Forgor only signs with ES256 passkeys so far.".into());
        }
        let Some(Mp::Arr(params)) = key.get("par") else { return Err(bad()) };
        let param = |label: i64| -> Option<[u8; 32]> {
            params.iter().find_map(|pair| {
                let Mp::Arr(pair) = pair else { return None };
                let (l, v) = (pair.first()?, pair.get(1)?);
                if l.get("c") != Some(&Mp::Int(label)) {
                    return None;
                }
                v.get("c")?.bytes()?.try_into().ok()
            })
        };
        Ok((param(-4).ok_or_else(bad)?, param(-2).ok_or_else(bad)?, param(-3).ok_or_else(bad)?))
    }

    /// A WebAuthn assertion (navigator.credentials.get) for `origin`, base64url fields as the
    /// page's stand-in wants them.
    pub fn assert(record: &[u8], rp_id: &str, challenge: &[u8], origin: &str, user_handle: &[u8], credential_id: &[u8]) -> Result<Value, String> {
        use ring::rand::SystemRandom;
        use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_ASN1_SIGNING};
        let (d, x, y) = key_of(record)?;
        let mut public = vec![4u8];
        public.extend_from_slice(&x);
        public.extend_from_slice(&y);
        let rng = SystemRandom::new();
        let pair = EcdsaKeyPair::from_private_key_and_public_key(&ECDSA_P256_SHA256_ASN1_SIGNING, &d, &public, &rng).map_err(|_| "Proton's passkey doesn't check out.".to_string())?;
        debug_assert_eq!(pair.public_key().as_ref(), &public[..]);
        let client = format!(r#"{{"type":"webauthn.get","challenge":"{}","origin":{},"crossOrigin":false}}"#, b64(challenge), serde_json::to_string(origin).unwrap_or_default());
        // rpIdHash, flags (user present, verified, backup eligible, backed up), sign count 0.
        let mut auth = Sha256::digest(rp_id.as_bytes()).to_vec();
        auth.push(0x01 | 0x04 | 0x08 | 0x10);
        auth.extend_from_slice(&0u32.to_be_bytes());
        let mut signed = auth.clone();
        signed.extend_from_slice(&Sha256::digest(client.as_bytes()));
        let signature = pair.sign(&rng, &signed).map_err(|_| "Signing failed.".to_string())?;
        Ok(json!({
            "id": b64(credential_id),
            "clientDataJSON": b64(client.as_bytes()),
            "authenticatorData": b64(&auth),
            "signature": b64(signature.as_ref()),
            "userHandle": if user_handle.is_empty() { Value::Null } else { Value::String(b64(user_handle)) },
        }))
    }
}

// ------------------------------------------------------------------ commands

fn only_main(caller: &Webview) -> Result<(), String> {
    crate::access::only_main(caller).map_err(|_| "Not allowed here.".into())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProtonStatus {
    installed: bool,
    signed_in: bool,
    account: Option<String>,
    logins: usize,
    loading: bool,
    error: Option<String>,
}

/// The Proton Pass plugin switched on/off: pages' popups offer its logins (or nothing).
#[tauri::command]
pub async fn passwords_proton_set(webview: Webview, on: bool) -> Result<(), String> {
    only_main(&webview)?;
    use tauri::Manager;
    set_app(webview.app_handle());
    PROTON_ON.store(on, Ordering::Relaxed);
    crate::browser_fill::tell_state(on);
    if on {
        std::thread::spawn(refresh);
    } else {
        let mut cache = lock(&CACHE);
        cache.logins.clear();
        cache.at = None;
        cache.error = None;
        forget_secrets();
    }
    Ok(())
}

#[tauri::command]
pub async fn passwords_proton_status(webview: Webview) -> Result<ProtonStatus, String> {
    only_main(&webview)?;
    let installed = cli().is_some();
    let info = if installed { run(&["info"]) } else { Err(String::new()) };
    let account = info.as_ref().ok().and_then(|text| {
        text.lines().find_map(|l| l.trim().trim_start_matches("- ").strip_prefix("Email:").map(|e| e.trim().to_string()))
    });
    let cache = lock(&CACHE);
    Ok(ProtonStatus {
        installed,
        signed_in: info.is_ok(),
        account,
        logins: cache.logins.len(),
        loading: cache.loading,
        error: cache.error.clone(),
    })
}

/// Starts `pass-cli login`, shows the page it names in the Proton panel and, once the person
/// signed in there, reads the logins.
#[tauri::command]
pub async fn passwords_proton_sign_in(app: AppHandle, webview: Webview) -> Result<(), String> {
    use std::io::{BufRead, BufReader};
    only_main(&webview)?;
    // Already signing in (the panel opened again): show its page again rather than start another.
    if let Some(page) = lock(&SIGN_IN).clone() {
        return crate::proton_view::show_sign_in(&app, &page);
    }
    let cli = cli().ok_or("Proton Pass's command line (pass-cli) isn't installed.")?;
    restrict_session_dir();
    let err_path = std::env::temp_dir().join("forgor-pass-cli-login.err");
    let err_file = std::fs::File::create(&err_path).ok();
    let (mut process, out) = crate::disclaim::spawn_reading(Command::new(cli).arg("login"), err_file).map_err(|e| format!("pass-cli didn't start: {e}"))?;
    let (tx, rx) = std::sync::mpsc::channel();
    let done_app = app.clone();
    std::thread::spawn(move || {
        let mut sent = false;
        for line in BufReader::new(out).lines().map_while(Result::ok) {
            let line = line.trim();
            if !sent && line.starts_with(SIGN_IN_PAGE) {
                let _ = tx.send(line.to_string());
                sent = true;
            }
        }
        let _ = process.wait();
        *lock(&SIGN_IN) = None;
        crate::proton_view::sign_in_done(&done_app);
        lock(&CACHE).at = None;
        if PROTON_ON.load(Ordering::Relaxed) {
            refresh();
        }
        changed();
    });
    let page = rx.recv_timeout(Duration::from_secs(20)).map_err(|_| match login_error(&err_path) {
        Some(e) => format!("pass-cli couldn't start signing in: {e}"),
        None => "pass-cli didn't give a sign-in page.".to_string(),
    })?;
    let url = Url::parse(&page).map_err(|_| "pass-cli gave an odd sign-in page.".to_string())?;
    if url.scheme() != "https" || url.host_str() != Some("account.proton.me") {
        return Err("pass-cli gave an odd sign-in page.".into());
    }
    *lock(&SIGN_IN) = Some(url.clone());
    // In the Proton panel (browser_view's toolbar), so the same sign-in signs Pass's web app in too.
    crate::proton_view::show_sign_in(&app, &url)
}

/// pass-cli refuses to run while its session folder is open to others ("Restrict it with chmod
/// 700"), and its own sign-out can leave it that way (seen with 2.8.1): do what it asks.
fn restrict_session_dir() {
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::PermissionsExt;
        let Some(home) = std::env::var_os("HOME") else { return };
        let dir = PathBuf::from(home).join("Library/Application Support/proton-pass-cli/.session");
        if let Ok(meta) = std::fs::metadata(&dir) {
            if meta.is_dir() && meta.permissions().mode() & 0o077 != 0 {
                let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
            }
        }
    }
}

/// What a failed `pass-cli login` said: its "Error:" line and the cause under it.
fn login_error(path: &std::path::Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty() && *l != "Caused by:").collect();
    let start = lines.iter().position(|l| l.starts_with("Error"))?;
    let said = lines[start..].iter().take(3).map(|l| l.trim_start_matches("Error:").trim()).collect::<Vec<_>>().join(": ");
    Some(said.chars().take(300).collect())
}

#[tauri::command]
pub async fn passwords_proton_sign_out(webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    let result = run(&["logout"]).map(|_| ());
    restrict_session_dir();
    forget_secrets();
    {
        let mut cache = lock(&CACHE);
        cache.logins.clear();
        cache.at = None;
        cache.error = None;
    }
    changed();
    result
}

#[tauri::command]
pub async fn passwords_proton_refresh(webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    refresh();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn login(urls: &[&str]) -> Login {
        Login { provider: PROTON, share: "s".into(), id: "i".into(), title: "t".into(), user: "u".into(), sites: urls.iter().filter_map(|u| site(u)).collect(), totp: false, passkeys: Vec::new() }
    }

    #[test]
    fn a_login_is_only_for_its_own_site() {
        let exact = login(&["https://start.exactonline.nl/docs/Login.aspx"]);
        assert!(matches(&exact, "https", "start.exactonline.nl"));
        assert!(matches(&exact, "https", "exactonline.nl"));
        assert!(!matches(&exact, "https", "exactonline.nl.evil.com"));
        assert!(!matches(&exact, "https", "notexactonline.nl"));
        // Never an https login on a plain http page.
        assert!(!matches(&exact, "http", "start.exactonline.nl"));
        let bbc = login(&["bbc.co.uk"]);
        assert!(matches(&bbc, "https", "www.bbc.co.uk"));
        assert!(!matches(&bbc, "https", "other.co.uk"));
        let local = login(&["http://192.168.1.10:8080/"]);
        assert!(matches(&local, "http", "192.168.1.10"));
        assert!(!matches(&local, "http", "192.168.1.11"));
        let localhost = login(&["http://localhost:3000"]);
        assert!(matches(&localhost, "http", "localhost"));
        assert!(!matches(&login(&[]), "https", "example.com"));
    }

    #[test]
    fn reads_logins_without_their_passwords() {
        let text = r#"{"items":[{"id":"abc==","share_id":"sh_1","vault_id":"v","content":{"title":"Exact","note":"","item_uuid":"x","content":{"Login":{"email":"me@example.com","username":"","password":"hunter2","urls":["https://start.exactonline.nl"],"totp_uri":"otpauth://x","passkeys":[],"autofill_urls":[]}},"extra_fields":[]},"state":"Active","flags":[]},
            {"id":"-bad","share_id":"sh_1","content":{"title":"x","content":{"Login":{}}}},
            {"id":"n1","share_id":"sh_1","content":{"title":"A note","content":{"Note":null}}}],"folders":[]}"#;
        let logins = parse_logins(text).unwrap();
        assert_eq!(logins.len(), 1);
        assert_eq!(logins[0].user, "me@example.com");
        assert!(logins[0].totp);
        assert_eq!(logins[0].sites, vec![("https".to_string(), "start.exactonline.nl".to_string())]);
        assert!(!format!("{:?}", logins[0]).contains("hunter2"));
    }

    #[test]
    fn main_domains() {
        assert_eq!(main_domain("start.exactonline.nl"), "exactonline.nl");
        assert_eq!(main_domain("www.bbc.co.uk"), "bbc.co.uk");
        assert_eq!(main_domain("localhost"), "localhost");
        assert_eq!(main_domain("10.0.0.1"), "10.0.0.1");
    }

    #[test]
    fn a_page_gets_nothing_while_its_off() {
        PROTON_ON.store(false, Ordering::Relaxed);
        let frame = Frame { scheme: "https".into(), host: "example.com".into(), port: 0, main: true };
        assert_eq!(answer("t", r#"{"kind":"list"}"#, &frame), r#"{"on":false}"#);
        // Browser tabs and the other child webviews alike, whatever they ask.
        for tab in ["t", "page:gmail", "page:keeper-abc"] {
            for kind in ["state", "list", "fill", "code", "passkeys", "passkey", "open"] {
                assert_eq!(answer_while(false, tab, &format!(r#"{{"kind":"{kind}"}}"#), &frame), r#"{"on":false}"#);
            }
            assert_eq!(answer_while(true, tab, r#"{"kind":"state"}"#, &frame), r#"{"on":true}"#);
        }
        // Not a web page: off for it.
        assert_eq!(answer_while(true, "page:gmail", r#"{"kind":"state"}"#, &frame_of("file", "")), r#"{"on":false}"#);
        // "Open Proton Pass" only reaches a browser tab's panel.
        assert_eq!(answer_while(true, "page:slack", r#"{"kind":"open"}"#, &frame), "{}");
    }

    fn frame_of(scheme: &str, host: &str) -> Frame {
        Frame { scheme: scheme.into(), host: host.into(), port: 0, main: true }
    }

    #[test]
    fn other_webviews_never_pass_for_browser_tabs() {
        for label in ["slack", "gmail", "calendar", "meet", "hubspot", "keeper-abc123"] {
            let id = page_id(label);
            assert_eq!(id, format!("page:{label}"));
            assert!(!is_browser_tab(&id));
        }
        assert!(is_browser_tab("k3x9q"));
        assert!(!is_browser_tab(""));
        assert!(!is_browser_tab(&"a".repeat(33)));
        assert!(!is_browser_tab("Tab1"));
        assert!(!is_browser_tab("a-b"));
    }

    fn frame(scheme: &str, host: &str, port: u16) -> Frame {
        Frame { scheme: scheme.into(), host: host.into(), port, main: true }
    }

    #[test]
    fn a_page_signs_only_for_its_own_relying_party() {
        let github = frame("https", "github.com", 0);
        assert!(rp_allowed(&github, "github.com"));
        assert!(!rp_allowed(&github, "gitlab.com"));
        assert!(!rp_allowed(&github, "com"));
        let sub = frame("https", "login.example.co.uk", 0);
        assert!(rp_allowed(&sub, "example.co.uk"));
        assert!(!rp_allowed(&sub, "co.uk"));
        assert!(!rp_allowed(&frame("http", "github.com", 0), "github.com"));
        assert!(rp_allowed(&frame("http", "localhost", 3000), "localhost"));
        assert_eq!(frame("https", "a.com", 443).origin(), "https://a.com");
        assert_eq!(frame("http", "localhost", 3000).origin(), "http://localhost:3000");
    }

    #[test]
    fn says_why_signing_in_failed() {
        let path = std::env::temp_dir().join("forgor-test-login-error.txt");
        std::fs::write(&path, "Error: Error getting base dir\n\nCaused by:\n    Session directory is accessible by group or others\n").unwrap();
        assert_eq!(login_error(&path).as_deref(), Some("Error getting base dir: Session directory is accessible by group or others"));
        std::fs::write(&path, "").unwrap();
        assert_eq!(login_error(&path), None);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn one_time_codes() {
        // RFC 6238's SHA-1 vectors (8 digits), secret "12345678901234567890".
        let uri = "otpauth://totp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&digits=8";
        assert_eq!(totp(uri, 59).as_deref(), Some("94287082"));
        assert_eq!(totp(uri, 1111111109).as_deref(), Some("07081804"));
        assert_eq!(totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59).as_deref(), Some("287082"));
        assert_eq!(totp("", 59), None);
    }

    #[test]
    fn reads_messagepack() {
        // {"c": [1, 2, 200], "v": 1}
        let data = [0x82, 0xa1, b'c', 0x93, 0x01, 0x02, 0xcc, 200, 0xa1, b'v', 0x01];
        let v = passkey::decode(&data).unwrap();
        assert_eq!(v.get("c").and_then(passkey::Mp::bytes), Some(vec![1, 2, 200]));
        assert!(passkey::decode(&[0x82, 0xa1]).is_none());
        assert!(passkey::decode(&[0xdc, 0xff, 0xff]).is_none());
    }

    /// Your own Proton passkeys: decodes each and checks the private key matches its public key
    /// (prints counts only). `cargo test --lib passwords::tests::real_passkeys -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn real_passkeys() {
        let vaults: Vaults = serde_json::from_str(&run(&["vault", "list", "--output", "json"]).unwrap()).unwrap();
        let (mut ok, mut bad) = (0, 0);
        for v in &vaults.vaults {
            let text = run(&["item", "list", "--share-id", &v.share_id, "--filter-type", "login", "--output", "json", "--show-secrets"]).unwrap();
            let value: Value = serde_json::from_str(&text).unwrap();
            for item in value["items"].as_array().unwrap() {
                for p in item["content"]["content"]["Login"]["passkeys"].as_array().into_iter().flatten() {
                    let record: Vec<u8> = p["content"].as_array().unwrap().iter().map(|b| b.as_u64().unwrap() as u8).collect();
                    match passkey::assert(&record, "example.com", b"challenge", "https://example.com", b"u", b"c") {
                        Ok(_) => ok += 1,
                        Err(e) => {
                            bad += 1;
                            println!("failed: {e}");
                        }
                    }
                }
            }
        }
        println!("passkeys signed: {ok}, failed: {bad}");
        assert_eq!(bad, 0);
    }
}
