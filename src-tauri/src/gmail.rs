//! Gmail Forgor's reading side: the Gmail API, read-only, for Forgor's own
//! notifications and items. (The mail itself is Gmail's web app in a child
//! webview: gmail_view.rs.)
//!
//! - Google accounts sign in through the system browser (oauth.rs: PKCE, a
//!   loopback redirect). The OAuth client is an **Internal** app in the
//!   company's Google Workspace: only that Workspace's accounts can use it,
//!   and Google doesn't review internal apps (gmail.readonly is a restricted
//!   scope: an external app would need Google's yearly security assessment).
//!   For a "Desktop app" client Google wants its secret in the token request
//!   too; it isn't secret there (Google's own docs say so).
//! - One refresh token per account in the keychain (`gmail:<address>`, a name
//!   the webview may not read: secrets.rs). Access tokens stay in Rust.
//! - Plugins share the main webview, so the commands are narrow on purpose:
//!   the mailbox's history (new message ids), one message's **headers and
//!   snippet** (never a body), a thread's labels. No other path is reachable.

use std::{collections::HashMap, sync::Mutex, time::Duration};

use serde::Serialize;

use crate::{oauth, secrets};

/// The Google Cloud OAuth client: project `forgor-516715` in Bikkelhart's Google Workspace,
/// a "Desktop app" client with the Internal audience (only Workspace accounts can sign in, so
/// the restricted `gmail.readonly` scope needs no Google review). A desktop client's secret
/// can't be kept secret (it ships in every copy of the app) and Google doesn't treat it as one:
/// PKCE and the loopback redirect protect the sign-in. Still kept out of the public repo: the
/// values come from the environment at build time (release.yml: GitHub secrets; `npm run tauri`:
/// `~/.tauri/forgor-gmail.json`). Without them, Gmail sign-in says this build can't.
const CLIENT_ID: &str = match option_env!("FORGOR_GMAIL_CLIENT_ID") {
    Some(v) => v,
    None => "",
};
const CLIENT_SECRET: &str = match option_env!("FORGOR_GMAIL_CLIENT_SECRET") {
    Some(v) => v,
    None => "",
};
const SCOPE: &str = "https://www.googleapis.com/auth/gmail.readonly";
const API: &str = "https://gmail.googleapis.com/gmail/v1/users/me";

fn provider(login_hint: Option<&str>) -> Result<oauth::Provider, String> {
    if CLIENT_ID.is_empty() {
        return Err("Gmail Forgor can't sign in to Google in this build.".into());
    }
    let mut auth_params = HashMap::from([
        // A refresh token, and the account picker every time (another account is another sign-in).
        ("access_type".to_string(), "offline".to_string()),
        ("prompt".to_string(), "select_account consent".to_string()),
    ]);
    if let Some(hint) = login_hint {
        auth_params.insert("login_hint".into(), hint.into());
    }
    Ok(oauth::Provider {
        client_id: CLIENT_ID.into(),
        client_secret: Some(CLIENT_SECRET.to_string()).filter(|s| !s.is_empty()),
        auth_url: "https://accounts.google.com/o/oauth2/v2/auth".into(),
        token_url: "https://oauth2.googleapis.com/token".into(),
        scopes: vec![SCOPE.into()],
        auth_params,
        token_path: None,
    })
}

/// An email address as Google gives it (no spaces, quotes or path characters).
pub(crate) fn valid_email(email: &str) -> bool {
    let at = email.find('@');
    email.len() <= 254 && at.is_some_and(|i| i > 0 && i < email.len() - 1) && email.chars().all(|c| c.is_ascii_alphanumeric() || ".@+_-".contains(c))
}

/// Gmail's message and thread ids: hex.
pub(crate) fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 24 && id.chars().all(|c| c.is_ascii_hexdigit())
}
fn valid_history(id: &str) -> bool {
    !id.is_empty() && id.len() <= 24 && id.chars().all(|c| c.is_ascii_digit())
}

