//! Jira Cloud: requests with the user's email + API token (Basic auth). The
//! token lives in the OS keychain (macOS Keychain / Windows Credential
//! Manager), never in the database or settings. Requests go through Rust
//! because the webview can't call Atlassian directly (CORS).

use serde::Serialize;
use std::time::Duration;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    /// Normalized: "https://acme.atlassian.net".
    pub site: String,
    pub account_id: String,
    pub display_name: String,
    pub email: String,
}

/// "acme", "acme.atlassian.net" or any URL on the site → "https://acme.atlassian.net".
fn normalize_site(input: &str) -> Result<String, String> {
    let s = input.trim().trim_start_matches("https://").trim_start_matches("http://");
    let host = s.split(['/', '?', '#']).next().unwrap_or("").to_lowercase();
    let host = if host.contains('.') { host } else { format!("{host}.atlassian.net") };
    let valid = host.len() > ".atlassian.net".len() && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.');
    if !valid {
        return Err("Enter your Jira address, e.g. yourcompany.atlassian.net".into());
    }
    Ok(format!("https://{host}"))
}

/// The token's name in the keychain (secrets.rs, which caches it per run).
fn secret(site: &str, email: &str) -> String {
    format!("jira:{email} @ {site}")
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

async fn get(site: &str, email: &str, token: &str, path: &str) -> Result<serde_json::Value, String> {
    request(site, email, token, reqwest::Method::GET, path, None).await
}

async fn request(site: &str, email: &str, token: &str, method: reqwest::Method, path: &str, body: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
    let mut req = client()?.request(method, format!("{site}{path}")).basic_auth(email, Some(token)).header("Accept", "application/json");
    if let Some(body) = body {
        req = req.json(&body);
    }
    let response = req
        .send()
        .await
        .map_err(|e| if e.is_timeout() { "Jira didn't answer in time".to_string() } else { format!("Couldn't reach Jira: {e}") })?;
    let status = response.status().as_u16();
    let body = response.text().await.map_err(|e| e.to_string())?;
    match status {
        // Changes answer 204 without a body.
        200..=299 if body.trim().is_empty() => Ok(serde_json::Value::Null),
        200..=299 => serde_json::from_str(&body).map_err(|e| format!("Unexpected answer from Jira: {e}")),
        400 => Err(match jira_message(&body) {
            Some(m) => format!("Jira refused this: {m}"),
            None => raw_error(status, &body),
        }),
        401 => Err("Jira didn't accept the email and API token (wrong, expired or revoked). Connect again in Settings → Jira.".into()),
        403 => Err("Your Jira account has no access to this.".into()),
        404 => Err("Not found in Jira (deleted, or no access).".into()),
        429 => Err("Jira is limiting requests right now; try again in a minute.".into()),
        _ => Err(match jira_message(&body) {
            Some(m) => format!("Jira answered {status}: {m}"),
            None => raw_error(status, &body),
        }),
    }
}

/// "Jira answered <status>: <body>": the page (lib/serviceError.ts) shows a sentence for the
/// status and sends the body (often a whole HTML error page) to the console only.
fn raw_error(status: u16, body: &str) -> String {
    format!("Jira answered {status}: {}", body.chars().take(4000).collect::<String>())
}

/// Jira's error text ("errorMessages" / "errors"), if it gave any.
fn jira_message(body: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(body).unwrap_or_default();
    let mut parts: Vec<String> = v["errorMessages"].as_array().into_iter().flatten().filter_map(|m| m.as_str().map(String::from)).collect();
    if let Some(errors) = v["errors"].as_object() {
        parts.extend(errors.values().filter_map(|m| m.as_str().map(String::from)));
    }
    (!parts.is_empty()).then(|| parts.join(" "))
}

/// Checks the token with Jira and stores it in the keychain.
#[tauri::command]
pub async fn jira_connect(site: String, email: String, token: String) -> Result<Account, String> {
    let site = normalize_site(&site)?;
    let (email, token) = (email.trim().to_string(), token.trim().to_string());
    if email.is_empty() || token.is_empty() {
        return Err("Enter your email and an API token".into());
    }
    let me = get(&site, &email, &token, "/rest/api/3/myself").await?;
    crate::secrets::write(secret(&site, &email), token)?;
    Ok(Account {
        site,
        account_id: me["accountId"].as_str().unwrap_or_default().to_string(),
        display_name: me["displayName"].as_str().unwrap_or(&email).to_string(),
        email,
    })
}

/// Forgets the token.
#[tauri::command]
pub fn jira_disconnect(site: String, email: String) -> Result<(), String> {
    crate::secrets::remove(secret(&site, &email))
}

/// GET a Jira REST path ("/rest/api/3/…" or "/rest/agile/1.0/…") on the connected site.
#[tauri::command]
pub async fn jira_get(site: String, email: String, path: String) -> Result<serde_json::Value, String> {
    if !path.starts_with("/rest/") || path.contains("..") {
        return Err("Not a Jira REST path".into());
    }
    let site = normalize_site(&site)?;
    let token = token(&site, &email)?;
    get(&site, &email, &token, &path).await
}

/// The changes Forgor makes in Jira, and nothing else: a ticket's fields, its
/// status, assignee, sprint and order, new tickets, new and edited comments. Plugins share the webview, so
/// a general "send anything" would let any of them delete tickets with the
/// user's token.
fn valid_change(method: &str, path: &str) -> bool {
    let key = |s: &str| !s.is_empty() && s.len() <= 40 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    let id = |s: &str| !s.is_empty() && s.len() <= 20 && s.chars().all(|c| c.is_ascii_digit());
    let parts: Vec<&str> = path.split('/').collect();
    match (method, parts.as_slice()) {
        ("PUT", ["", "rest", "api", "3", "issue", k]) => key(k),
        ("POST", ["", "rest", "api", "3", "issue", k, "transitions" | "comment"]) => key(k),
        ("PUT", ["", "rest", "api", "3", "issue", k, "assignee"]) => key(k),
        // Editing or deleting a comment (the page only offers it on the user's own).
        ("PUT" | "DELETE", ["", "rest", "api", "3", "issue", k, "comment", c]) => key(k) && id(c),
        ("POST", ["", "rest", "agile", "1.0", "sprint", s, "issue"]) => id(s),
        ("POST", ["", "rest", "agile", "1.0", "backlog", "issue"]) => true,
        // The board page: the order of tickets (rank) and new tickets.
        ("PUT", ["", "rest", "agile", "1.0", "issue", "rank"]) => true,
        ("POST", ["", "rest", "api", "3", "issue"]) => true,
        _ => false,
    }
}

/// A change in Jira (see `valid_change` for which). Answers Jira's JSON, or null.
#[tauri::command]
pub async fn jira_send(site: String, email: String, method: String, path: String, body: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
    if !valid_change(&method, &path) {
        return Err(format!("Forgor doesn't make this change in Jira: {method} {path}"));
    }
    let site = normalize_site(&site)?;
    let token = token(&site, &email)?;
    let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    request(&site, &email, &token, method, &path, body).await
}

fn token(site: &str, email: &str) -> Result<String, String> {
    crate::secrets::read(secret(site, email))?.ok_or_else(|| "Not connected to Jira. Connect your account in Settings → Jira.".into())
}

/// Larger attachments aren't shown inline (they open in Jira).
const MAX_ATTACHMENT: u64 = 25 * 1024 * 1024;

/// An attachment's bytes (images in descriptions and comments need the login,
/// so the webview can't load them from Jira itself). Jira redirects to a
/// pre-signed media URL; reqwest follows it (and drops the login on the way).
#[tauri::command]
pub async fn jira_attachment(site: String, email: String, id: String) -> Result<tauri::ipc::Response, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
        return Err("Not an attachment id".into());
    }
    let site = normalize_site(&site)?;
    let token = token(&site, &email)?;
    let response = client()?
        .get(format!("{site}/rest/api/3/attachment/content/{id}"))
        .basic_auth(&email, Some(&token))
        .send()
        .await
        .map_err(|e| format!("Couldn't load the attachment: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("Couldn't load the attachment ({})", response.status()));
    }
    if response.content_length().is_some_and(|n| n > MAX_ATTACHMENT) {
        return Err("The attachment is too large to show here".into());
    }
    let bytes = response.bytes().await.map_err(|e| format!("Couldn't load the attachment: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes.to_vec()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn site_addresses() {
        assert_eq!(normalize_site("acme").unwrap(), "https://acme.atlassian.net");
        assert_eq!(normalize_site(" Acme.atlassian.net ").unwrap(), "https://acme.atlassian.net");
        assert_eq!(normalize_site("https://acme.atlassian.net/jira/software/projects/X/boards/1").unwrap(), "https://acme.atlassian.net");
        assert!(normalize_site("").is_err());
        assert!(normalize_site("bad host!").is_err());
    }

    #[test]
    fn only_known_changes() {
        assert!(valid_change("PUT", "/rest/api/3/issue/WEB-12"));
        assert!(valid_change("POST", "/rest/api/3/issue/WEB-12/transitions"));
        assert!(valid_change("POST", "/rest/api/3/issue/WEB-12/comment"));
        assert!(valid_change("PUT", "/rest/api/3/issue/WEB-12/comment/10042"));
        assert!(valid_change("DELETE", "/rest/api/3/issue/WEB-12/comment/10042"));
        assert!(!valid_change("DELETE", "/rest/api/3/issue/WEB-12"));
        assert!(!valid_change("PUT", "/rest/api/3/issue/WEB-12/comment/abc"));
        assert!(valid_change("PUT", "/rest/api/3/issue/WEB-12/assignee"));
        assert!(valid_change("POST", "/rest/agile/1.0/sprint/12/issue"));
        assert!(valid_change("POST", "/rest/agile/1.0/backlog/issue"));
        assert!(valid_change("PUT", "/rest/agile/1.0/issue/rank"));
        assert!(valid_change("POST", "/rest/api/3/issue"));
        assert!(!valid_change("PUT", "/rest/api/3/issue"));
        assert!(!valid_change("POST", "/rest/agile/1.0/issue/rank"));
        assert!(!valid_change("PUT", "/rest/agile/1.0/issue/WEB-12"));
        assert!(!valid_change("DELETE", "/rest/api/3/issue/WEB-12"));
        assert!(!valid_change("PUT", "/rest/api/3/issue/WEB-12?notifyUsers=false"));
        assert!(!valid_change("PUT", "/rest/api/3/user"));
        assert!(!valid_change("POST", "/rest/agile/1.0/sprint/x/issue"));
        assert!(!valid_change("PUT", "/rest/api/3/issue/../user"));
    }

    #[test]
    fn error_messages_from_jira() {
        assert_eq!(jira_message(r#"{"errorMessages":["Field 'x' does not exist."],"errors":{}}"#).as_deref(), Some("Field 'x' does not exist."));
        // No message of its own (an HTML error page): the page shows a sentence for the status.
        assert_eq!(jira_message("<html>oops</html>"), None);
        assert_eq!(raw_error(503, "<!DOCTYPE html><html>…</html>"), "Jira answered 503: <!DOCTYPE html><html>…</html>");
    }
}
