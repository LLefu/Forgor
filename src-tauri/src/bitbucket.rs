//! Bitbucket Cloud: requests with the user's Atlassian email + an API
//! token with Bitbucket scopes (Basic auth). Like Jira's, the token lives in the
//! OS keychain, is read once per run, and requests go through Rust (the webview
//! can't call Bitbucket: CORS, and the token must stay out of it).

use serde::Serialize;
use std::time::Duration;

const API: &str = "https://api.bitbucket.org";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    /// "{…}": what pull requests name authors and reviewers by.
    pub uuid: String,
    pub display_name: String,
    pub email: String,
}

/// The token's name in the keychain (secrets.rs, which caches it per run).
fn secret(email: &str) -> String {
    format!("bitbucket:{email}")
}

/// Only GETs on the API's own paths, never ".." (to climb out of the API).
fn valid_path(path: &str) -> bool {
    path.starts_with("/2.0/") && !path.contains("..") && !path.contains("://") && !path.contains('#')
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

async fn get(email: &str, token: &str, path: &str) -> Result<serde_json::Value, String> {
    request(email, token, reqwest::Method::GET, path, None).await
}

/// `accept`: JSON for the API; text answers (a diff, a pipeline step's log) need `*/*`, or a log answers 406.
async fn send(email: &str, token: &str, method: reqwest::Method, path: &str, body: Option<serde_json::Value>, accept: &str) -> Result<(u16, String), String> {
    let mut req = client()?.request(method, format!("{API}{path}")).basic_auth(email, Some(token)).header("Accept", accept);
    if let Some(body) = body {
        req = req.json(&body);
    }
    let response = req
        .send()
        .await
        .map_err(|e| if e.is_timeout() { "Bitbucket didn't answer in time".to_string() } else { format!("Couldn't reach Bitbucket: {e}") })?;
    let status = response.status().as_u16();
    // A merge that takes long is finished in the background: 202 + where to ask how it went.
    if status == 202 {
        let location = response.headers().get("location").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
        return Ok((status, serde_json::json!({ "forgorTask": location }).to_string()));
    }
    if response.content_length().is_some_and(|n| n > MAX_TEXT) {
        return Err("Bitbucket's answer is too large to show here".into());
    }
    let body = response.text().await.map_err(|e| e.to_string())?;
    match status {
        200..=299 => Ok((status, body)),
        400 => Err(match message(&body) {
            Some(m) => format!("Bitbucket refused this: {m}"),
            None => raw_error(status, &body),
        }),
        401 => Err("Bitbucket didn't accept the email and API token (wrong, expired, revoked, or a token without Bitbucket scopes). Connect again in the Bitbucket plugin's settings.".into()),
        403 => Err(format!("Bitbucket refused this: {}", message(&body).unwrap_or_else(|| "the token may be missing a scope (reading needs the account, workspaces, repositories and pull requests; changes need write access to pull requests; pipelines need read access to pipelines, and write access to rerun or stop them; deleting a branch needs write access to repositories).".into()))),
        // The path (without its query) says which request it was.
        404 => Err(format!("Not found in Bitbucket (deleted, or no access): {}", path.split('?').next().unwrap_or(path))),
        409 => Err(format!("Bitbucket couldn't do this right now: {}", message(&body).unwrap_or_else(|| "the pull request changed meanwhile".into()))),
        429 => Err("Bitbucket is limiting requests right now; try again in a minute.".into()),
        _ => Err(match message(&body) {
            Some(m) => format!("Bitbucket answered {status}: {m}"),
            None => raw_error(status, &body),
        }),
    }
}

async fn request(email: &str, token: &str, method: reqwest::Method, path: &str, body: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
    let (_, body) = send(email, token, method, path, body, "application/json").await?;
    if body.trim().is_empty() {
        return Ok(serde_json::Value::Null);
    }
    serde_json::from_str(&body).map_err(|e| format!("Unexpected answer from Bitbucket: {e}"))
}

/// "Bitbucket answered <status>: <body>": the page (lib/serviceError.ts) shows a sentence for
/// the status and sends the body (an HTML error page, say) to the console only.
fn raw_error(status: u16, body: &str) -> String {
    format!("Bitbucket answered {status}: {}", body.chars().take(4000).collect::<String>())
}

/// Diffs are text; larger ones aren't shown.
const MAX_TEXT: u64 = 20 * 1024 * 1024;

/// Bitbucket's error text (`{"error": {"message": …, "detail": …}}`).
fn message(body: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(body).ok()?;
    let e = &v["error"];
    let text = [e["message"].as_str(), e["detail"].as_str()].into_iter().flatten().collect::<Vec<_>>().join(" ");
    (!text.is_empty()).then_some(text)
}

fn token(email: &str) -> Result<String, String> {
    crate::secrets::read(secret(email))?.ok_or_else(|| "Not connected to Bitbucket. Connect your account in the Bitbucket plugin's settings.".into())
}

/// Checks the token with Bitbucket and stores it in the keychain.
#[tauri::command]
pub async fn bitbucket_connect(email: String, token: String) -> Result<Account, String> {
    let (email, token) = (email.trim().to_string(), token.trim().to_string());
    if email.is_empty() || token.is_empty() {
        return Err("Enter your email and an API token".into());
    }
    let me = get(&email, &token, "/2.0/user").await?;
    crate::secrets::write(secret(&email), token)?;
    Ok(Account {
        uuid: me["uuid"].as_str().unwrap_or_default().to_string(),
        display_name: me["display_name"].as_str().unwrap_or(&email).to_string(),
        email,
    })
}

/// Forgets the token.
#[tauri::command]
pub fn bitbucket_disconnect(email: String) -> Result<(), String> {
    crate::secrets::remove(secret(&email))
}

/// GET an API path ("/2.0/…") on api.bitbucket.org.
#[tauri::command]
pub async fn bitbucket_get(email: String, path: String) -> Result<serde_json::Value, String> {
    if !valid_path(&path) {
        return Err("Not a Bitbucket API path".into());
    }
    let token = token(&email)?;
    get(&email, &token, &path).await
}

/// GET an API path that answers text (a pull request's diff).
#[tauri::command]
pub async fn bitbucket_text(email: String, path: String) -> Result<String, String> {
    if !valid_path(&path) {
        return Err("Not a Bitbucket API path".into());
    }
    let token = token(&email)?;
    Ok(send(&email, &token, reqwest::Method::GET, &path, None, "*/*").await?.1)
}

/// A workspace, repository slug or `{uuid}` in a path.
fn name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 100 && !s.contains("..") && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.%{}".contains(c))
}