fn secret(email: &str) -> String {
    format!("gmail:{}", email.to_ascii_lowercase())
}

/// Access tokens per account: (token, expires at in ms).
fn cache() -> &'static Mutex<HashMap<String, (String, u64)>> {
    static CACHE: std::sync::OnceLock<Mutex<HashMap<String, (String, u64)>>> = std::sync::OnceLock::new();
    CACHE.get_or_init(Default::default)
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn keep(email: &str, body: &oauth::TokenResponse) -> Result<String, String> {
    if let Some(refresh) = &body.refresh_token {
        secrets::write(secret(email), refresh.clone())?;
    }
    let token = body.access_token.clone().ok_or("Google gave no access token.")?;
    let expires = now_ms() + body.expires_in.unwrap_or(3600) * 1000;
    cache().lock().unwrap_or_else(|e| e.into_inner()).insert(email.to_ascii_lowercase(), (token.clone(), expires));
    Ok(token)
}

/// Errors starting with this: the page shows "sign in again" for the account.
const SIGNED_OUT: &str = "signed-out:";

/// A valid access token for a connected account (refreshed when it runs out).
async fn token(email: &str, fresh: bool) -> Result<String, String> {
    let key = email.to_ascii_lowercase();
    if !fresh {
        if let Some((t, exp)) = cache().lock().unwrap_or_else(|e| e.into_inner()).get(&key) {
            if *exp > now_ms() + 60_000 {
                return Ok(t.clone());
            }
        }
    }
    let _one = oauth::sign_ins().lock().await;
    let refresh = secrets::read(secret(email))?.ok_or_else(|| format!("{SIGNED_OUT} {email} isn't signed in to Gmail Forgor."))?;
    let p = provider(None)?;
    match oauth::token_request(&p, vec![("grant_type", "refresh_token"), ("refresh_token", &refresh)]).await {
        Ok(body) => keep(email, &body),
        Err(oauth::Failure::InvalidGrant) => {
            secrets::remove(secret(email))?;
            Err(format!("{SIGNED_OUT} Google no longer accepts Forgor's sign-in for {email}: sign in again."))
        }
        Err(oauth::Failure::Other(e)) => Err(e),
    }
}

enum Got {
    Json(serde_json::Value),
    NotFound,
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().timeout(Duration::from_secs(30)).build().map_err(|e| e.to_string())
}

fn google_error(status: u16, body: &serde_json::Value) -> String {
    let why = body.pointer("/error/message").and_then(|v| v.as_str()).unwrap_or("");
    format!("Gmail answered {status}{}", if why.is_empty() { String::new() } else { format!(": {why}") })
}

async fn get(email: &str, path_and_query: &str) -> Result<Got, String> {
    let url = format!("{API}{path_and_query}");
    for fresh in [false, true] {
        let res = client()?
            .get(&url)
            .bearer_auth(token(email, fresh).await?)
            .send()
            .await
            .map_err(|e| format!("Couldn't reach Gmail: {e}"))?;
        let status = res.status().as_u16();
        if status == 401 && !fresh {
            continue;
        }
        if status == 404 {
            return Ok(Got::NotFound);
        }
        let body: serde_json::Value = res.json().await.unwrap_or(serde_json::Value::Null);
        if !(200..300).contains(&status) {
            return Err(google_error(status, &body));
        }
        return Ok(Got::Json(body));
    }
    Err(format!("{SIGNED_OUT} Gmail didn't accept the sign-in for {email}: sign in again."))
}

