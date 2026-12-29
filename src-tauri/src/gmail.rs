//! Gmail Forgor's reading side: the Gmail API, read-only, for Forgor's own
//! notifications and items (and, when the user turns on todos from starred or
//! labelled threads, one narrow write: a star or own label on/off), plus the shared Google
//! sign-in that Google Calendar's meeting bar uses too (gcal.rs). (The mail itself is Gmail's web app in a child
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
use crate::access::only_main;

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
/// Only asked for when the user turns on "Make todos from" (Gmail Forgor 1.1.0): Forgor then
/// takes the star or a chosen label off a thread whose todo is ticked off. `gmail_thread_label`
/// is the only command that uses it, and it can do nothing else.
const MODIFY: &str = "https://www.googleapis.com/auth/gmail.modify";
/// Google Calendar's meetings for the meeting bar (Google Calendar plugin, gcal.rs): read-only.
const CALENDAR: &str = "https://www.googleapis.com/auth/calendar.events.readonly";
/// Which account was picked (the address), whatever else is asked for.
const EMAIL: &str = "https://www.googleapis.com/auth/userinfo.email";
const API: &str = "https://gmail.googleapis.com/gmail/v1/users/me";

/// The Google plugins share one sign-in per account (Gmail Forgor, Google Calendar): a sign-in
/// asks for what every Google plugin that's on needs (`want`: "mail", "modify", "calendar"), and
/// `include_granted_scopes` keeps what was granted before.
fn provider(login_hint: Option<&str>, want: &[String]) -> Result<oauth::Provider, String> {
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
    // Signing in again for more keeps what was granted before.
    auth_params.insert("include_granted_scopes".into(), "true".into());
    let mut scopes = vec![EMAIL.to_string()];
    for w in want {
        match w.as_str() {
            "mail" => scopes.push(SCOPE.into()),
            "modify" => scopes.push(MODIFY.into()),
            "calendar" => scopes.push(CALENDAR.into()),
            _ => {}
        }
    }
    scopes.dedup();
    Ok(oauth::Provider {
        client_id: CLIENT_ID.into(),
        client_secret: Some(CLIENT_SECRET.to_string()).filter(|s| !s.is_empty()),
        auth_url: "https://accounts.google.com/o/oauth2/v2/auth".into(),
        token_url: "https://oauth2.googleapis.com/token".into(),
        scopes,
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

/// Per account: what its sign-in allows ("mail", "modify", "calendar"), from Google's token answers.
fn granted() -> &'static Mutex<HashMap<String, Vec<String>>> {
    static GRANTED: std::sync::OnceLock<Mutex<HashMap<String, Vec<String>>>> = std::sync::OnceLock::new();
    GRANTED.get_or_init(Default::default)
}

/// Google's `scope` answer as the names the plugins use.
fn granted_names(scope: &str) -> Vec<String> {
    let has = |s: &[&str]| scope.split_whitespace().any(|x| s.contains(&x));
    let mut out = vec![];
    if has(&[SCOPE, MODIFY, "https://mail.google.com/"]) {
        out.push("mail".to_string());
    }
    if has(&[MODIFY, "https://mail.google.com/"]) {
        out.push("modify".into());
    }
    if has(&[CALENDAR, "https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/calendar", "https://www.googleapis.com/auth/calendar.events"]) {
        out.push("calendar".into());
    }
    out
}

pub(crate) fn has_granted(email: &str, what: &str) -> Option<bool> {
    granted().lock().unwrap_or_else(|e| e.into_inner()).get(&email.to_ascii_lowercase()).map(|g| g.iter().any(|x| x == what))
}

fn keep(email: &str, body: &oauth::TokenResponse) -> Result<String, String> {
    if let Some(refresh) = &body.refresh_token {
        secrets::write(secret(email), refresh.clone())?;
    }
    if let Some(scope) = &body.scope {
        granted().lock().unwrap_or_else(|e| e.into_inner()).insert(email.to_ascii_lowercase(), granted_names(scope));
    }
    let token = body.access_token.clone().ok_or("Google gave no access token.")?;
    let expires = now_ms() + body.expires_in.unwrap_or(3600) * 1000;
    cache().lock().unwrap_or_else(|e| e.into_inner()).insert(email.to_ascii_lowercase(), (token.clone(), expires));
    Ok(token)
}

/// Errors starting with this: the page shows "sign in again" for the account.
const SIGNED_OUT: &str = "signed-out:";

/// A valid access token for a connected account (refreshed when it runs out).
pub(crate) async fn token(email: &str, fresh: bool) -> Result<String, String> {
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
    let p = provider(None, &[])?;
    match oauth::token_request(&p, vec![("grant_type", "refresh_token"), ("refresh_token", &refresh)]).await {
        Ok(body) => keep(email, &body),
        Err(oauth::Failure::InvalidGrant) => {
            secrets::remove(secret(email))?;
            Err(format!("{SIGNED_OUT} Google no longer accepts Forgor's sign-in for {email}: sign in again."))
        }
        Err(oauth::Failure::Other(e)) => Err(e),
    }
}

pub(crate) enum Got {
    Json(serde_json::Value),
    NotFound,
}

/// One client for every request (a clone shares its connection pool), so calls reuse open connections instead of a new TLS handshake each.
fn client() -> Result<reqwest::Client, String> {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c.clone());
    }
    let made = reqwest::Client::builder().timeout(Duration::from_secs(30)).build().map_err(|e| e.to_string())?;
    Ok(CLIENT.get_or_init(|| made).clone())
}