/// A branch name as one path segment (`encodeURIComponent`, so its slashes are %2F). Never "." or
/// "..", also not as %2e: a URL parser resolves those, which would aim a DELETE at something else.
fn branch(s: &str) -> bool {
    let plain = s.to_ascii_lowercase().replace("%2e", ".");
    !s.is_empty() && s.len() <= 800 && plain != "." && !plain.contains("..") && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.%~!*'()".contains(c))
}

/// The changes Forgor makes on a pull request, and nothing else: reviewing
/// (approve, request changes), comments (add, edit, resolve), reviewers (the
/// PR itself), merge and decline; stopping a pipeline (rerunning one is
/// `bitbucket_pipeline_rerun`, which builds its own request); and deleting a
/// branch (Bitbucket itself refuses the main one). Plugins share the
/// webview, so a general "send anything" would let any of them change
/// repositories with the token.
fn valid_change(method: &str, path: &str) -> bool {
    let id = |s: &str| !s.is_empty() && s.len() <= 20 && s.chars().all(|c| c.is_ascii_digit());
    let parts: Vec<&str> = path.split('/').collect();
    if let ["", "2.0", "repositories", ws, slug, "pipelines", pipeline, "stopPipeline"] = parts.as_slice() {
        return method == "POST" && name(ws) && name(slug) && name(pipeline);
    }
    if let ["", "2.0", "repositories", ws, slug, "refs", "branches", b] = parts.as_slice() {
        // `branch` for the first two too: it refuses "%2e%2e".
        return method == "DELETE" && name(ws) && branch(ws) && name(slug) && branch(slug) && branch(b);
    }
    let ["", "2.0", "repositories", ws, slug, "pullrequests", pr, rest @ ..] = parts.as_slice() else {
        return false;
    };
    if !name(ws) || !name(slug) || !id(pr) {
        return false;
    }
    match (method, rest) {
        ("PUT", []) => true,
        ("POST" | "DELETE", ["approve" | "request-changes"]) => true,
        ("POST", ["comments"] | ["merge"] | ["decline"]) => true,
        ("PUT", ["comments", c]) => id(c),
        ("POST" | "DELETE", ["comments", c, "resolve"]) => id(c),
        _ => false,
    }
}

