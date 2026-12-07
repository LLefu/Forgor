//! Google Calendar plugin's reading side: the meetings of a day, from the
//! Google Calendar API (read-only, `calendar.events.readonly`), for the meeting
//! bar. The Calendar itself is Google's own page in a tab (calendar_view.rs).
//!
//! The accounts are the Google accounts Gmail Forgor uses too (gmail.rs: one
//! sign-in per account, tokens in Rust). Plugins share the webview, so the one
//! command is narrow: a day's events of the primary calendar, as title, times,
//! a Meet link and the event's Calendar link. No descriptions, guests or notes.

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
    /// The event in Google Calendar.
    link: Option<String>,
    /// You said no.
    declined: bool,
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
        let declined = e
            .get("attendees")
            .and_then(|a| a.as_array())
            .into_iter()
            .flatten()
            .any(|a| a.get("self").and_then(|s| s.as_bool()) == Some(true) && a.get("responseStatus").and_then(|r| r.as_str()) == Some("declined"));
        let title = clean(e.get("summary"), 200);
        out.push(CalEvent {
            id: id.into(),
            title: if title.trim().is_empty() { "(no title)".into() } else { title },
            start,
            end: end.max(start),
            meet,
            link: e.get("htmlLink").and_then(|v| v.as_str()).and_then(calendar_link),
            declined,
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
        enc("items(id,status,summary,start,end,hangoutLink,conferenceData/entryPoints,htmlLink,attendees(self,responseStatus))")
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
}
