//! A website's icon for a folder ("Icon from a website…"): the page's own
//! `<link rel="icon">` list, the best one picked, else `/favicon.ico`. Fetched
//! here because the webview can't read other sites' images (CORS). Only public
//! web addresses (no localhost / private network: plugins share the webview and
//! could otherwise reach local services through it), only images, at most 1 MB.

use base64::Engine;
use reqwest::Url;
use std::net::IpAddr;
use std::time::Duration;

const MAX_PAGE: usize = 2 * 1024 * 1024;
const MAX_ICON: usize = 1024 * 1024;

/// The icon of the website at `address`, as a data URL (the page scales it like an uploaded image).
#[tauri::command]
pub async fn favicon_fetch(address: String) -> Result<String, String> {
    let page = parse_address(&address)?;
    check_public(&page).await?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15")
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() > 5 || !public_literal(attempt.url()) { attempt.stop() } else { attempt.follow() }
        }))
        .build()
        .map_err(|e| e.to_string())?;

    // The page (it may have moved: redirects decide the base for relative links).
    let (base, html) = match client.get(page.clone()).send().await {
        Ok(res) if res.status().is_success() => {
            let base = res.url().clone();
            let bytes = read_capped(res, MAX_PAGE).await.unwrap_or_default();
            (base, String::from_utf8_lossy(&bytes).into_owned())
        }
        Ok(_) | Err(_) => (page.clone(), String::new()),
    };
    let mut tries: Vec<Url> = candidates(&html).into_iter().filter_map(|href| base.join(&href).ok()).filter(|u| matches!(u.scheme(), "http" | "https" | "data")).collect();
    if let Ok(ico) = base.join("/favicon.ico") {
        tries.push(ico);
    }
    if base.origin() != page.origin() {
        if let Ok(ico) = page.join("/favicon.ico") {
            tries.push(ico);
        }
    }
    for url in tries {
        if url.scheme() == "data" {
            if let Some(found) = data_image(url.as_str()) {
                return Ok(found);
            }
            continue;
        }
        if check_public(&url).await.is_err() {
            continue;
        }
        let Ok(res) = client.get(url).send().await else { continue };
        if !res.status().is_success() {
            continue;
        }
        let declared = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase();
        let Ok(bytes) = read_capped(res, MAX_ICON).await else { continue };
        if let Some(mime) = image_type(&bytes, &declared) {
            return Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes)));
        }
    }
    Err(format!("{} has no icon Forgor could find.", page.host_str().unwrap_or("That website")))
}

/// "acme.com", "https://www.acme.com/en" → a web address.
fn parse_address(address: &str) -> Result<Url, String> {
    let text = address.trim();
    let with_scheme = if text.contains("://") { text.to_string() } else { format!("https://{text}") };
    let url: Url = with_scheme.parse().map_err(|_| format!("“{text}” isn't a web address."))?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none_or(|h| !h.contains('.') && h.parse::<IpAddr>().is_err()) {
        return Err(format!("“{text}” isn't a web address."));
    }
    Ok(url)
}

/// Refuses addresses on this computer or the local network (by name and by what the name resolves to).
async fn check_public(url: &Url) -> Result<(), String> {
    if !public_literal(url) {
        return Err("Only public websites.".into());
    }
    let host = url.host_str().unwrap_or_default().trim_start_matches('[').trim_end_matches(']').to_string();
    let port = url.port_or_known_default().unwrap_or(443);
    let addrs = tokio::net::lookup_host((host.as_str(), port)).await.map_err(|_| format!("Couldn't find {host}."))?;
    for addr in addrs {
        if !public_ip(addr.ip()) {
            return Err("Only public websites.".into());
        }
    }
    Ok(())
}