pub(crate) fn google_error(status: u16, body: &serde_json::Value) -> String {
    let why = body.pointer("/error/message").and_then(|v| v.as_str()).unwrap_or("");
    format!("Gmail answered {status}{}", if why.is_empty() { String::new() } else { format!(": {why}") })
}

async fn get(email: &str, path_and_query: &str) -> Result<Got, String> {
    get_url(email, &format!("{API}{path_and_query}")).await
}

/// A GET on one of Google's APIs with the account's token (refreshed once on a 401).
pub(crate) async fn get_url(email: &str, url: &str) -> Result<Got, String> {
    for fresh in [false, true] {
        let res = client()?
            .get(url)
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
    /// Where the mailbox's history is now (new mail is asked for from here). None: this
    /// sign-in doesn't allow reading mail (only another Google plugin asked for it).
    history_id: Option<String>,
}

fn profile_of(v: &serde_json::Value) -> Result<Profile, String> {
    let email = v.get("emailAddress").and_then(|v| v.as_str()).filter(|e| valid_email(e)).ok_or("Gmail gave no address.")?;
    let history_id = v.get("historyId").and_then(|v| v.as_str()).filter(|h| valid_history(h)).ok_or("Gmail gave no history id.")?;
    Ok(Profile { email: email.to_ascii_lowercase(), history_id: Some(history_id.into()) })
}

/// Signs a Google account in (the browser's account picker) and answers which one it was.
#[tauri::command]
pub async fn gmail_connect(webview: tauri::Webview, hint: Option<String>, want: Vec<String>) -> Result<Profile, String> {
    only_main(&webview)?;
    let hint = hint.filter(|h| valid_email(h));
    let p = provider(hint.as_deref(), &want)?;
    let body = {
        let _one = oauth::sign_ins().lock().await;
        oauth::sign_in(&p).await?
    };
    let access = body.access_token.clone().ok_or("Google gave no access token.")?;
    // Which account was picked: Google's user info, asked with the new token.
    let res = client()?.get("https://www.googleapis.com/oauth2/v3/userinfo").bearer_auth(&access).send().await.map_err(|e| format!("Couldn't reach Google: {e}"))?;
    let status = res.status().as_u16();
    let v: serde_json::Value = res.json().await.unwrap_or(serde_json::Value::Null);
    if !(200..300).contains(&status) {
        return Err(google_error(status, &v));
    }
    let email = v.get("email").and_then(|v| v.as_str()).filter(|e| valid_email(e)).ok_or("Google gave no address.")?.to_ascii_lowercase();
    // Where its mail history is now, when this sign-in may read mail.
    let mut profile = Profile { email, history_id: None };
    if body.scope.as_deref().map(granted_names).unwrap_or_default().iter().any(|g| g == "mail") {
        let res = client()?.get(format!("{API}/profile")).bearer_auth(&access).send().await.map_err(|e| format!("Couldn't reach Gmail: {e}"))?;
        let status = res.status().as_u16();
        let v: serde_json::Value = res.json().await.unwrap_or(serde_json::Value::Null);
        if !(200..300).contains(&status) {
            return Err(google_error(status, &v));
        }
        profile.history_id = profile_of(&v)?.history_id;
    }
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
    granted().lock().unwrap_or_else(|e| e.into_inner()).remove(&email.to_ascii_lowercase());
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

/// The threads any change in one page of history.list was about: the record's `messages` and
/// every change-type list (`labelsRemoved` is an archive, `messagesDeleted` a deletion). Google's
/// docs advise the change-type lists over `messages`; up to Gmail Forgor 1.2.0 only `messages` was
/// read, and a thread archived elsewhere could stay an item.
fn touched_in(page: &serde_json::Value, out: &mut Vec<String>) {
    let mut add = |m: &serde_json::Value| {
        if let Some(t) = m.get("threadId").and_then(|v| v.as_str()).filter(|s| valid_id(s)) {
            if out.len() < 5000 && !out.iter().any(|x| x == t) {
                out.push(t.into());
            }
        }
    };
    for record in page.get("history").and_then(|v| v.as_array()).into_iter().flatten() {
        for m in record.get("messages").and_then(|v| v.as_array()).into_iter().flatten() {
            add(m);
        }
        for kind in ["messagesAdded", "messagesDeleted", "labelsAdded", "labelsRemoved"] {
            for change in record.get(kind).and_then(|v| v.as_array()).into_iter().flatten() {
                if let Some(m) = change.get("message") {
                    add(m);
                }
            }
        }
    }
}

/// The id of the last record in one page of history.list (where a look cut short carries on).
fn last_record(page: &serde_json::Value) -> Option<String> {
    page.get("history")?.as_array()?.iter().rev().find_map(|r| r.get("id").and_then(|v| v.as_str()).filter(|h| valid_history(h)).map(str::to_string))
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
    let mut last: Option<String> = None;
    for _ in 0..10 {
        let mut path = format!("/history?startHistoryId={start}&maxResults=500");
        if let Some(t) = &page_token {
            path.push_str(&format!("&pageToken={}", url::form_urlencoded::byte_serialize(t.as_bytes()).collect::<String>()));
        }
        let page = match get(&email, &path).await? {
            Got::Json(v) => v,
            Got::NotFound => {
                let p = profile_of(&get_json(&email, "/profile").await?)?;
                return Ok(History { history_id: p.history_id.unwrap_or(start), added: vec![], touched: vec![], expired: true });
            }
        };
        if let Some(h) = page.get("historyId").and_then(|v| v.as_str()).filter(|h| valid_history(h)) {
            history_id = h.into();
        }
        added.extend(added_in(&page));
        touched_in(&page, &mut touched);
        last = last_record(&page).or(last);
        page_token = page.get("nextPageToken").and_then(|v| v.as_str()).map(str::to_string);
        if page_token.is_none() {
            break;
        }
    }
    // Cut short (more than 10 pages): the next look carries on after the last record read, not
    // from the mailbox's current id (that skipped the rest, archives included).
    if page_token.is_some() {
        if let Some(last) = last {
            history_id = last;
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

/// Gmail's own number beside Inbox: the unread conversations in the Primary inbox (the inbox without its other
/// tabs, as `inPrimaryInbox` in state.ts). The INBOX label's own count has every tab's mail in it.
const UNREAD_PATH: &str = "/threads?maxResults=500&fields=nextPageToken,threads/id&q=in%3Ainbox%20is%3Aunread%20-category%3Asocial%20-category%3Apromotions%20-category%3Aupdates%20-category%3Aforums";

/// How many unread conversations the Primary inbox has now (counted up to 2,000).
#[tauri::command]
pub async fn gmail_unread(webview: tauri::Webview, email: String) -> Result<usize, String> {
    only_main(&webview)?;
    if !valid_email(&email) {
        return Err("Not an email address.".into());
    }
    let mut count = 0;
    let mut path = UNREAD_PATH.to_string();
    for _ in 0..4 {
        let page = get_json(&email, &path).await?;
        count += page.get("threads").and_then(|v| v.as_array()).map_or(0, Vec::len);
        let Some(next) = page.get("nextPageToken").and_then(|v| v.as_str()) else { break };
        path = format!("{UNREAD_PATH}&pageToken={}", url::form_urlencoded::byte_serialize(next.as_bytes()).collect::<String>());
    }
    Ok(count)
}

// ------------------------------------------------------------------ todos (Gmail Forgor 1.1.0)

/// A label Forgor may list threads of or take off one: the star, or one of the user's own labels
/// (`Label_<n>`). Never INBOX, TRASH, SPAM, UNREAD or the like.
fn todo_label(label: &str) -> bool {
    label == "STARRED" || (label.starts_with("Label_") && label.len() <= 40 && label[6..].chars().all(|c| c.is_ascii_digit()) && label.len() > 6)
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Label {
    id: String,
    name: String,
}

/// The user's own labels (for picking which ones make todos).
#[tauri::command]
pub async fn gmail_labels(webview: tauri::Webview, email: String) -> Result<Vec<Label>, String> {
    only_main(&webview)?;
    if !valid_email(&email) {
        return Err("Not an email address.".into());
    }
    Ok(labels_of(&get_json(&email, "/labels").await?))
}

fn labels_of(v: &serde_json::Value) -> Vec<Label> {
    let mut out: Vec<Label> = v
        .get("labels")
        .and_then(|v| v.as_array())
        .into_iter()
        .flatten()
        .filter(|l| l.get("type").and_then(|t| t.as_str()) == Some("user"))
        .filter_map(|l| {
            let id = l.get("id").and_then(|v| v.as_str()).filter(|id| todo_label(id))?;
            let name = clean(l.get("name"), 200);
            (!name.is_empty()).then(|| Label { id: id.into(), name })
        })
        .take(500)
        .collect();
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

/// The threads with this label now (the star or a label of the user's), newest first, at most 500.
#[tauri::command]
pub async fn gmail_labelled(webview: tauri::Webview, email: String, label: String) -> Result<Vec<String>, String> {
    only_main(&webview)?;
    if !valid_email(&email) || !todo_label(&label) {
        return Err("Not a mailbox or label.".into());
    }
    let mut out: Vec<String> = vec![];
    let mut page_token: Option<String> = None;
    for _ in 0..5 {
        let mut path = format!("/threads?labelIds={label}&maxResults=100");
        if let Some(t) = &page_token {
            path.push_str(&format!("&pageToken={}", url::form_urlencoded::byte_serialize(t.as_bytes()).collect::<String>()));
        }
        let page = get_json(&email, &path).await?;
        for t in page.get("threads").and_then(|v| v.as_array()).into_iter().flatten() {
            if let Some(id) = t.get("id").and_then(|v| v.as_str()).filter(|s| valid_id(s)) {
                if !out.iter().any(|x| x == id) {
                    out.push(id.into());
                }
            }
        }
        page_token = page.get("nextPageToken").and_then(|v| v.as_str()).map(str::to_string);
        if page_token.is_none() {
            break;
        }
    }
    Ok(out)
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ThreadInfo {
    id: String,
    /// The first message's subject.
    subject: String,
    /// Who it's from: the first sender that isn't this mailbox ("Anna <anna@x.nl>").
    from: String,
    /// The newest message's preview.
    snippet: String,
    /// When the newest message came in (ms).
    at: u64,
}

fn thread_of(v: &serde_json::Value, me: &str) -> Option<ThreadInfo> {
    let messages: Vec<Message> = v.get("messages").and_then(|v| v.as_array())?.iter().filter_map(message_of).collect();
    let first = messages.first()?;
    let last = messages.last()?;
    let me = me.to_ascii_lowercase();
    let from = messages.iter().map(|m| &m.from).find(|f| !f.to_ascii_lowercase().contains(&me)).unwrap_or(&first.from);
    Some(ThreadInfo {
        id: v.get("id").and_then(|v| v.as_str()).filter(|s| valid_id(s))?.into(),
        subject: first.subject.clone(),
        from: from.clone(),
        snippet: last.snippet.clone(),
        at: last.at,
    })
}

/// A thread's subject, sender and preview (headers only, never a body). None: it's gone.
#[tauri::command]
pub async fn gmail_thread(webview: tauri::Webview, email: String, id: String) -> Result<Option<ThreadInfo>, String> {
    only_main(&webview)?;
    if !valid_email(&email) || !valid_id(&id) {
        return Err("Not a mailbox or thread id.".into());
    }
    match get(&email, &format!("/threads/{id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject")).await? {
        Got::Json(v) => Ok(thread_of(&v, &email)),
        Got::NotFound => Ok(None),
    }
}

/// What the account's sign-in allows ("mail", "modify", "calendar"): the plugins ask the user to
/// allow what they need ("Allow in Google").
#[tauri::command]
pub async fn google_scopes(webview: tauri::Webview, email: String) -> Result<Vec<String>, String> {
    only_main(&webview)?;
    if !valid_email(&email) {
        return Err("Not an email address.".into());
    }
    let key = email.to_ascii_lowercase();
    if let Some(v) = granted().lock().unwrap_or_else(|e| e.into_inner()).get(&key) {
        return Ok(v.clone());
    }
    // Not known this run: a fresh token's answer says.
    token(&email, true).await?;
    Ok(granted().lock().unwrap_or_else(|e| e.into_inner()).get(&key).cloned().unwrap_or_default())
}

/// Errors starting with this: the account must sign in again to allow changes.
const NEEDS_MODIFY: &str = "needs-modify:";

/// Puts the star or one of the user's labels on a thread, or takes it off (a todo ticked off or
/// reopened in Forgor). The only change Forgor ever makes in Gmail: no other label, never
/// sending, archiving or deleting.
#[tauri::command]
pub async fn gmail_thread_label(webview: tauri::Webview, email: String, thread: String, label: String, on: bool) -> Result<(), String> {
    only_main(&webview)?;
    if !valid_email(&email) || !valid_id(&thread) || !todo_label(&label) {
        return Err("Not a mailbox, thread or label Forgor may change.".into());
    }
    let body = if on { serde_json::json!({ "addLabelIds": [label] }) } else { serde_json::json!({ "removeLabelIds": [label] }) };
    let url = format!("{API}/threads/{thread}/modify");
    for fresh in [false, true] {
        let res = client()?
            .post(&url)
            .bearer_auth(token(&email, fresh).await?)
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Couldn't reach Gmail: {e}"))?;
        let status = res.status().as_u16();
        if status == 401 && !fresh {
            continue;
        }
        if status == 404 {
            return Ok(());
        }
        let v: serde_json::Value = res.json().await.unwrap_or(serde_json::Value::Null);
        if status == 403 {
            if let Some(g) = granted().lock().unwrap_or_else(|e| e.into_inner()).get_mut(&email.to_ascii_lowercase()) {
                g.retain(|x| x != "modify");
            }
            return Err(format!("{NEEDS_MODIFY} Forgor may only read {email}: click Allow in Google in Gmail Forgor's settings to let it take stars and labels off."));
        }
        if !(200..300).contains(&status) {
            return Err(google_error(status, &v));
        }
        return Ok(());
    }
    Err(format!("{SIGNED_OUT} Gmail didn't accept the sign-in for {email}: sign in again."))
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
        // An archive (INBOX taken off) and a deletion count, also without `messages`.
        let mut touched = vec![];
        let page = serde_json::json!({ "history": [
            { "id": "11", "labelsRemoved": [{ "message": { "id": "m1", "threadId": "a1" }, "labelIds": ["INBOX"] }] },
            { "id": "12", "messagesDeleted": [{ "message": { "id": "m2", "threadId": "b2" } }] },
            { "id": "13", "labelsAdded": [{ "message": { "id": "m3", "threadId": "c3" }, "labelIds": ["TRASH"] }] }
        ] });
        touched_in(&page, &mut touched);
        assert_eq!(touched, vec!["a1".to_string(), "b2".to_string(), "c3".to_string()]);
        assert_eq!(last_record(&page).as_deref(), Some("13"));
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

    #[test]
    fn unread_is_the_primary_inbox_only() {
        let url = url::Url::parse(&format!("{API}{UNREAD_PATH}")).unwrap();
        let q = url.query_pairs().find(|(k, _)| k == "q").unwrap().1.into_owned();
        assert_eq!(q, "in:inbox is:unread -category:social -category:promotions -category:updates -category:forums");
    }

    #[test]
    fn todos_only_touch_the_star_and_own_labels() {
        for ok in ["STARRED", "Label_1", "Label_4029384756"] {
            assert!(todo_label(ok), "{ok}");
        }
        for bad in ["INBOX", "TRASH", "SPAM", "UNREAD", "Label_", "Label_x", "Label_1/../x", "CATEGORY_PERSONAL", ""] {
            assert!(!todo_label(bad), "{bad}");
        }
        assert_eq!(granted_names("https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.modify"), vec!["mail", "modify"]);
        assert_eq!(granted_names("https://www.googleapis.com/auth/gmail.readonly"), vec!["mail"]);
        assert_eq!(granted_names("openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/calendar.events.readonly"), vec!["calendar"]);
        let labels = labels_of(&serde_json::json!({ "labels": [
            { "id": "INBOX", "name": "INBOX", "type": "system" },
            { "id": "Label_2", "name": "Opvolgen", "type": "user" },
            { "id": "Label_1", "name": "acties", "type": "user" },
            { "id": "../x", "name": "bad", "type": "user" }
        ] }));
        assert_eq!(labels, vec![Label { id: "Label_1".into(), name: "acties".into() }, Label { id: "Label_2".into(), name: "Opvolgen".into() }]);
    }

    #[test]
    fn a_thread_is_from_the_first_other_sender() {
        let msg = |id: &str, from: &str, subject: &str, at: &str| serde_json::json!({ "id": id, "threadId": "f1", "snippet": format!("text {id}"), "internalDate": at, "payload": { "headers": [{ "name": "From", "value": from }, { "name": "Subject", "value": subject }] } });
        let v = serde_json::json!({ "id": "f1", "messages": [msg("a1", "Me <me@bh.nl>", "Offerte", "1"), msg("a2", "Anna <anna@acme.nl>", "Re: Offerte", "2")] });
        let t = thread_of(&v, "ME@bh.nl").unwrap();
        assert_eq!(t, ThreadInfo { id: "f1".into(), subject: "Offerte".into(), from: "Anna <anna@acme.nl>".into(), snippet: "text a2".into(), at: 2 });
        assert!(thread_of(&serde_json::json!({ "id": "f1", "messages": [] }), "me@bh.nl").is_none());
    }
}
