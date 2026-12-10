//! Google Calendar plugin's reading side: the meetings of a day, from the
//! Google Calendar API (read-only, `calendar.events.readonly`), for the meeting
//! bar. The Calendar itself is Google's own page in a tab (calendar_view.rs).
//!
//! The accounts are the Google accounts Gmail Forgor uses too (gmail.rs: one
//! sign-in per account, tokens in Rust). Plugins share the webview, so the one
//! command is narrow: a day's events of the primary calendar, as title, times,
//! a Meet link, a Teams or Zoom link and the event's Calendar link. No
//! descriptions, guests or notes: the description is only searched for a call
//! link here, its text never leaves Rust.

use serde::Serialize;

use crate::gmail::{get_url, valid_email, Got};

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CalEvent {
    id: String,
    title: String,
    /// Start and end (ms).
    start: u64,
    end: u64,
    /// The Google Meet link, when it has one (`https://meet.google.com/…`).
    meet: Option<String>,
    /// A Microsoft Teams or Zoom link (when there's no Meet link): opens in the browser or their app.
    call: Option<String>,
    /// The event in Google Calendar.
    link: Option<String>,
    /// You said no.
    declined: bool,
    /// You said yes (or maybe) in this calendar: another account's "no" to the same meeting
    /// doesn't make it declined.
    accepted: bool,
}

/// Errors starting with this: the account's sign-in doesn't allow reading the calendar yet.
const NEEDS_CALENDAR: &str = "needs-calendar:";

fn clean(v: Option<&serde_json::Value>, max: usize) -> String {
    v.and_then(|v| v.as_str()).unwrap_or_default().chars().filter(|c| !c.is_control()).take(max).collect()
}

/// A Meet address: `https://meet.google.com/<code>` (letters, digits, dashes), nothing else.
pub(crate) fn meet_link(s: &str) -> Option<String> {
    let url = url::Url::parse(s).ok()?;
    let code = url.path().trim_start_matches('/');
    let ok = url.scheme() == "https"
        && url.host_str() == Some("meet.google.com")
        && !code.is_empty()
        && code.len() <= 40
        && code.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    ok.then(|| format!("https://meet.google.com/{code}"))
}

/// A Teams or Zoom meeting link. Teams: `teams.microsoft.com/l/meetup-join/…`, the newer
/// `teams.microsoft.com/meet/<id>?p=…`, `teams.cloud.microsoft/meet/…` and `teams.live.com/meet/…`
/// (also `/l/meetup-join/`). Zoom: `zoom.us` / `zoom.com` / `zoomgov.com` or one subdomain of them,
/// `/j/<digits>`, `/w/<digits>`, `/s/<digits>`, `/my/<name>` or `/wc/join/<digits>`. A link wrapped in
/// Outlook's Safe Links (`*.safelinks.protection.outlook.com/?url=…`) or Google's redirect
/// (`www.google.com/url?q=…`) is unwrapped first. https only, no user or port, at most 1000 characters.
pub(crate) fn call_link(s: &str) -> Option<String> {
    call_link_at(s, 0)
}

fn call_link_at(s: &str, depth: u8) -> Option<String> {
    if s.len() > 4000 {
        return None;
    }
    let url = url::Url::parse(s).ok()?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return None;
    }
    let host = url.host_str()?.to_ascii_lowercase();
    // A wrapper around the real link: unwrapped (a wrapped wrapper too, twice at most).
    let wrapped = if host.ends_with(".safelinks.protection.outlook.com") {
        Some("url")
    } else if (host == "www.google.com" || host == "google.com") && url.path() == "/url" {
        Some("q")
    } else {
        None
    };
    if let Some(key) = wrapped {
        if depth >= 2 {
            return None;
        }
        let inner = url.query_pairs().find(|(k, _)| k == key)?.1.into_owned();
        return call_link_at(inner.trim(), depth + 1);
    }
    if s.len() > 1000 {
        return None;
    }
    let mut parts = url.path().trim_start_matches('/').split('/');
    let (first, second, third) = (parts.next().unwrap_or(""), parts.next(), parts.next());
    let teams_host = matches!(
        host.as_str(),
        "teams.microsoft.com" | "teams.cloud.microsoft" | "teams.live.com" | "gov.teams.microsoft.us" | "dod.teams.microsoft.us"
    );
    let teams = teams_host
        && match (first, second) {
            ("l", Some("meetup-join")) => third.is_some_and(|t| !t.is_empty()),
            ("meet", Some(id)) => third.is_none() && !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric()),
            _ => false,
        };
    let zoom_host = ["zoom.us", "zoom.com", "zoomgov.com"].iter().any(|d| {
        host == *d || host.strip_suffix(d).and_then(|sub| sub.strip_suffix('.')).is_some_and(|sub| !sub.is_empty() && !sub.contains('.'))
    });
    let digits = |id: Option<&str>| id.is_some_and(|id| !id.is_empty() && id.len() <= 20 && id.chars().all(|c| c.is_ascii_digit()));
    let zoom = zoom_host
        && match first {
            "j" | "w" | "s" => digits(second),
            "my" => second.is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')),
            "wc" => (second == Some("join") && digits(third)) || (digits(second) && matches!(third, Some("join" | "start"))),
            _ => false,
        };
    (teams || zoom).then(|| url.to_string())
}