/// Without looking the name up: not localhost, not a private address written out.
fn public_literal(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Domain(d)) => {
            let d = d.to_ascii_lowercase();
            d != "localhost" && !d.ends_with(".localhost") && !d.ends_with(".local") && !d.ends_with(".internal")
        }
        Some(url::Host::Ipv4(ip)) => public_ip(IpAddr::V4(ip)),
        Some(url::Host::Ipv6(ip)) => public_ip(IpAddr::V6(ip)),
        None => false,
    }
}

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => !(v4.is_loopback() || v4.is_private() || v4.is_link_local() || v4.is_unspecified() || v4.is_broadcast() || v4.octets()[0] == 100 && (v4.octets()[1] & 0xc0) == 64),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return public_ip(IpAddr::V4(v4));
            }
            let first = v6.segments()[0];
            !(v6.is_loopback() || v6.is_unspecified() || (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80)
        }
    }
}

async fn read_capped(mut res: reqwest::Response, max: usize) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        out.extend_from_slice(&chunk);
        if out.len() > max {
            return Err("Too large.".into());
        }
    }
    Ok(out)
}

/// The icons a page lists, best first: an SVG, then a PNG of 48 px or more (largest first), then the
/// Apple touch icon (180 px, often on a filled square), then the small ones. `mask-icon` (one-color
/// Safari pinned-tab shapes) is left out.
pub fn candidates(html: &str) -> Vec<String> {
    let mut found: Vec<(i64, String)> = Vec::new();
    let lower = html.to_ascii_lowercase();
    let mut from = 0;
    while let Some(start) = lower[from..].find("<link") {
        let start = from + start;
        let Some(end) = lower[start..].find('>') else { break };
        let tag = &html[start + 5..start + end];
        from = start + end;
        let attrs = attributes(tag);
        let get = |name: &str| attrs.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str());
        let Some(rel) = get("rel").map(|r| r.to_ascii_lowercase()) else { continue };
        let Some(href) = get("href").filter(|h| !h.trim().is_empty()) else { continue };
        let rels: Vec<&str> = rel.split_whitespace().collect();
        let apple = rels.iter().any(|r| r.starts_with("apple-touch-icon"));
        if !apple && !rels.contains(&"icon") {
            continue;
        }
        let kind = get("type").unwrap_or("").to_ascii_lowercase();
        let svg = kind.contains("svg") || href.to_ascii_lowercase().split(['?', '#']).next().unwrap_or("").ends_with(".svg");
        let size = get("sizes")
            .map(|s| s.split_whitespace().filter_map(|one| one.to_ascii_lowercase().split('x').next()?.parse::<i64>().ok()).max().unwrap_or(0))
            .unwrap_or(0);
        let score = if svg && !apple {
            10_000
        } else if apple {
            500
        } else if size >= 48 {
            1_000 + size
        } else if size > 0 {
            size
        } else if href.to_ascii_lowercase().contains(".ico") {
            16
        } else {
            32
        };
        found.push((score, href.trim().to_string()));
    }
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found.into_iter().map(|(_, h)| h).collect()
}

/// `name="value"`, `name='value'`, `name=value` and bare names, names lowercased, entities in values decoded (the common ones).
fn attributes(tag: &str) -> Vec<(String, String)> {
    let chars: Vec<char> = tag.chars().collect();
    let mut i = 0;
    let mut out = Vec::new();
    while i < chars.len() {
        while i < chars.len() && (chars[i].is_whitespace() || chars[i] == '/') {
            i += 1;
        }
        let name_start = i;
        while i < chars.len() && !chars[i].is_whitespace() && chars[i] != '=' && chars[i] != '/' {
            i += 1;
        }
        if i == name_start {
            i += 1;
            continue;
        }
        let name: String = chars[name_start..i].iter().collect::<String>().to_ascii_lowercase();
        while i < chars.len() && chars[i].is_whitespace() {
            i += 1;
        }
        let mut value = String::new();
        if i < chars.len() && chars[i] == '=' {
            i += 1;
            while i < chars.len() && chars[i].is_whitespace() {
                i += 1;
            }
            if i < chars.len() && (chars[i] == '"' || chars[i] == '\'') {
                let quote = chars[i];
                i += 1;
                let start = i;
                while i < chars.len() && chars[i] != quote {
                    i += 1;
                }
                value = chars[start..i].iter().collect();
                i += 1;
            } else {
                let start = i;
                while i < chars.len() && !chars[i].is_whitespace() {
                    i += 1;
                }
                value = chars[start..i].iter().collect();
            }
        }
        out.push((name, value.replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'")));
    }
    out
}

/// What kind of image these bytes are (by their first bytes; SVG by its text), or None when they aren't one.
fn image_type(bytes: &[u8], declared: &str) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some("image/jpeg");
    }
    if bytes.starts_with(b"GIF8") {
        return Some("image/gif");
    }
    if bytes.starts_with(&[0, 0, 1, 0]) || bytes.starts_with(&[0, 0, 2, 0]) {
        return Some("image/x-icon");
    }
    if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(1024)]).to_ascii_lowercase();
    if head.contains("<svg") || (declared.contains("svg") && head.trim_start().starts_with("<?xml")) {
        return Some("image/svg+xml");
    }
    None
}