async fn get_json(email: &str, path: &str) -> Result<serde_json::Value, String> {
    match get(email, path).await? {
        Got::Json(v) => Ok(v),
        Got::NotFound => Err("Gmail: not found.".into()),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    email: String,
    /// Where the mailbox's history is now (new mail is asked for from here).
    history_id: String,
}

fn profile_of(v: &serde_json::Value) -> Result<Profile, String> {
    let email = v.get("emailAddress").and_then(|v| v.as_str()).filter(|e| valid_email(e)).ok_or("Gmail gave no address.")?;
    let history_id = v.get("historyId").and_then(|v| v.as_str()).filter(|h| valid_history(h)).ok_or("Gmail gave no history id.")?;
    Ok(Profile { email: email.to_ascii_lowercase(), history_id: history_id.into() })
}

fn only_main(caller: &tauri::Webview) -> Result<(), String> {
    if caller.label() == "main" { Ok(()) } else { Err("Not allowed from this page.".into()) }
}

/// Signs a Google account in (the browser's account picker) and answers which one it was.
#[tauri::command]
pub async fn gmail_connect(webview: tauri::Webview, hint: Option<String>) -> Result<Profile, String> {
    only_main(&webview)?;
    let hint = hint.filter(|h| valid_email(h));
    let p = provider(hint.as_deref())?;
    let body = {
        let _one = oauth::sign_ins().lock().await;
        oauth::sign_in(&p).await?
    };
    let access = body.access_token.clone().ok_or("Google gave no access token.")?;
    // Which account was picked: its profile, asked with the new token.
    let res = client()?.get(format!("{API}/profile")).bearer_auth(&access).send().await.map_err(|e| format!("Couldn't reach Gmail: {e}"))?;
    let status = res.status().as_u16();
    let v: serde_json::Value = res.json().await.unwrap_or(serde_json::Value::Null);
    if !(200..300).contains(&status) {
        return Err(google_error(status, &v));
    }
    let profile = profile_of(&v)?;
    if body.refresh_token.is_none() && secrets::read(secret(&profile.email))?.is_none() {
        return Err("Google gave no lasting sign-in: try again.".into());
    }
    keep(&profile.email, &body)?;
    Ok(profile)
}

/// Forgets an account's sign-in (Forgor stays listed under the Google account's third-party access until removed there).
#[tauri::command]
pub fn gmail_disconnect(webview: tauri::Webview, email: String) -> Result<(), String> {
    only_main(&webview)?;
    if !valid_email(&email) {
        return Err("Not an email address.".into());
    }
    cache().lock().unwrap_or_else(|e| e.into_inner()).remove(&email.to_ascii_lowercase());
    secrets::remove(secret(&email))
}

#[tauri::command]
pub async fn gmail_profile(webview: tauri::Webview, email: String) -> Result<Profile, String> {
    only_main(&webview)?;
    if !valid_email(&email) {
        return Err("Not an email address.".into());
    }
    profile_of(&get_json(&email, "/profile").await?)
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Added {
    id: String,
    thread_id: String,
    label_ids: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct History {
    /// Where the history is now.
    history_id: String,
    /// Messages that came in since (oldest first; the page keeps the inbox's).
    added: Vec<Added>,
    /// Threads with any change since (labels, deletions, new messages): the
    /// page checks the ones it shows as items.
    touched: Vec<String>,
    /// The start was too old (Gmail keeps about a week): start again from `history_id`.
    expired: bool,
}

fn labels(v: Option<&serde_json::Value>) -> Vec<String> {
    v.and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|l| l.as_str())
                .filter(|l| l.len() <= 64 && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
                .take(50)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

/// The threads any change in one page of history.list was about.
fn touched_in(page: &serde_json::Value, out: &mut Vec<String>) {
    for record in page.get("history").and_then(|v| v.as_array()).into_iter().flatten() {
        for m in record.get("messages").and_then(|v| v.as_array()).into_iter().flatten() {
            if let Some(t) = m.get("threadId").and_then(|v| v.as_str()).filter(|s| valid_id(s)) {
                if out.len() < 5000 && !out.iter().any(|x| x == t) {
                    out.push(t.into());
                }
            }
        }
    }
}

/// The new messages in one page of history.list.
fn added_in(page: &serde_json::Value) -> Vec<Added> {
    let mut out = vec![];
    for record in page.get("history").and_then(|v| v.as_array()).into_iter().flatten() {
        for a in record.get("messagesAdded").and_then(|v| v.as_array()).into_iter().flatten() {
            let Some(m) = a.get("message") else { continue };
            let id = m.get("id").and_then(|v| v.as_str()).filter(|s| valid_id(s));
            let thread = m.get("threadId").and_then(|v| v.as_str()).filter(|s| valid_id(s));
            if let (Some(id), Some(thread)) = (id, thread) {
                out.push(Added { id: id.into(), thread_id: thread.into(), label_ids: labels(m.get("labelIds")) });
            }
        }
    }
    out
}

/// What changed since `start` (at most 10 pages of 500).
#[tauri::command]
pub async fn gmail_history(webview: tauri::Webview, email: String, start: String) -> Result<History, String> {
    only_main(&webview)?;
    if !valid_email(&email) || !valid_history(&start) {
        return Err("Not a mailbox or history id.".into());
    }
    let mut added = vec![];
    let mut touched = vec![];
    let mut page_token: Option<String> = None;
    let mut history_id = start.clone();
    for _ in 0..10 {
        let mut path = format!("/history?startHistoryId={start}&maxResults=500");
        if let Some(t) = &page_token {
            path.push_str(&format!("&pageToken={}", url::form_urlencoded::byte_serialize(t.as_bytes()).collect::<String>()));
        }
        let page = match get(&email, &path).await? {
            Got::Json(v) => v,
            Got::NotFound => {
                let p = profile_of(&get_json(&email, "/profile").await?)?;
                return Ok(History { history_id: p.history_id, added: vec![], touched: vec![], expired: true });
            }
        };
        if let Some(h) = page.get("historyId").and_then(|v| v.as_str()).filter(|h| valid_history(h)) {
            history_id = h.into();
        }
        added.extend(added_in(&page));
        touched_in(&page, &mut touched);
        page_token = page.get("nextPageToken").and_then(|v| v.as_str()).map(str::to_string);
        if page_token.is_none() {
            break;
        }
    }
    Ok(History { history_id, added, touched, expired: false })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    id: String,
    thread_id: String,
    label_ids: Vec<String>,
    /// "Anna Jansen <anna@x.nl>", as sent.
    from: String,
    subject: String,
    /// Gmail's short preview of the text (HTML entities as Gmail sends them).
    snippet: String,
    /// When it came in (ms).
    at: u64,
}

/// Text from someone else's mail: capped, no control characters (shown as text only).
fn clean(v: Option<&serde_json::Value>, max: usize) -> String {
    v.and_then(|v| v.as_str()).unwrap_or_default().chars().filter(|c| !c.is_control()).take(max).collect()
}

fn message_of(v: &serde_json::Value) -> Option<Message> {
    let header = |name: &str| {
        v.pointer("/payload/headers")?
            .as_array()?
            .iter()
            .find(|h| h.get("name").and_then(|n| n.as_str()).is_some_and(|n| n.eq_ignore_ascii_case(name)))
            .and_then(|h| h.get("value"))
    };
    Some(Message {
        id: v.get("id").and_then(|v| v.as_str()).filter(|s| valid_id(s))?.into(),
        thread_id: v.get("threadId").and_then(|v| v.as_str()).filter(|s| valid_id(s))?.into(),
        label_ids: labels(v.get("labelIds")),
        from: clean(header("From"), 200),
        subject: clean(header("Subject"), 300),
        snippet: clean(v.get("snippet"), 300),
        at: v.get("internalDate").and_then(|v| v.as_str()).and_then(|s| s.parse().ok()).unwrap_or(0),
    })
}

/// One message's sender, subject and preview (never its body). None: it's gone.
#[tauri::command]
pub async fn gmail_message(webview: tauri::Webview, email: String, id: String) -> Result<Option<Message>, String> {
    only_main(&webview)?;
    if !valid_email(&email) || !valid_id(&id) {
        return Err("Not a mailbox or message id.".into());
    }
    match get(&email, &format!("/messages/{id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject")).await? {
        Got::Json(v) => Ok(message_of(&v)),
        Got::NotFound => Ok(None),
    }
}

/// A thread's labels (of all its messages), or None when it's gone (deleted for good).
#[tauri::command]
pub async fn gmail_thread_labels(webview: tauri::Webview, email: String, id: String) -> Result<Option<Vec<String>>, String> {
    only_main(&webview)?;
    if !valid_email(&email) || !valid_id(&id) {
        return Err("Not a mailbox or thread id.".into());
    }
    match get(&email, &format!("/threads/{id}?format=minimal")).await? {
        Got::Json(v) => {
            let mut all: Vec<String> = vec![];
            for m in v.get("messages").and_then(|v| v.as_array()).into_iter().flatten() {
                for l in labels(m.get("labelIds")) {
                    if !all.contains(&l) {
                        all.push(l);
                    }
                }
            }
            Ok(Some(all))
        }
        Got::NotFound => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_addresses_and_ids() {
        assert!(valid_email("someone@example.com"));
        assert!(valid_email("a.b+c@x.nl"));
        for bad in ["", "@x.nl", "a@", "a b@x.nl", "a@x.nl/../y", "a@x.nl?q", "a\"@x.nl"] {
            assert!(!valid_email(bad), "{bad}");
        }
        assert!(valid_id("18c2f0a9b1d3e4f5"));
        assert!(!valid_id("18c2/../x"));
        assert!(!valid_id(""));
        assert!(valid_history("123456"));
        assert!(!valid_history("12a"));
        assert_eq!(secret("Someone@Example.com"), "gmail:someone@example.com");
    }

    #[test]
    fn history_gives_new_inbox_messages() {
        let page = serde_json::json!({
            "history": [
                { "id": "2", "messagesAdded": [{ "message": { "id": "a1", "threadId": "f1", "labelIds": ["INBOX", "CATEGORY_PERSONAL", "UNREAD"] } }] },
                { "id": "3", "messages": [{ "id": "b2" }] },
                { "id": "4", "messagesAdded": [{ "message": { "id": "../x", "threadId": "f1" } }, { "message": { "id": "c3", "threadId": "f2", "labelIds": ["INBOX", "bad label!"] } }] }
            ],
            "historyId": "9"
        });
        assert_eq!(
            added_in(&page),
            vec![
                Added { id: "a1".into(), thread_id: "f1".into(), label_ids: vec!["INBOX".into(), "CATEGORY_PERSONAL".into(), "UNREAD".into()] },
                Added { id: "c3".into(), thread_id: "f2".into(), label_ids: vec!["INBOX".into()] },
            ]
        );
        assert!(added_in(&serde_json::json!({ "historyId": "9" })).is_empty());
        let mut touched = vec![];
        touched_in(&serde_json::json!({ "history": [{ "messages": [{ "id": "a1", "threadId": "f1" }, { "id": "a2", "threadId": "f1" }, { "id": "x", "threadId": "../" }] }, { "messages": [{ "id": "c3", "threadId": "f2" }] }] }), &mut touched);
        assert_eq!(touched, vec!["f1".to_string(), "f2".to_string()]);
    }

    #[test]
    fn a_message_is_its_headers_and_snippet() {
        let v = serde_json::json!({
            "id": "a1", "threadId": "f1", "labelIds": ["INBOX"], "snippet": "Hi\u{7} there", "internalDate": "1796169600000",
            "payload": { "headers": [{ "name": "From", "value": "Anna <anna@x.nl>" }, { "name": "subject", "value": "Offerte" }] }
        });
        let m = message_of(&v).unwrap();
        assert_eq!((m.from.as_str(), m.subject.as_str(), m.snippet.as_str(), m.at), ("Anna <anna@x.nl>", "Offerte", "Hi there", 1_796_169_600_000));
        assert!(message_of(&serde_json::json!({ "id": "a1" })).is_none());
    }
}