/// A change on a pull request (see `valid_change` for which). Answers Bitbucket's JSON, or null.
#[tauri::command]
pub async fn bitbucket_send(email: String, method: String, path: String, body: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
    if !valid_change(&method, &path) {
        return Err(format!("Forgor doesn't make this change in Bitbucket: {method} {path}"));
    }
    let token = token(&email)?;
    let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    request(&email, &token, method, &path, body).await
}

/// Runs a pipeline again: the same target (branch or pull request, commit,
/// pipeline from bitbucket-pipelines.yml) as the run it's given, read from
/// Bitbucket here, so the page can't start a pipeline of its own choosing
/// (a custom one could deploy).
#[tauri::command]
pub async fn bitbucket_pipeline_rerun(email: String, workspace: String, slug: String, pipeline: String) -> Result<serde_json::Value, String> {
    if !name(&workspace) || !name(&slug) || !name(&pipeline) {
        return Err("Not a Bitbucket pipeline".into());
    }
    let token = token(&email)?;
    let base = format!("/2.0/repositories/{workspace}/{slug}/pipelines");
    let run = get(&email, &token, &format!("{base}/{pipeline}")).await?;
    let target = rerun_target(&run["target"]).ok_or("This pipeline can't be run again from Forgor (it has no branch or pull request)")?;
    request(&email, &token, reqwest::Method::POST, &base, Some(serde_json::json!({ "target": target }))).await
}