/// An icon written into the page itself (`href="data:image/png;base64,…"`).
fn data_image(url: &str) -> Option<String> {
    let rest = url.strip_prefix("data:")?;
    let (meta, _) = rest.split_once(',')?;
    (meta.starts_with("image/") && url.len() <= MAX_ICON * 2).then(|| url.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_best_icon() {
        let html = r##"<head>
            <link rel="icon" href="/favicon.ico">
            <link rel="apple-touch-icon" sizes="180x180" href="/apple.png">
            <LINK REL="icon" type="image/png" sizes="32x32" href="/32.png">
            <link rel=icon sizes="192x192" href='/192.png'/>
            <link rel="mask-icon" href="/mask.svg" color="#000">
        </head>"##;
        assert_eq!(candidates(html), vec!["/192.png", "/apple.png", "/32.png", "/favicon.ico"]);
        let svg = r#"<link rel="shortcut icon" href="/a.png"><link rel="icon" href="/logo.svg?v=2">"#;
        assert_eq!(candidates(svg)[0], "/logo.svg?v=2");
        assert!(candidates("<p>no icons</p>").is_empty());
    }

    #[test]
    fn only_public_web_addresses() {
        assert_eq!(parse_address("acme.com").unwrap().as_str(), "https://acme.com/");
        assert_eq!(parse_address(" https://www.acme.com/en ").unwrap().as_str(), "https://www.acme.com/en");
        assert!(parse_address("hello").is_err());
        assert!(parse_address("file:///etc/passwd").is_err());
        for bad in ["http://localhost:3000/", "http://127.0.0.1/", "http://192.168.1.10/", "http://10.0.0.1/", "http://[::1]/", "http://printer.local/", "http://169.254.169.254/"] {
            assert!(!public_literal(&bad.parse().unwrap()), "{bad}");
        }
        assert!(public_literal(&"https://www.acme.com/".parse().unwrap()));
    }

    #[test]
    fn recognises_images() {
        assert_eq!(image_type(b"\x89PNG\r\n\x1a\nrest", ""), Some("image/png"));
        assert_eq!(image_type(&[0, 0, 1, 0, 1, 0], ""), Some("image/x-icon"));
        assert_eq!(image_type(b"<svg xmlns='http://www.w3.org/2000/svg'></svg>", "image/svg+xml"), Some("image/svg+xml"));
        assert_eq!(image_type(b"<!doctype html><html>", "text/html"), None);
    }
}

#[cfg(test)]
mod real {
    /// `cargo test --lib favicon::real -- --ignored --nocapture`: fetches real sites' icons.
    #[test]
    #[ignore]
    fn real_sites() {
        for site in ["hubspot.com", "github.com", "www.bikkelhart.com", "lucanet.com", "flynth.nl", "localhost:3000"] {
            match tauri::async_runtime::block_on(super::favicon_fetch(site.into())) {
                Ok(url) => println!("{site}: {} ({} chars)", &url[..url.find(';').unwrap_or(20)], url.len()),
                Err(e) => println!("{site}: error {e}"),
            }
        }
    }
}