/// The first Teams or Zoom link in some text (an event's location or description, plain or HTML:
/// links in `href="…"`, `&amp;` for `&`, `&lt;https://…&gt;` as Outlook writes them).
fn call_link_in(text: &str) -> Option<String> {
    let text = text
        .replace("&amp;", "&")
        .replace("&#38;", "&")
        .replace("&lt;", " ")
        .replace("&gt;", " ")
        .replace("&quot;", " ")
        .replace("&#34;", " ")
        .replace("&#39;", " ")
        .replace("&nbsp;", " ");
    text.split(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '(' | ')' | '[' | ']'))
        .filter_map(|w| w.find("https://").map(|i| &w[i..]))
        // "Join:https://…" or "href=https://…": from where the address starts.
        .map(|w| w.trim_end_matches(['.', ',', ';', ':', '!']))
        .find_map(call_link)
}

/// The event's own page in Google Calendar (Google gives `www.google.com/calendar/event?eid=…`).
fn calendar_link(s: &str) -> Option<String> {
    let url = url::Url::parse(s).ok()?;
    let host = url.host_str()?;
    (url.scheme() == "https" && (host == "www.google.com" || host == "calendar.google.com") && url.path().starts_with("/calendar") && s.len() <= 500).then(|| s.to_string())
}

fn time(v: Option<&serde_json::Value>) -> Option<u64> {
    let s = v?.get("dateTime")?.as_str()?;
    chrono::DateTime::parse_from_rfc3339(s).ok().map(|d| d.timestamp_millis().max(0) as u64)
}