/// The parts of a run's target that start it again (what Bitbucket's own "Rerun" sends).
fn rerun_target(t: &serde_json::Value) -> Option<serde_json::Value> {
    let kind = t["type"].as_str()?;
    let mut out = serde_json::Map::new();
    out.insert("type".into(), kind.into());
    let keep = match kind {
        "pipeline_ref_target" => &["ref_type", "ref_name", "commit", "selector"][..],
        "pipeline_pullrequest_target" => &["source", "destination", "destination_commit", "commit", "pullrequest", "selector"][..],
        _ => return None,
    };
    for k in keep {
        let v = &t[*k];
        if v.is_null() {
            continue;
        }
        let v = match *k {
            "commit" | "destination_commit" => serde_json::json!({ "type": "commit", "hash": v["hash"].as_str()? }),
            "selector" => serde_json::json!({ "type": v["type"].as_str()?, "pattern": v["pattern"] }),
            "pullrequest" => serde_json::json!({ "id": v["id"] }),
            _ => v.clone(),
        };
        out.insert((*k).into(), v);
    }
    let named = out.contains_key("ref_name") || out.contains_key("source");
    named.then_some(serde_json::Value::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_api_paths() {
        assert!(valid_path("/2.0/user"));
        assert!(valid_path("/2.0/repositories/acme/web/pullrequests?state=OPEN&q=author.uuid%3D%22x%22"));
        assert!(!valid_path("/1.0/user"));
        assert!(!valid_path("https://evil.example/2.0/user"));
        assert!(!valid_path("/2.0/../internal"));
        assert!(!valid_path("/2.0/x?next=https://evil.example"));
        assert!(!valid_path("/2.0/repositories/acme/web/diffstat/1a2b3c4d5e6f..abcdef123456"));
        assert!(valid_path("/2.0/repositories/acme/web/pullrequests/7/conflicts"));
        assert!(!valid_path("/2.0/repositories/acme/web/diffstat/1a2b3c4d5e6f../x"));
        assert!(!valid_path("/2.0/repositories/../web"));
        assert!(!valid_path("/2.0/user?x=.."));
    }

    #[test]
    fn only_known_changes() {
        let pr = "/2.0/repositories/acme/web-site/pullrequests/42";
        assert!(valid_change("PUT", pr));
        assert!(valid_change("POST", &format!("{pr}/approve")));
        assert!(valid_change("DELETE", &format!("{pr}/request-changes")));
        assert!(valid_change("POST", &format!("{pr}/comments")));
        assert!(valid_change("PUT", &format!("{pr}/comments/7")));
        assert!(valid_change("DELETE", &format!("{pr}/comments/7/resolve")));
        assert!(valid_change("POST", &format!("{pr}/merge")));
        assert!(valid_change("POST", &format!("{pr}/decline")));
        assert!(!valid_change("DELETE", pr));
        assert!(!valid_change("DELETE", &format!("{pr}/comments/7")));
        assert!(!valid_change("POST", "/2.0/repositories/acme/web/pullrequests"));
        assert!(!valid_change("DELETE", "/2.0/repositories/acme/web"));
        assert!(!valid_change("POST", "/2.0/repositories/acme/../pullrequests/1/merge"));
        assert!(!valid_change("POST", &format!("{pr}/merge?x=1")));
        // Pipelines: only stopping one (a rerun is built in Rust)
        assert!(valid_change("POST", "/2.0/repositories/acme/web/pipelines/%7Babc-1%7D/stopPipeline"));
        assert!(!valid_change("POST", "/2.0/repositories/acme/web/pipelines"));
        assert!(!valid_change("DELETE", "/2.0/repositories/acme/web/pipelines/%7Babc%7D/stopPipeline"));
        assert!(!valid_change("POST", "/2.0/repositories/acme/web/pipelines/../stopPipeline"));
    }

    #[test]
    fn only_deletes_one_branch() {
        let refs = "/2.0/repositories/acme/web/refs/branches";
        assert!(valid_change("DELETE", &format!("{refs}/feature%2FWEB-12-hero")));
        assert!(valid_change("DELETE", &format!("{refs}/release-1.2")));
        assert!(!valid_change("DELETE", refs));
        assert!(!valid_change("DELETE", &format!("{refs}/")));
        assert!(!valid_change("DELETE", &format!("{refs}/feature/x")));
        assert!(!valid_change("DELETE", &format!("{refs}/x?y=1")));
        assert!(!valid_change("DELETE", &format!("{refs}/..")));
        assert!(!valid_change("DELETE", &format!("{refs}/%2e%2E")));
        assert!(!valid_change("DELETE", &format!("{refs}/%2e")));
        assert!(!valid_change("DELETE", "/2.0/repositories/acme/%2e%2e/refs/branches/x"));
        assert!(!valid_change("POST", &format!("{refs}/x")));
        assert!(!valid_change("DELETE", "/2.0/repositories/acme/web/refs/tags/v1"));
    }

    #[test]
    fn rerun_keeps_the_target_only() {
        let branch = serde_json::json!({
            "type": "pipeline_ref_target", "ref_type": "branch", "ref_name": "main",
            "commit": { "type": "commit", "hash": "abc", "links": {} },
            "selector": { "type": "custom", "pattern": "deploy" }, "extra": 1
        });
        assert_eq!(
            rerun_target(&branch).unwrap(),
            serde_json::json!({ "type": "pipeline_ref_target", "ref_type": "branch", "ref_name": "main", "commit": { "type": "commit", "hash": "abc" }, "selector": { "type": "custom", "pattern": "deploy" } })
        );
        let pr = serde_json::json!({ "type": "pipeline_pullrequest_target", "source": "feature/x", "destination": "main", "commit": { "hash": "abc" }, "pullrequest": { "id": 4, "title": "x" }, "selector": { "type": "pull-requests", "pattern": "**" } });
        let t = rerun_target(&pr).unwrap();
        assert_eq!(t["pullrequest"], serde_json::json!({ "id": 4 }));
        assert_eq!(t["source"], "feature/x");
        assert!(rerun_target(&serde_json::json!({ "type": "pipeline_commit_target" })).is_none());
        assert!(rerun_target(&serde_json::json!({ "type": "pipeline_ref_target" })).is_none());
    }

    #[test]
    fn error_messages_from_bitbucket() {
        assert_eq!(message(r#"{"type":"error","error":{"message":"Token is invalid","detail":"Missing scope"}}"#).unwrap(), "Token is invalid Missing scope");
        assert!(message("<html>").is_none());
    }
}