/// Meetings with a time (all-day events have only a `date`), cancelled ones left out.
fn events_of(v: &serde_json::Value) -> Vec<CalEvent> {
    let mut out = vec![];
    for e in v.get("items").and_then(|v| v.as_array()).into_iter().flatten() {
        if e.get("status").and_then(|s| s.as_str()) == Some("cancelled") {
            continue;
        }
        let (Some(start), Some(end)) = (time(e.get("start")), time(e.get("end"))) else { continue };
        let Some(id) = e.get("id").and_then(|v| v.as_str()).filter(|id| id.len() <= 200 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')) else { continue };
        let meet = e
            .get("hangoutLink")
            .and_then(|v| v.as_str())
            .and_then(meet_link)
            .or_else(|| {
                e.pointer("/conferenceData/entryPoints")?
                    .as_array()?
                    .iter()
                    .filter(|p| p.get("entryPointType").and_then(|t| t.as_str()) == Some("video"))
                    .find_map(|p| p.get("uri").and_then(|u| u.as_str()).and_then(meet_link))
            });
        // Teams or Zoom: a conference add-on's entry (the video one first: Microsoft's and Zoom's
        // add-ons put the meeting link there), else a link in the location or the description.
        let call = if meet.is_some() {
            None
        } else {
            let entries: Vec<&serde_json::Value> = e.pointer("/conferenceData/entryPoints").and_then(|p| p.as_array()).into_iter().flatten().collect();
            let video = |p: &&&serde_json::Value| p.get("entryPointType").and_then(|t| t.as_str()) == Some("video");
            entries
                .iter()
                .filter(video)
                .chain(entries.iter().filter(|p| !video(p)))
                .find_map(|p| p.get("uri").and_then(|u| u.as_str()).and_then(call_link))
                .or_else(|| e.get("location").and_then(|v| v.as_str()).and_then(call_link_in))
                .or_else(|| e.get("description").and_then(|v| v.as_str()).and_then(call_link_in))
        };
        // This calendar's own entry among the guests ("self"): its answer.
        let me = e
            .get("attendees")
            .and_then(|a| a.as_array())
            .into_iter()
            .flatten()
            .find(|a| a.get("self").and_then(|s| s.as_bool()) == Some(true));
        let declined = me.is_some_and(|a| a.get("responseStatus").and_then(|r| r.as_str()) == Some("declined"));
        let title = clean(e.get("summary"), 200);
        out.push(CalEvent {
            id: id.into(),
            title: if title.trim().is_empty() { "(no title)".into() } else { title },
            start,
            end: end.max(start),
            meet,
            call,
            link: e.get("htmlLink").and_then(|v| v.as_str()).and_then(calendar_link),
            declined,
            accepted: me.is_some_and(|a| matches!(a.get("responseStatus").and_then(|r| r.as_str()), Some("accepted" | "tentative"))),
        });
        if out.len() >= 100 {
            break;
        }
    }
    out.sort_by_key(|e| e.start);
    out
}

fn rfc3339(ms: u64) -> Option<String> {
    chrono::DateTime::from_timestamp_millis(ms as i64).map(|d| d.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
}

/// The meetings between `from` and `to` (ms; the page asks for today) in the account's primary calendar.
#[tauri::command]
pub async fn gcal_events(webview: tauri::Webview, email: String, from: u64, to: u64) -> Result<Vec<CalEvent>, String> {
    if webview.label() != "main" {
        return Err("Not allowed from this page.".into());
    }
    if !valid_email(&email) || to <= from || to - from > 3 * 24 * 3_600_000 {
        return Err("Not an account or a day.".into());
    }
    if crate::gmail::has_granted(&email, "calendar") == Some(false) {
        return Err(format!("{NEEDS_CALENDAR} Forgor may not read {email}'s calendar yet: click Allow in Google in the Google Calendar plugin's settings."));
    }
    let (Some(min), Some(max)) = (rfc3339(from), rfc3339(to)) else { return Err("Not a day.".into()) };
    let enc = |s: &str| url::form_urlencoded::byte_serialize(s.as_bytes()).collect::<String>();
    let url = format!(
        "https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=100&timeMin={}&timeMax={}&fields={}",
        enc(&min),
        enc(&max),
        // `location` and `description` only to find a Teams/Zoom link in (never sent on). Up to 2.1.1
        // they weren't asked for, so an Outlook invitation's Teams link was never found.
        enc("items(id,status,summary,start,end,hangoutLink,conferenceData(entryPoints(entryPointType,uri),conferenceSolution/name),location,description,htmlLink,attendees(self,responseStatus))")
    );
    match get_url(&email, &url).await {
        Ok(Got::Json(v)) => Ok(events_of(&v)),
        Ok(Got::NotFound) => Ok(vec![]),
        Err(e) if e.contains(" 403") => Err(format!("{NEEDS_CALENDAR} Forgor may not read {email}'s calendar yet: click Allow in Google in the Google Calendar plugin's settings.")),
        Err(e) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn teams_and_zoom_links() {
        let teams = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%7d";
        assert_eq!(call_link(teams).as_deref(), Some(teams));
        assert!(call_link("https://teams.live.com/meet/9384756").is_some());
        assert!(call_link("https://bikkelhart.zoom.us/j/81234567890?pwd=abc").is_some());
        assert!(call_link("https://zoom.us/my/someone.name").is_some());
        for bad in [
            "http://teams.microsoft.com/l/meetup-join/x",
            "https://teams.microsoft.com/l/channel/x",
            "https://teams.microsoft.com.evil.com/l/meetup-join/x",
            "https://evil.zoom.us.example/j/123",
            "https://a.b.zoom.us/j/123",
            "https://zoom.us/j/12a",
            "https://user@zoom.us/j/123",
            "javascript:alert(1)",
        ] {
            assert!(call_link(bad).is_none(), "{bad}");
        }
        // In an Outlook invitation's HTML description, and in a location.
        let html = r#"<p>Join:</p><a href="https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=a&amp;b=c">Click here</a>"#;
        assert_eq!(call_link_in(html).as_deref(), Some("https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=a&b=c"));
        assert!(call_link_in("Zoom: https://bikkelhart.zoom.us/j/81234567890.").is_some());
        assert!(call_link_in("Kantoor, 2e verdieping").is_none());
    }

    #[test]
    fn an_event_with_a_teams_link_in_its_description_has_a_call_but_no_text() {
        let v = serde_json::json!({ "items": [
            { "id": "a1", "summary": "Klant overleg", "start": { "dateTime": "2026-12-08T10:00:00+01:00" }, "end": { "dateTime": "2026-12-08T11:00:00+01:00" },
              "description": "Geheim agendapunt. Join: https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0" },
            { "id": "a2", "summary": "Standup", "start": { "dateTime": "2026-12-08T09:30:00+01:00" }, "end": { "dateTime": "2026-12-08T09:45:00+01:00" },
              "hangoutLink": "https://meet.google.com/abc-defg-hij", "location": "https://bikkelhart.zoom.us/j/123" }
        ]});
        let events = events_of(&v);
        let teams = events.iter().find(|e| e.id == "a1").unwrap();
        assert!(teams.call.as_deref().unwrap().starts_with("https://teams.microsoft.com/l/meetup-join/"));
        assert!(!serde_json::to_string(teams).unwrap().contains("Geheim"));
        // A Meet link wins: no second call link.
        let meet = events.iter().find(|e| e.id == "a2").unwrap();
        assert!(meet.meet.is_some() && meet.call.is_none());
    }

    #[test]
    fn only_meet_links() {
        assert_eq!(meet_link("https://meet.google.com/abc-defg-hij").as_deref(), Some("https://meet.google.com/abc-defg-hij"));
        assert_eq!(meet_link("https://meet.google.com/abc-defg-hij?authuser=1").as_deref(), Some("https://meet.google.com/abc-defg-hij"));
        for bad in ["http://meet.google.com/abc", "https://evil.com/abc", "https://meet.google.com/", "https://meet.google.com/a/b", "https://meet.google.com.evil.com/abc", "javascript:alert(1)"] {
            assert!(meet_link(bad).is_none(), "{bad}");
        }
        assert!(calendar_link("https://www.google.com/calendar/event?eid=abc").is_some());
        assert!(calendar_link("https://evil.com/calendar/event").is_none());
    }

    #[test]
    fn a_day_of_meetings() {
        let v = serde_json::json!({ "items": [
            { "id": "b2", "summary": "Retro", "start": { "dateTime": "2026-12-08T14:00:00+01:00" }, "end": { "dateTime": "2026-12-08T15:00:00+01:00" },
              "conferenceData": { "entryPoints": [{ "entryPointType": "phone", "uri": "tel:+31" }, { "entryPointType": "video", "uri": "https://meet.google.com/xyz-abcd-efg" }] } },
            { "id": "a1", "summary": "Standup", "start": { "dateTime": "2026-12-08T09:30:00+01:00" }, "end": { "dateTime": "2026-12-08T09:45:00+01:00" },
              "hangoutLink": "https://meet.google.com/abc-defg-hij", "htmlLink": "https://www.google.com/calendar/event?eid=a1",
              "attendees": [{ "self": true, "responseStatus": "accepted" }] },
            { "id": "c3", "summary": "Holiday", "start": { "date": "2026-12-08" }, "end": { "date": "2026-12-09" } },
            { "id": "d4", "status": "cancelled", "start": { "dateTime": "2026-12-08T10:00:00+01:00" }, "end": { "dateTime": "2026-12-08T11:00:00+01:00" } },
            { "id": "e5", "start": { "dateTime": "2026-12-08T16:00:00+01:00" }, "end": { "dateTime": "2026-12-08T16:30:00+01:00" },
              "attendees": [{ "self": true, "responseStatus": "declined" }] }
        ] });
        let events = events_of(&v);
        assert_eq!(events.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), vec!["a1", "b2", "e5"]);
        assert_eq!(events[0].meet.as_deref(), Some("https://meet.google.com/abc-defg-hij"));
        assert_eq!(events[0].start, 1_796_718_600_000);
        assert_eq!(events[1].meet.as_deref(), Some("https://meet.google.com/xyz-abcd-efg"));
        assert_eq!(events[2].title, "(no title)");
        assert!(events[2].declined && !events[0].declined);
    }

    #[test]
    fn newer_teams_links_and_zoom_variants() {
        for good in [
            "https://teams.microsoft.com/meet/38425678901234?p=AbCdEfGh123",
            "https://teams.cloud.microsoft/meet/38425678901234?p=xyz",
            "https://teams.live.com/meet/9384756",
            "https://teams.live.com/l/meetup-join/19%3ameeting_x%40thread.v2/0",
            "https://us02web.zoom.us/j/81234567890?pwd=abc",
            "https://zoom.us/w/81234567890",
            "https://zoom.us/wc/join/81234567890",
            "https://company.zoom.com/j/81234567890",
            "https://agency.zoomgov.com/j/1612345678",
        ] {
            assert!(call_link(good).is_some(), "{good}");
        }
        for bad in [
            "https://teams.microsoft.com/meet/",
            "https://teams.microsoft.com/meet/abc/def?p=1",
            "https://teams.microsoft.com/v2/",
            "https://zoom.us/wc/join/abc",
            "https://evilzoom.us/j/123",
            "https://zoom.us.evil.com/j/123",
        ] {
            assert!(call_link(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn wrapped_links_are_unwrapped() {
        let inner = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%22Tid%22%3a%221%22%7d";
        let enc = |s: &str| url::form_urlencoded::byte_serialize(s.as_bytes()).collect::<String>();
        let safe = format!("https://eur02.safelinks.protection.outlook.com/?url={}&data=05%7C01&sdata=abc&reserved=0", enc(inner));
        assert_eq!(call_link(&safe).as_deref(), Some(inner));
        let google = format!("https://www.google.com/url?q={}&sa=D&source=calendar&ust=1&usg=x", enc("https://bikkelhart.zoom.us/j/81234567890?pwd=abc"));
        assert_eq!(call_link(&google).as_deref(), Some("https://bikkelhart.zoom.us/j/81234567890?pwd=abc"));
        // A wrapper around anything else is nothing.
        assert!(call_link(&format!("https://eur02.safelinks.protection.outlook.com/?url={}", enc("https://evil.com/l/meetup-join/x"))).is_none());
        assert!(call_link("https://www.google.com/url?q=javascript:alert(1)").is_none());
        // In an Outlook invitation's HTML, with &amp; between the parameters.
        let html = format!(r#"<a href="{}">Join the meeting now</a>"#, safe.replace('&', "&amp;"));
        assert_eq!(call_link_in(&html).as_deref(), Some(inner));
    }

    #[test]
    fn links_in_text_as_invitations_write_them() {
        let link = "https://teams.microsoft.com/meet/38425678901234?p=AbCdEf";
        for text in [
            format!("Microsoft Teams meeting\nJoin: {link}\nMeeting ID: 384 256 789 012 34"),
            format!("Deelnemen:{link}"),
            format!("Click here &lt;{link}&gt; to join"),
            format!("<p>Join:&nbsp;<a href='{link}'>{link}</a></p>"),
            format!("({link})."),
        ] {
            assert_eq!(call_link_in(&text).as_deref(), Some(link), "{text}");
        }
    }

    #[test]
    fn a_teams_add_on_and_an_outlook_invitation() {
        let v = serde_json::json!({ "items": [
            // Microsoft's Calendar add-on: a conference without a Meet link.
            { "id": "t1", "summary": "Bikkelhart & Lucanet | IT issues", "start": { "dateTime": "2026-12-08T10:00:00+01:00" }, "end": { "dateTime": "2026-12-08T11:00:00+01:00" },
              "conferenceData": { "conferenceSolution": { "name": "Microsoft Teams" },
                "entryPoints": [{ "entryPointType": "more", "uri": "https://example.com/more" }, { "entryPointType": "video", "uri": "https://teams.microsoft.com/meet/38425678901234?p=x" }] } },
            // An invitation from Outlook: the link in the HTML description, behind Safe Links.
            { "id": "t2", "summary": "Lucanet", "start": { "dateTime": "2026-12-08T12:00:00+01:00" }, "end": { "dateTime": "2026-12-08T13:00:00+01:00" },
              "location": "Microsoft Teams-vergadering",
              "description": "<div>Deelnemen: <a href=\"https://eur02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fteams.microsoft.com%2Fl%2Fmeetup-join%2F19%253ameeting_y%2540thread.v2%2F0&amp;data=05\">Nu deelnemen</a></div>",
              "attendees": [{ "self": true, "responseStatus": "tentative" }] },
            { "id": "t3", "summary": "Unanswered", "start": { "dateTime": "2026-12-08T14:00:00+01:00" }, "end": { "dateTime": "2026-12-08T15:00:00+01:00" },
              "attendees": [{ "self": true, "responseStatus": "needsAction" }] }
        ]});
        let events = events_of(&v);
        assert_eq!(events[0].call.as_deref(), Some("https://teams.microsoft.com/meet/38425678901234?p=x"));
        assert_eq!(events[1].call.as_deref(), Some("https://teams.microsoft.com/l/meetup-join/19%3ameeting_y%40thread.v2/0"));
        assert!(!events[0].accepted && events[1].accepted && !events[1].declined && !events[2].accepted && !events[2].declined);
    }
}
