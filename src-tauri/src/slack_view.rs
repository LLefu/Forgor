//! Slack Forgor: Slack's own web client (app.slack.com) shown inside the main
//! window as a child webview, like the T3 Code page (code_view.rs).
//!
//! Safety:
//! - Slack's page is remote: it gets none of Forgor's capabilities, and the
//!   main page can't script it (other page, other origin).
//! - Every command here only answers the main webview.
//! - What the page tells us (notifications, its title) is text written by
//!   anyone in the user's Slack: capped, stripped of control characters, and
//!   only ever shown as text.
//!
//! Notifications: the macOS webview has no web Notification API, so
//! `NOTIFY_SCRIPT` puts one in that always says "granted". Slack then calls it
//! for every message it would notify about (with the user's own Slack
//! settings: DND, muted channels, mentions only…). The page has no Tauri
//! access except one command (`plugin:slack-page|signal`, see `plugin()`),
//! which forwards to the main page as `slack://event`. (Signalling by
//! navigating to a made-up scheme, as T3's page does for shortcuts, replaced
//! Slack's own redirects: its sign-in never loaded.)
//!
//! The webview is made when the plugin starts and kept (hidden, at the
//! window's size) while the plugin is on, so notifications and the unread
//! count come in without the page being open.
//!
//! Huddles: Slack only offers them to a browser it takes for Chrome
//! (`user_agent`), opens them in a pop-out window (`pop_out`, centred, closed
//! when Slack closes it), and `NOTIFY_SCRIPT` makes WebKit's microphone/camera
//! answers look like Chrome's (see there).

use serde::Serialize;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewBuilder, WebviewUrl};
use crate::access::only_main;

const LABEL: &str = "slack";
const HOME: &str = "https://app.slack.com/client";

/// Chrome's (macOS): Slack only offers huddles in the channel header to
/// browsers it takes for Chrome; with Safari's user agent the button wasn't
/// there at all (the webview itself is the same either way). WKWebView's
/// default (no browser name) got "browser not supported". Huddles, the
/// camera, devices and messages were checked working with this in Dec 2026.
/// WebView2's default (Edge, also Chromium) is fine.
#[cfg(target_os = "macos")]
pub(crate) fn user_agent() -> Option<String> {
    Some(chrome_ua(std::time::SystemTime::now()))
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn user_agent() -> Option<String> {
    None
}

/// Slack warns about (and later refuses) browsers it thinks are old, so the
/// major version follows the date: Chrome ships one every 4 weeks. A fixed
/// "Chrome/142" got "This browser won't be supported" a year later.
/// Anchor: 159 was stable on 2 Dec 2026.
#[cfg(any(target_os = "macos", test))]
fn chrome_ua(now: std::time::SystemTime) -> String {
    const ANCHOR_SECS: u64 = 1_796_169_600; // 2026-12-02
    const ANCHOR_MAJOR: u64 = 159;
    const RELEASE_SECS: u64 = 28 * 24 * 3600;
    let secs = now.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let major = ANCHOR_MAJOR + secs.saturating_sub(ANCHOR_SECS) / RELEASE_SECS;
    format!("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{major}.0.0.0 Safari/537.36")
}

/// Runs in every frame before the page's own scripts; only acts in the top
/// frame on slack.com.
const NOTIFY_SCRIPT: &str = r#"
(() => {
  if (window.top !== window || !/(^|\.)slack\.com$/.test(location.hostname)) return;
  // Signals go to Forgor through Tauri's IPC, to the one command the
  // `slack-page` capability allows here (capabilities/slack.json). Looked up
  // per call: Tauri's internals may come after this script.
  const send = (what, data) => {
    try {
      const ipc = window.__TAURI_INTERNALS__;
      if (ipc && ipc.invoke) ipc.invoke("plugin:slack-page|signal", { what, data }).catch(() => {});
    } catch (_) {}
  };
  const text = (v) => (typeof v === "string" ? v : v == null ? "" : String(v)).slice(0, 2000);
  const shown = new Map();
  // Ids stay unique across reloads of the page (Forgor's history keeps them):
  // a counter from 1 again made an old entry click a new notification.
  let next = Date.now() * 1000;
  // The conversation a notification is about, when Slack names it in the tag
  // or data (a guess: Forgor only uses it when that conversation is unread).
  const channelHint = (opts) => {
    try {
      const m = /\b[CDG][A-Z0-9]{8,}\b/.exec([opts && opts.tag, JSON.stringify(opts && opts.data)].join(" "));
      return m ? m[0] : "";
    } catch (_) { return ""; }
  };
  const notify = (title, opts, target) => {
    const id = String(++next);
    shown.set(id, target);
    if (shown.size > 200) shown.delete(shown.keys().next().value);
    send("notify", { id, title: text(title), body: text(opts && opts.body), tag: text(opts && opts.tag), url: location.pathname, channel: channelHint(opts) });
    // Forgor matches it to its conversation from the next counts (and drops it once that's read).
    setTimeout(askSoon, 2000);
  };

  class ForgorNotification extends EventTarget {
    static get permission() { return "granted"; }
    static requestPermission(cb) {
      if (typeof cb === "function") cb("granted");
      return Promise.resolve("granted");
    }
    static get maxActions() { return 0; }
    constructor(title, opts = {}) {
      super();
      this.title = title;
      this.body = opts.body || "";
      this.tag = opts.tag || "";
      this.icon = opts.icon || "";
      this.data = opts.data;
      this.onclick = this.onclose = this.onerror = this.onshow = null;
      notify(title, opts, this);
      setTimeout(() => { const e = new Event("show"); this.dispatchEvent(e); this.onshow && this.onshow(e); }, 0);
    }
    close() {}
  }
  // Tauri's notification plugin puts its own Notification into every webview
  // (it asks Forgor's IPC, which refuses Slack's page): ours must stay. A
  // setter that ignores writes and a frozen class make its script stop at its
  // first write, whichever of the two runs first.
  Object.freeze(ForgorNotification);
  Object.defineProperty(window, "Notification", { get: () => ForgorNotification, set() {}, configurable: false, enumerable: true });

  // Some code asks the Permissions API instead. Microphone and camera too:
  // the webview grants every request (wry), but WebKit answers "prompt"
  // forever, and Slack then showed "Allow microphone access" during calls
  // that worked fine.
  const ALWAYS = ["notifications", "microphone", "camera"];
  if (navigator.permissions && navigator.permissions.query) {
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (d) =>
      d && ALWAYS.includes(d.name)
        ? Promise.resolve({ name: d.name, state: "granted", status: "granted", onchange: null, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } })
        : query(d);
  }

  // WebKit only shows a page its devices (ids, names, speakers) once that
  // page itself has used them, and Slack's call runs in the pop-out: the main
  // page kept seeing nameless devices, which Slack (thinking it's Chrome)
  // reads as "not allowed" ("Allow microphone access", "Unknown Device").
  // Opening a huddle, the main page briefly asks too and stops right away.
  let unlocked = false;
  const unlockDevices = () => {
    if (unlocked || !navigator.mediaDevices) return;
    unlocked = true;
    navigator.mediaDevices.getUserMedia({ audio: true, video: true })
      .catch(() => navigator.mediaDevices.getUserMedia({ audio: true }))
      .then((s) => s.getTracks().forEach((t) => t.stop()), () => { unlocked = false; });
  };
  const nativeOpen = window.open.bind(window);
  window.open = function (...args) {
    if (/huddle/i.test(String(args[2] || ""))) unlockDevices();
    const w = nativeOpen(...args);
    // Slack's pop-outs (huddles) close themselves with close(), which the
    // webview ignores (wry doesn't handle it): it left an empty window. Our
    // close() navigates the pop-out to forgor-close:, which its own navigation
    // handler (pop_out in Rust) answers by closing that window.
    if (w) {
      const close = () => { try { w.location.href = "forgor-close:"; } catch (_) {} };
      try { w.close = close; } catch (_) {}
      // Slack may also call close() from inside the pop-out's own document.
      try { w.addEventListener("DOMContentLoaded", () => { try { w.close = close; } catch (_) {} }); } catch (_) {}
    }
    return w;
  };
  // And notifications through a service worker registration.
  if (window.ServiceWorkerRegistration && ServiceWorkerRegistration.prototype) {
    ServiceWorkerRegistration.prototype.showNotification = function (title, opts) {
      notify(title, opts || {}, null);
      return Promise.resolve();
    };
  }

  // Forgor clicked a notification in its history: do what Slack wanted.
  window.__forgorSlackClick = (id) => {
    const n = shown.get(String(id));
    if (!n) return false;
    const e = new Event("click", { cancelable: true });
    n.dispatchEvent(e);
    if (typeof n.onclick === "function") n.onclick(e);
    return true;
  };

  // Unread state. Exact: Slack's own `client.counts` (every conversation,
  // also ones its sidebar hasn't drawn: the sidebar is a virtual list, and
  // collapsed sections aren't drawn either), asked with the session of the
  // page it runs in; the token never leaves the page. Muted channels left
  // out (`users.prefs.get`). Fallback when Slack changes that internal API:
  // the sidebar's unread (bold) rows and their number badges.
  // Asked when the title changes (it does on every new or read message), at
  // most every 5 s, and every minute.
  const teams = () => {
    try {
      const cfg = JSON.parse(localStorage.getItem("localConfig_v2") || "{}");
      return Object.values(cfg.teams || {}).filter((t) => t && typeof t.token === "string");
    } catch (_) { return []; }
  };
  const api = async (team, method) => {
    const body = new FormData();
    body.append("token", team.token);
    const r = await fetch("/api/" + method, { method: "POST", body, credentials: "include" });
    const j = await r.json();
    if (!j || !j.ok) throw new Error((j && j.error) || "HTTP " + r.status);
    return j;
  };
  const muted = new Map(); // team id → { ids, at }
  const mutedIds = async (team) => {
    const known = muted.get(team.id);
    if (known && Date.now() - known.at < 10 * 60_000) return known.ids;
    const ids = new Set();
    try {
      const prefs = (await api(team, "users.prefs.get")).prefs || {};
      if (typeof prefs.muted_channels === "string") prefs.muted_channels.split(",").filter(Boolean).forEach((id) => ids.add(id));
      const all = typeof prefs.all_notifications_prefs === "string" ? JSON.parse(prefs.all_notifications_prefs) : prefs.all_notifications_prefs;
      Object.entries((all && all.channels) || {}).forEach(([id, p]) => { if (p && p.muted) ids.add(id); });
    } catch (_) {}
    muted.set(team.id, { ids, at: Date.now() });
    return ids;
  };
  // A conversation's details, looked up once (null when that failed: asked again next time).
  const infos = new Map(); // conversation id → info
  const infoOf = async (team, id) => {
    if (infos.has(id)) return infos.get(id);
    try {
      const info = (await api(team, "conversations.info?channel=" + encodeURIComponent(id))).channel || {};
      infos.set(id, info);
      return info;
    } catch (_) { return null; }
  };
  // DMs Slack itself doesn't count (it shows Slackbot's unreads as a faint
  // dot, and closed DMs aren't in the sidebar).
  const ignoreDm = async (team, id) => {
    const info = await infoOf(team, id);
    return !!info && (info.user === "USLACKBOT" || info.is_open === false || info.is_user_deleted === true);
  };
  // What a conversation is called: #general, a person's name, the people of a group DM.
  const people = new Map(); // user id → name
  const personName = async (team, user) => {
    if (people.has(user)) return people.get(user);
    try {
      const u = (await api(team, "users.info?user=" + encodeURIComponent(user))).user || {};
      const p = u.profile || {};
      const name = p.display_name || p.real_name || u.real_name || u.name || "";
      if (name) people.set(user, name);
      return name;
    } catch (_) { return ""; }
  };
  const nameOf = async (team, kind, id) => {
    const info = (await infoOf(team, id)) || {};
    if (kind === "ims") return (info.user && (await personName(team, info.user))) || "Direct message";
    if (kind === "mpims") {
      const m = /^mpdm-(.+)-\d+$/.exec(info.name || "");
      return m ? m[1].split("--").join(", ") : "Group message";
    }
    return info.name ? '#' + info.name : "Channel";
  };
  // Also the conversations waiting for me (unread DMs and group DMs,
  // channels that mention me, mentions in threads): Forgor's items.
  const seconds = (ts) => { const n = parseFloat(ts); return Number.isFinite(n) && n > 0 ? n : 0; };
  const fromApi = async () => {
    const list = teams();
    if (!list.length) throw new Error("no teams");
    let conversations = 0, mentions = 0, dms = 0;
    const waiting = [];
    // Every unread conversation (muted ones too): Forgor drops a notification
    // once its conversation is no longer in here, however it was read.
    const unread = [];
    for (const team of list) {
      const c = await api(team, "client.counts");
      const skip = await mutedIds(team);
      for (const kind of ["channels", "mpims", "ims"]) {
        for (const x of c[kind] || []) {
          if (!x || !x.has_unreads && !x.mention_count) continue;
          if (unread.length < 500) unread.push({ team: team.id, channel: x.id, latest: seconds(x.latest) });
          if (kind === "channels" && skip.has(x.id) && !x.mention_count) continue;
          if (kind === "ims" && !x.mention_count && await ignoreDm(team, x.id)) continue;
          conversations += 1;
          mentions += x.mention_count || 0;
          if (kind !== "channels" && x.has_unreads) dms += 1;
          if ((kind !== "channels" || x.mention_count) && waiting.length < 100)
            waiting.push({ team: team.id, teamName: text(team.name), channel: x.id, kind: kind === "ims" ? "dm" : kind === "mpims" ? "group" : "channel", name: text(await nameOf(team, kind, x.id)), mentions: x.mention_count || 0, latest: seconds(x.latest) });
        }
      }
      const threads = (c.threads && c.threads.mention_count) || 0;
      mentions += threads;
      if ((threads || (c.threads && c.threads.has_unreads)) && unread.length < 500) unread.push({ team: team.id, channel: "threads", latest: 0 });
      if (threads && waiting.length < 100) waiting.push({ team: team.id, teamName: text(team.name), channel: "threads", kind: "threads", name: "Threads", mentions: threads, latest: 0 });
    }
    return { conversations, mentions, dms, waiting, unread };
  };
  const fromSidebar = () => {
    const rows = new Map();
    for (const row of document.querySelectorAll(".p-channel_sidebar__channel--unread")) {
      const id = row.closest("[data-qa-channel-sidebar-channel-id]")?.getAttribute("data-qa-channel-sidebar-channel-id") || row.textContent.trim();
      let n = 0;
      for (const b of row.querySelectorAll("[class*='badge'],[data-qa*='badge'],[class*='mention']")) {
        const v = parseInt(b.textContent.trim(), 10);
        if (v > 0) n = Math.max(n, v);
      }
      rows.set(id, n);
    }
    let mentions = 0;
    rows.forEach((n) => { mentions += n; });
    // No names or ids to trust here: no items from the fallback, and no
    // unread list (null: Forgor leaves its notifications alone).
    return { conversations: rows.size, mentions, dms: 0, waiting: [], unread: null };
  };
  let lastTitle = null, lastUnread = null, lastAsked = 0, pending = 0, asking = false, again = false;
  const ask = async () => {
    pending = 0;
    if (asking) { again = true; return; }
    asking = true;
    lastAsked = Date.now();
    let unread;
    try { unread = await fromApi(); } catch (_) { unread = fromSidebar(); }
    asking = false;
    const key = JSON.stringify(unread);
    if (key !== lastUnread) {
      lastUnread = key;
      send("unread", unread);
    }
    if (again) { again = false; askSoon(); }
  };
  const askSoon = () => {
    if (pending) return;
    pending = setTimeout(ask, Math.max(0, 5000 - (Date.now() - lastAsked)));
  };
  new MutationObserver(() => {
    if (document.title === lastTitle) return;
    lastTitle = document.title;
    send("title", { title: text(document.title) });
    askSoon();
  }).observe(document, { subtree: true, childList: true, characterData: true });
  addEventListener("load", () => setTimeout(ask, 3000));
  setInterval(askSoon, 60_000);

  // Saved messages and to-dos (Slack's own lists, `saved.list`): Forgor makes
  // todos of new ones, only while the user turned that on (Forgor switches
  // this on with __forgorSaved(true)). Each open item goes with its message's
  // text, who wrote it, where, and its link; text is looked up once.
  let savedOn = false, savedTimer = 0, savedBusy = false;
  const messages = new Map(); // channel/ts → { text, user, author, where, url }
  const plainText = async (team, t) => {
    let out = String(t || "");
    for (const m of [...out.matchAll(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g)]) out = out.replace(m[0], "@" + ((await personName(team, m[1])) || "someone"));
    return out
      .replace(/<#[A-Z0-9]+\|([^>]*)>/g, (_, n) => '#' + n)
      .replace(/<!(here|channel|everyone)[^>]*>/g, "@$1")
      .replace(/<([^|>]+)\|([^>]+)>/g, "$2")
      .replace(/<([^>]+)>/g, "$1")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  };
  const messageOf = async (team, channel, ts) => {
    const key = channel + "/" + ts;
    if (messages.has(key)) return messages.get(key);
    const ask = (q) => api(team, q);
    let m = null;
    try { m = ((await ask("conversations.replies?channel=" + channel + "&ts=" + ts + "&limit=1")).messages || []).find((x) => x.ts === ts) || null; } catch (_) {}
    if (!m) try { m = ((await ask("conversations.history?channel=" + channel + "&latest=" + ts + "&inclusive=true&limit=1")).messages || [])[0] || null; } catch (_) {}
    let url = "";
    try { url = (await ask("chat.getPermalink?channel=" + channel + "&message_ts=" + ts)).permalink || ""; } catch (_) {}
    const info = (await infoOf(team, channel)) || {};
    const kind = info.is_im ? "ims" : info.is_mpim ? "mpims" : "channels";
    const found = {
      text: text(await plainText(team, m && m.text)),
      user: (m && m.user) || "",
      author: text((m && m.user && (await personName(team, m.user))) || (m && m.username) || ""),
      where: text(await nameOf(team, kind, channel)),
      url,
    };
    if (m) messages.set(key, found);
    if (messages.size > 500) messages.delete(messages.keys().next().value);
    return found;
  };
  const savedPass = async () => {
    if (!savedOn || savedBusy) return;
    savedBusy = true;
    try {
      const items = [];
      // Slack lists a to-do under "saved" too: each message once.
      const seen = new Set();
      for (const team of teams()) {
        for (const filter of ["saved", "todo"]) {
          // Slack refuses a limit of 50 or more (invalid_arguments): pages of 49, following its cursor.
          let cursor = "";
          for (let page = 0; page < 5; page++) {
            const r = await api(team, "saved.list?filter=" + filter + "&limit=49" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""));
            for (const x of r.saved_items || []) {
              if (!x || x.item_type !== "message" || x.is_archived || x.state === "completed" || items.length >= 200) continue;
              const key = team.id + "/" + x.item_id + "/" + x.ts;
              if (seen.has(key)) continue;
              seen.add(key);
              const kind = x.todo_state === "to_do" ? "todo" : x.todo_state === "saved" ? "saved" : filter;
              items.push({ team: team.id, channel: x.item_id, ts: x.ts, kind, created: x.date_created || 0, ...(await messageOf(team, x.item_id, x.ts)) });
            }
            cursor = (r.response_metadata && r.response_metadata.next_cursor) || "";
            if (!cursor || items.length >= 200) break;
          }
        }
      }
      send("saved", { ok: true, items });
    } catch (e) {
      send("saved", { ok: false, items: [] });
    }
    savedBusy = false;
  };
  window.__forgorSaved = (on) => {
    savedOn = !!on;
    clearInterval(savedTimer);
    if (savedOn) { savedTimer = setInterval(savedPass, 60_000); setTimeout(savedPass, 1000); }
  };
  // Forgor's todo ticked off (or unticked): the same in Slack, like Slack's own checkmark.
  window.__forgorSavedMark = async (team, channel, ts, done, kind) => {
    const t = teams().find((x) => x.id === team);
    if (!t) return;
    const body = new FormData();
    body.append("token", t.token);
    body.append("item_type", "message");
    body.append("item_id", channel);
    body.append("ts", ts);
    if (done) { body.append("mark", "completed"); body.append("todo_state", "completed"); body.append("date_due", "0"); }
    else { body.append("mark", "uncompleted"); body.append("todo_state", kind === "saved" ? "saved" : "to_do"); }
    try { await fetch("/api/saved.update", { method: "POST", body, credentials: "include" }); } catch (_) {}
    setTimeout(savedPass, 1500);
  };
  // A todo was made from a message (the plugin's opt-in emoji): an emoji reaction on it, never on the
  // user's own messages; a name this workspace doesn't have falls back to 👀.
  window.__forgorReact = async (team, channel, ts, user, name) => {
    const t = teams().find((x) => x.id === team);
    if (!t || (user && t.user_id === user)) return;
    const react = async (n) => {
      const body = new FormData();
      body.append("token", t.token);
      body.append("channel", channel);
      body.append("timestamp", ts);
      body.append("name", n);
      return (await fetch("/api/reactions.add", { method: "POST", body, credentials: "include" })).json();
    };
    try {
      const r = await react(name);
      if (r && !r.ok && r.error === "invalid_name" && name !== "eyes") await react("eyes");
    } catch (_) {}
  };
})();
"#;

/// Cuts text from the page to `max` characters without control characters.
fn clean(v: Option<&serde_json::Value>, max: usize) -> String {
    let s = v.and_then(|v| v.as_str()).unwrap_or_default();
    s.chars().filter(|c| !c.is_control() || *c == '\n').take(max).collect()
}

/// A count from the page, within reason.
fn count(v: Option<&serde_json::Value>) -> u32 {
    v.and_then(|v| v.as_u64()).unwrap_or(0).min(9999) as u32
}

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum SlackEvent {
    /// `channel`: the conversation Slack named in it, if any (checked to be an id, else "").
    Notify { id: String, title: String, body: String, tag: String, url: String, channel: String },
    Title { title: String },
    /// `unread`: every unread conversation; None when the page couldn't tell (sidebar fallback).
    Unread { conversations: u32, mentions: u32, dms: u32, waiting: Vec<Waiting>, unread: Option<Vec<UnreadConversation>> },
    /// A Forgor shortcut pressed inside Slack's page (one of `PASSED_SHORTCUTS`).
    Shortcut { id: String },
    /// The open saved messages and to-dos (only while Forgor asked for them); `ok` false = couldn't tell.
    Saved { ok: bool, items: Vec<SavedItem> },
}

/// An open saved message or to-do in Slack (checked: ids, ts, a slack.com link).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct SavedItem {
    team: String,
    channel: String,
    ts: String,
    /// saved or todo.
    kind: &'static str,
    /// When it was saved (ms since 1970).
    created: u64,
    text: String,
    /// Who wrote it (a user id, "" when unknown) and their name.
    user: String,
    author: String,
    /// "#general", a person's name.
    r#where: String,
    url: String,
}

/// A message ts: "1796655457.822869".
fn message_ts(v: Option<&serde_json::Value>) -> Option<String> {
    let s = v?.as_str()?;
    let (a, b) = s.split_once('.')?;
    (a.len() >= 9 && a.len() <= 11 && b.len() == 6 && a.chars().chain(b.chars()).all(|c| c.is_ascii_digit())).then(|| s.to_string())
}

/// A link to a message on slack.com, or "".
fn slack_link(v: Option<&serde_json::Value>) -> String {
    let s = v.and_then(|v| v.as_str()).unwrap_or_default();
    match Url::parse(s) {
        Ok(u) if s.len() <= 300 && u.scheme() == "https" && u.host_str().is_some_and(|h| h.ends_with(".slack.com")) => s.to_string(),
        _ => String::new(),
    }
}

fn saved_items(v: Option<&serde_json::Value>) -> Vec<SavedItem> {
    let Some(list) = v.and_then(|v| v.as_array()) else { return vec![] };
    list.iter()
        .take(200)
        .filter_map(|i| {
            let kind = match i.get("kind")?.as_str()? {
                "saved" => "saved",
                "todo" => "todo",
                _ => return None,
            };
            Some(SavedItem {
                team: slack_id(i.get("team"))?,
                channel: slack_id(i.get("channel"))?,
                ts: message_ts(i.get("ts"))?,
                kind,
                created: millis(i.get("created")),
                text: clean(i.get("text"), 2000),
                user: slack_id(i.get("user")).unwrap_or_default(),
                author: clean(i.get("author"), 100),
                r#where: clean(i.get("where"), 200),
                url: slack_link(i.get("url")),
            })
        })
        .collect()
}

/// A conversation waiting for me (the plugin's items).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Waiting {
    team: String,
    team_name: String,
    /// A conversation id, or "threads".
    channel: String,
    /// dm, group, channel or threads.
    kind: &'static str,
    name: String,
    mentions: u32,
    /// The latest message (ms since 1970), 0 when unknown.
    latest: u64,
}

/// An unread conversation (or "threads"), so Forgor can drop notifications that were read.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct UnreadConversation {
    team: String,
    channel: String,
    /// The latest message (ms since 1970), 0 when unknown.
    latest: u64,
}

/// Seconds (Slack's ts) to ms, 0 when it isn't a plausible time.
fn millis(v: Option<&serde_json::Value>) -> u64 {
    v.and_then(|v| v.as_f64()).filter(|n| n.is_finite() && *n > 0.0 && *n < 1e11).map_or(0, |n| (n * 1000.0) as u64)
}

/// The page's unread list, checked (malformed entries dropped, at most 500); None when it sent none.
fn unread(v: Option<&serde_json::Value>) -> Option<Vec<UnreadConversation>> {
    let list = v?.as_array()?;
    Some(
        list.iter()
            .take(500)
            .filter_map(|u| {
                let channel = if u.get("channel")?.as_str()? == "threads" { "threads".to_string() } else { slack_id(u.get("channel"))? };
                Some(UnreadConversation { team: slack_id(u.get("team"))?, channel, latest: millis(u.get("latest")) })
            })
            .collect(),
    )
}

/// Slack's ids: "T024BE7LD", "C1H9RESGL".
fn slack_id(v: Option<&serde_json::Value>) -> Option<String> {
    let s = v?.as_str()?;
    (!s.is_empty() && s.len() <= 24 && s.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())).then(|| s.to_string())
}

/// The page's list, checked: anything malformed is dropped, at most 100.
fn waiting(v: Option<&serde_json::Value>) -> Vec<Waiting> {
    let Some(list) = v.and_then(|v| v.as_array()) else { return vec![] };
    list.iter()
        .take(100)
        .filter_map(|w| {
            let kind = match w.get("kind")?.as_str()? {
                "dm" => "dm",
                "group" => "group",
                "channel" => "channel",
                "threads" => "threads",
                _ => return None,
            };
            let channel = if kind == "threads" { "threads".to_string() } else { slack_id(w.get("channel"))? };
            let latest = millis(w.get("latest"));
            Some(Waiting { team: slack_id(w.get("team"))?, team_name: clean(w.get("teamName"), 100), channel, kind, name: clean(w.get("name"), 200), mentions: count(w.get("mentions")), latest })
        })
        .collect()
}

/// Forgor shortcuts Slack's web client doesn't use itself: pressed inside its
/// page, they go to Forgor (`signal` "shortcut"). Above all ⌘W / Ctrl+W:
/// Slack leaves it alone, so macOS's menu took it as "Close Window" and hid
/// Forgor instead of closing the tab. Left out: ⌘, (Slack's preferences),
/// ⌘⇧T (Slack's threads), ⌘B (bold), ⌘1–8, back/forward (Slack's own). The
/// keys are fixed here: changes in Forgor's settings don't reach Slack's page.
const SHORTCUT_SCRIPT: &str = r#"
(() => {
  if (window.top !== window || location.origin !== "https://app.slack.com") return;
  const mac = /Mac/.test(navigator.platform);
  window.addEventListener("keydown", (e) => {
    const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const plainMod = mod && !e.altKey && !e.shiftKey;
    // ⌃⌘ on macOS, Ctrl+Alt elsewhere (move a tab between split views).
    const moveMods = mac ? e.metaKey && e.ctrlKey && !e.altKey && !e.shiftKey : e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey;
    // ⌥⌘ on macOS (next/previous tab).
    const tabMods = mac && e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey;
    // ⌃ + digit on macOS, Alt + digit elsewhere (tab n).
    const digitMods = mac ? e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey : e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
    let id = null;
    if (plainMod && e.code === "KeyW") id = "close-tab";
    else if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === "Tab") id = e.shiftKey ? "previous-tab" : "next-tab";
    else if (!mac && e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && (e.key === "PageDown" || e.key === "PageUp")) id = e.key === "PageDown" ? "next-tab" : "previous-tab";
    else if (tabMods && (e.key === "ArrowRight" || e.key === "ArrowLeft")) id = e.key === "ArrowRight" ? "next-tab" : "previous-tab";
    else if (moveMods && (e.key === "ArrowRight" || e.key === "ArrowLeft")) id = e.key === "ArrowRight" ? "move-tab-next-split" : "move-tab-previous-split";
    else if (digitMods && /^Digit[0-9]$/.test(e.code)) id = "tab-" + e.code.slice(5);
    else if (plainMod && e.code === "Backslash") id = "split-right";
    else if (mod && e.shiftKey && !e.altKey && e.code === "KeyF") id = "search";
    if (!id) return;
    // Immediate: a page's own window listener would otherwise act on it too.
    e.preventDefault();
    e.stopImmediatePropagation();
    try {
      const ipc = window.__TAURI_INTERNALS__;
      if (ipc && ipc.invoke) ipc.invoke("plugin:slack-page|signal", { what: "shortcut", data: { id } }).catch(() => {});
    } catch (_) {}
  }, true);
})();
"#;

/// Shortcut ids the page may send (anything else is ignored).
const PASSED_SHORTCUTS: &[&str] = &[
    "search",
    // Trackpad swipes (swipe.rs).
    "back",
    "forward",
    "close-tab",
    "next-tab",
    "previous-tab",
    "move-tab-next-split",
    "move-tab-previous-split",
    "split-right",
    "tab-0",
    "tab-1",
    "tab-2",
    "tab-3",
    "tab-4",
    "tab-5",
    "tab-6",
    "tab-7",
    "tab-8",
    "tab-9",
];

/// The inline plugin with the one command Slack's page may call (build.rs
/// declares it, capabilities/slack.json grants it to the `slack` webview on
/// app.slack.com only). A plugin, not an app command: one permissioned app
/// command would make Tauri check permissions for all of Forgor's.
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("slack-page").invoke_handler(tauri::generate_handler![signal]).build()
}

/// What Slack's page reports (notifications, its title).
#[tauri::command]
fn signal(app: AppHandle, webview: Webview, what: String, data: serde_json::Value) -> Result<(), String> {
    let from_slack = webview.label() == LABEL && webview.url().is_ok_and(|u| u.scheme() == "https" && u.host_str() == Some("app.slack.com"));
    if !from_slack {
        return Err("Not allowed from this page.".into());
    }
    let event = match what.as_str() {
        "notify" => SlackEvent::Notify {
            id: clean(data.get("id"), 20),
            title: clean(data.get("title"), 200),
            body: clean(data.get("body"), 1000),
            tag: clean(data.get("tag"), 200),
            url: clean(data.get("url"), 300),
            channel: slack_id(data.get("channel")).unwrap_or_default(),
        },
        "title" => SlackEvent::Title { title: clean(data.get("title"), 300) },
        "unread" => SlackEvent::Unread {
            conversations: count(data.get("conversations")),
            mentions: count(data.get("mentions")),
            dms: count(data.get("dms")),
            waiting: waiting(data.get("waiting")),
            unread: unread(data.get("unread")),
        },
        "shortcut" => match data.get("id").and_then(|v| v.as_str()) {
            Some(id) if PASSED_SHORTCUTS.contains(&id) => SlackEvent::Shortcut { id: id.into() },
            _ => return Ok(()),
        },
        "saved" => SlackEvent::Saved { ok: data.get("ok").and_then(|v| v.as_bool()).unwrap_or(false), items: saved_items(data.get("items")) },
        // Debug builds: what a dev script (forgor-dev-slack.js) found in Slack's page.
        "probe" if cfg!(debug_assertions) => {
            let path = std::env::temp_dir().join("forgor-slack-probe.json");
            std::fs::write(&path, serde_json::to_string_pretty(&data).unwrap_or_default()).map_err(|e| e.to_string())?;
            eprintln!("Slack Forgor: probe written to {}", path.display());
            return Ok(());
        }
        _ => return Ok(()),
    };
    app.emit_to("main", "slack://event", event).map_err(|e| e.to_string())
}

/// Slack and whatever it signs in through (Google, Okta, Microsoft…) stay in
/// the webview; the page's signals go to the app; other schemes (mailto, another
/// app's link, asked first: app_links.rs) open outside, except `slack://` (it
/// would start Slack's own app).
fn navigation_allowed(app: &AppHandle, url: &Url) -> bool {
    if crate::middle_click::handle(app, LABEL, url) {
        return false;
    }
    // A message link (`<workspace>.slack.com/archives/…`) loaded as a page shows Slack's "opening in the
    // Slack app" stopover, which tries `slack://` (refused below) and then just sits there: open it in
    // the client that's already running instead.
    if let Some(link) = Permalink::parse(url) {
        if let Some(view) = app.get_webview(LABEL) {
            let _ = view.eval(link.script());
        }
        return false;
    }
    match url.scheme() {
        "https" | "about" | "blob" | "data" => true,
        // Slack's own app (its stopover page tries it by itself): never.
        "slack" => false,
        _ => {
            crate::app_links::elsewhere(app, LABEL, None, url);
            false
        }
    }
}

pub(crate) use crate::outside::open_outside;

/// Held while making the webview: the plugin's start and the page's first
/// placement come at the same moment, and the second `add_child` failed with
/// "a webview with label `slack` already exists".
static CREATING: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Where a new window from Slack's page goes.
#[derive(Debug, PartialEq)]
enum NewWindow {
    /// Slack's own pop-out (a huddle: `window.open("about:blank")`, then Slack
    /// draws into it; other app.slack.com windows).
    PopOut,
    /// Signing in / adding a workspace (slack.com, a workspace's own
    /// `*.slack.com`) or a workspace's client: loaded in the Slack tab, so the
    /// workspace shows up there instead of in a window of its own.
    InTab,
    /// Any other link: the browser.
    Outside,
}

fn new_window_kind(url: &Url) -> NewWindow {
    if url.as_str() == "about:blank" {
        return NewWindow::PopOut;
    }
    let slack = url.scheme() == "https" && url.host_str().is_some_and(|h| h == "slack.com" || h.ends_with(".slack.com"));
    if !slack {
        return NewWindow::Outside;
    }
    if url.host_str() == Some("app.slack.com") && !url.path().starts_with("/client") {
        NewWindow::PopOut
    } else {
        NewWindow::InTab
    }
}

/// Loads `url` in the Slack tab (off the WebKit callback that asked for it).
fn load_in_tab(app: &AppHandle, url: Url) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Some(view) = app.get_webview(LABEL) {
            let _ = view.navigate(url);
        }
    });
}

/// A window of its own for a Slack pop-out, made with the settings WebKit
/// hands us (`features`), so Slack keeps its handle on it and can draw into
/// it. Remote like the Slack webview: no capabilities (its label matches none).
fn pop_out(app: &AppHandle, features: tauri::webview::NewWindowFeatures) -> Result<tauri::WebviewWindow, String> {
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);
    let label = format!("slack-pop-out-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    let nav_app = app.clone();
    let link_app = app.clone();
    let own = label.clone();
    let mut builder = tauri::WebviewWindowBuilder::new(app, label, WebviewUrl::External("about:blank".parse().map_err(|e: url::ParseError| e.to_string())?))
        .window_features(features)
        .title("Slack")
        // Web Inspector: only the HubSpot tab has it in release builds (Cargo feature `devtools`).
        .devtools(cfg!(debug_assertions))
        .disable_drag_drop_handler()
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .on_navigation(move |url| {
            // Slack closed it (NOTIFY_SCRIPT's close()).
            if url.scheme() == "forgor-close" {
                let (app, own) = (nav_app.clone(), own.clone());
                std::thread::spawn(move || {
                    if let Some(window) = app.get_webview_window(&own) {
                        let _ = crate::windows::close_webview_window(&window);
                    }
                });
                return false;
            }
            // A sign-in that went through a pop-out ends in Slack's client: show it in the tab.
            if url.scheme() == "https" && url.host_str() == Some("app.slack.com") && url.path().starts_with("/client") {
                load_in_tab(&nav_app, url.clone());
                let (app, own) = (nav_app.clone(), own.clone());
                std::thread::spawn(move || {
                    if let Some(window) = app.get_webview_window(&own) {
                        let _ = crate::windows::close_webview_window(&window);
                    }
                });
                return false;
            }
            navigation_allowed(&nav_app, url)
        })
        .on_new_window(move |url, _| {
            if new_window_kind(&url) == NewWindow::InTab {
                load_in_tab(&link_app, url);
                return tauri::webview::NewWindowResponse::Deny;
            }
            crate::app_links::elsewhere(&link_app, LABEL, None, &url);
            tauri::webview::NewWindowResponse::Deny
        })
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(if title.trim().is_empty() { "Slack" } else { &title });
        });
    if let Some(ua) = user_agent() {
        builder = builder.user_agent(&ua);
    }
    let window = builder.build().map_err(|e| e.to_string())?;
    // Slack places it from where it thinks its browser window is, which in a
    // webview inside Forgor came out at the bottom right of the screen.
    let _ = window.center();
    // WebKit may apply Slack's position after this: centre again once it's up.
    let later = window.clone();
    std::thread::spawn(move || {
        for wait in [150, 600] {
            std::thread::sleep(std::time::Duration::from_millis(wait));
            let _ = later.center();
        }
    });
    Ok(window)
}

/// Makes the Slack webview (hidden) when it doesn't exist yet.
fn ensure(app: &AppHandle) -> Result<Webview, String> {
    let _creating = CREATING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(view) = app.get_webview(LABEL) {
        return Ok(view);
    }
    let window = app.get_window("main").ok_or("No main window.")?;
    let home: Url = HOME.parse().map_err(|e: url::ParseError| e.to_string())?;
    let nav_app = app.clone();
    let popup_app = app.clone();
    let mut builder = WebviewBuilder::new(LABEL, WebviewUrl::External(home))
        // Web Inspector: only the HubSpot tab has it in release builds (Cargo feature `devtools`).
        .devtools(cfg!(debug_assertions))
        .disable_drag_drop_handler()
        .initialization_script(NOTIFY_SCRIPT)
        .initialization_script(SHORTCUT_SCRIPT)
        .initialization_script_for_all_frames(&crate::middle_click::script(false))
        .initialization_script_for_all_frames(crate::reload_key::SCRIPT)
        // Trackpad swipes: back / forward in Forgor (swipe.rs).
        .initialization_script(&crate::swipe::to_forgor(r#"const ipc = window.__TAURI_INTERNALS__; if (ipc && ipc.invoke) ipc.invoke("plugin:slack-page|signal", { what: "shortcut", data: { id } }).catch(() => {});"#))
        // Forgor's theme from the page's last visit, before Slack draws.
        .initialization_script(&format!("{}(undefined)", THEME_SCRIPT.trim()))
        .on_page_load(|view, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                apply_theme(&view);
            }
        })
        // Hidden most of the time, and it must keep receiving messages.
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .on_navigation(move |url| navigation_allowed(&nav_app, url))
        // Files: downloads.rs (without a handler WebKit cancels every download).
        .on_download(crate::downloads::handler(app.clone(), "Slack"))
        // The page's own alert/confirm/prompt (Tauri's dialog plugin answered confirm with yes).
        .initialization_script(crate::page_dialogs::NATIVE_DIALOGS_SCRIPT)
        .on_new_window(move |url, features| {
            match new_window_kind(&url) {
                NewWindow::PopOut => match pop_out(&popup_app, features) {
                    Ok(window) => return tauri::webview::NewWindowResponse::Create { window },
                    Err(e) => eprintln!("Slack Forgor: couldn't open Slack's window: {e}"),
                },
                NewWindow::InTab => {
                    load_in_tab(&popup_app, url);
                    return tauri::webview::NewWindowResponse::Deny;
                }
                NewWindow::Outside => {}
            }
            crate::app_links::elsewhere(&popup_app, LABEL, None, &url);
            tauri::webview::NewWindowResponse::Deny
        });
    if let Some(ua) = user_agent() {
        builder = builder.user_agent(&ua);
    }
    // Hidden, but at a real size: at 1×1 Slack drew its narrow layout,
    // without the sidebar whose unread rows Forgor counts.
    let size = window
        .inner_size()
        .ok()
        .zip(window.scale_factor().ok())
        .map(|(s, f)| LogicalSize::new(s.width as f64 / f, s.height as f64 / f))
        .unwrap_or(LogicalSize::new(1200.0, 800.0));
    let view = window.add_child(builder, LogicalPosition::new(0.0, 0.0), size).map_err(|e| e.to_string())?;
    crate::page_dialogs::attach(&view, "Slack");
    crate::browser_fill::attach_view(&view);
    crate::code_view::park(&view)?;
    Ok(view)
}

/// Starts Slack in the background (the plugin's `start`), so it can notify.
#[tauri::command]
pub async fn slack_view_start(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    ensure(&app).map(|_| ())
}

/// Closes it (the plugin was switched off): no more notifications.
#[tauri::command]
pub async fn slack_view_stop(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        crate::windows::close_webview(&view).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Shows the Slack webview at this rectangle (logical pixels of the page;
/// `viewport` is the page's height in the same pixels).
#[tauri::command]
pub async fn slack_view_place(app: AppHandle, webview: Webview, x: f64, y: f64, width: f64, height: f64, viewport: f64, window: Option<String>) -> Result<(), String> {
    only_main(&webview)?;
    let window = crate::windows::host(&app, window.as_deref())?;
    let view = ensure(&app)?;
    crate::windows::place(&view, &window, x, y, width, height, viewport)
}

/// Hides it (it keeps running, so notifications keep coming).
#[tauri::command]
pub async fn slack_view_hide(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        crate::code_view::park(&view)?;
        crate::windows::focus_page(&app, &view);
    }
    Ok(())
}

#[tauri::command]
pub async fn slack_view_reload(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        view.reload().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// A notification was clicked in Forgor: let Slack's page handle the click
/// (it opens the conversation), or else open that page.
#[tauri::command]
pub async fn slack_view_click(app: AppHandle, webview: Webview, id: String, url: String) -> Result<(), String> {
    only_main(&webview)?;
    let view = ensure(&app)?;
    let id: u64 = id.parse().map_err(|_| "Unknown notification.")?;
    // Only Slack's own client paths.
    let path = if url.starts_with("/client/") && url.chars().all(|c| c.is_ascii_alphanumeric() || "/-_".contains(c)) { url } else { "/client".into() };
    let path = serde_json::to_string(&path).map_err(|e| e.to_string())?;
    // Unknown to the page (it was reloaded since): move Slack's own router there
    // instead of reloading the whole client.
    view.eval(format!(
        "window.__forgorSlackClick && window.__forgorSlackClick({id}) || (location.pathname !== {path} && (history.pushState(null, '', {path}), dispatchEvent(new PopStateEvent('popstate'))));"
    ))
        .map_err(|e| e.to_string())
}

/// A Slack link (https on slack.com or a workspace's `*.slack.com`) opened in
/// the Slack tab instead of the browser (app/links.ts). Anything else is refused.
#[tauri::command]
pub async fn slack_view_link(app: AppHandle, webview: Webview, url: String) -> Result<(), String> {
    only_main(&webview)?;
    let url = Url::parse(&url).map_err(|_| "Not a Slack link.")?;
    if !is_slack_link(&url) {
        return Err("Not a Slack link.".into());
    }
    let view = ensure(&app)?;
    // A message or channel link: Slack's own router in the running client (loading it as a page got
    // stuck on Slack's "opening in the app" stopover, and reloaded all of Slack besides).
    if let Some(link) = Permalink::parse(&url) {
        return view.eval(link.script()).map_err(|e| e.to_string());
    }
    view.navigate(url).map_err(|e| e.to_string())
}

/// A Slack message or channel link: `https://<workspace>.slack.com/archives/<channel>[/p<ts>][?thread_ts=…]`.
#[derive(Debug, PartialEq)]
struct Permalink {
    /// The workspace's host (`bikkelhart.slack.com`), matched against the teams the page is signed in to.
    host: String,
    channel: String,
    /// The thread the message is in (a reply's link carries `thread_ts`).
    thread: Option<String>,
    /// The message itself (`p<seconds><microseconds>` as Slack's `ts`, `1796655457.822869`).
    message: Option<String>,
}

impl Permalink {
    fn parse(url: &Url) -> Option<Permalink> {
        let host = url.host_str()?;
        if url.scheme() != "https" || host == "app.slack.com" || !is_slack_link(url) || host == "slack.com" {
            return None;
        }
        let mut parts = url.path_segments()?.filter(|p| !p.is_empty());
        if parts.next()? != "archives" {
            return None;
        }
        let channel = parts.next()?;
        if channel.is_empty() || channel.len() > 20 || !channel.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) {
            return None;
        }
        let message = parts.next();
        if parts.next().is_some() {
            return None;
        }
        let ts = |s: &str| s.len() >= 7 && s.len() <= 20 && s.chars().all(|c| c.is_ascii_digit() || c == '.') && s.matches('.').count() == 1;
        let thread = url.query_pairs().find(|(k, _)| k == "thread_ts").map(|(_, v)| v.into_owned()).filter(|v| ts(v));
        // p + seconds and microseconds without the dot.
        let message = match message {
            Some(m) if m.len() > 7 && m.len() <= 21 && m.starts_with('p') && m[1..].chars().all(|c| c.is_ascii_digit()) => {
                let digits = &m[1..];
                Some(format!("{}.{}", &digits[..digits.len() - 6], &digits[digits.len() - 6..]))
            }
            Some(_) => return None,
            None => None,
        };
        Some(Permalink { host: host.to_string(), channel: channel.to_string(), thread, message })
    }

    /// Where in the client it opens: a reply's thread, else the message itself in the thread pane
    /// (Slack shows any message there, with or without replies: the exact message, next to its
    /// channel), else the channel. Up to Slack Forgor 1.3.0 the message was only checked and the
    /// channel opened at its newest messages, so "Open" on a todo never showed the message.
    fn route(&self) -> String {
        match self.thread.as_deref().or(self.message.as_deref()) {
            Some(ts) => format!("/{}/thread/{}-{}", self.channel, self.channel, ts),
            None => format!("/{}", self.channel),
        }
    }

    /// Opens it in Slack's client: the team from the page's own sign-in list (`localConfig_v2`, by the
    /// workspace's address), then Slack's router (`/client/<team>/<channel>[/thread/<channel>-<ts>]`).
    /// Not signed in to that workspace (or not on Slack's client page): the client's start.
    fn script(&self) -> String {
        let q = |s: &str| serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into());
        format!(
            r#"(() => {{
  const host = {host}, rest = {rest};
  let team = "";
  try {{
    const cfg = JSON.parse(localStorage.getItem("localConfig_v2") || "{{}}");
    for (const t of Object.values(cfg.teams || {{}})) {{
      if (!t || typeof t.id !== "string") continue;
      let h = "";
      try {{ h = new URL(t.url || "").host; }} catch (_) {{}}
      if (h === host || (t.domain && t.domain + ".slack.com" === host)) {{ team = t.id; break; }}
    }}
  }} catch (_) {{}}
  const path = team ? "/client/" + team + rest : "/client";
  if (location.host === "app.slack.com" && location.pathname.startsWith("/client")) {{
    if (location.pathname !== path) {{ history.pushState(null, "", path); dispatchEvent(new PopStateEvent("popstate")); }}
  }} else location.href = "https://app.slack.com" + path;
}})();"#,
            host = q(&self.host),
            rest = q(&self.route()),
        )
    }
}

fn is_slack_link(url: &Url) -> bool {
    url.scheme() == "https" && url.username().is_empty() && url.password().is_none() && url.port().is_none() && url.host_str().is_some_and(|h| h == "slack.com" || h == "app.slack.com" || (h.ends_with(".slack.com") && h.matches('.').count() == 2))
}

/// Whether Slack's page reports its saved messages and to-dos (the plugin's
/// "Make todos from" setting; off = it doesn't even ask Slack).
#[tauri::command]
pub async fn slack_view_saved(app: AppHandle, webview: Webview, on: bool) -> Result<(), String> {
    only_main(&webview)?;
    let view = ensure(&app)?;
    view.eval(format!("window.__forgorSaved && window.__forgorSaved({on})")).map_err(|e| e.to_string())
}

/// Ticks a saved message or to-do off in Slack (or opens it again): only Slack's
/// own `saved.update` with ids checked here.
#[tauri::command]
pub async fn slack_view_saved_mark(app: AppHandle, webview: Webview, team: String, channel: String, ts: String, done: bool, kind: String) -> Result<(), String> {
    only_main(&webview)?;
    let (Some(team), Some(channel), Some(ts)) = (slack_id(Some(&team.into())), slack_id(Some(&channel.into())), message_ts(Some(&ts.into()))) else {
        return Err("Not a Slack message.".into());
    };
    let kind = if kind == "saved" { "saved" } else { "todo" };
    let view = ensure(&app)?;
    view.eval(format!("window.__forgorSavedMark && window.__forgorSavedMark({team:?}, {channel:?}, {ts:?}, {done}, {kind:?})")).map_err(|e| e.to_string())
}

/// An emoji name as Slack writes it (`eyes`, `white_check_mark`, `+1`, a custom one).
fn emoji_name(name: &str) -> Option<String> {
    let n = name.trim().trim_matches(':').to_lowercase();
    (!n.is_empty() && n.len() <= 64 && n.chars().all(|c| c.is_ascii_alphanumeric() || "_+-'".contains(c))).then_some(n)
}

/// Reacts with an emoji on a message a todo was made from (Slack Forgor's opt-in switch): only
/// `reactions.add` on ids checked here, and the page skips the user's own messages. Nothing else
/// is ever posted.
#[tauri::command]
pub async fn slack_view_react(app: AppHandle, webview: Webview, team: String, channel: String, ts: String, user: String, emoji: String) -> Result<(), String> {
    only_main(&webview)?;
    let (Some(team), Some(channel), Some(ts), Some(emoji)) = (slack_id(Some(&team.into())), slack_id(Some(&channel.into())), message_ts(Some(&ts.into())), emoji_name(&emoji)) else {
        return Err("Not a Slack message or emoji.".into());
    };
    let user = slack_id(Some(&user.into())).unwrap_or_default();
    let view = ensure(&app)?;
    view.eval(format!("window.__forgorReact && window.__forgorReact({team:?}, {channel:?}, {ts:?}, {user:?}, {emoji:?})")).map_err(|e| e.to_string())
}

// ------------------------------------------------------------------ theme

/// Forgor's theme for Slack's page: None = never told (leave Slack alone),
/// Some(None) = matching is off (take ours out once),
/// Some(Some(theme)) = Slack's variables, checked and built here.
static THEME: std::sync::Mutex<Option<Option<SlackTheme>>> = std::sync::Mutex::new(None);

#[derive(Clone, Serialize)]
struct SlackTheme {
    mode: &'static str,
    css: String,
}

/// Puts Forgor's stylesheet into Slack's page (`theme` = { mode, css }, null =
/// take it out, undefined = the one kept from the last visit, as the
/// initialization script does before Slack draws) and keeps Slack's own
/// light/dark class matching Forgor's: Slack has rules per mode beyond its
/// variables. Kept in the page's storage for the next load. If Slack keeps
/// putting its class back, it gives up rather than fight.
const THEME_SCRIPT: &str = r#"
((theme) => {
  if (window.top !== window || location.origin !== "https://app.slack.com") return;
  const KEY = "forgor:theme", ID = "forgor-theme";
  try {
    if (theme === undefined) theme = JSON.parse(localStorage.getItem(KEY) || "null");
    else if (theme) localStorage.setItem(KEY, JSON.stringify(theme));
    else localStorage.removeItem(KEY);
  } catch {}
  const state = window.__forgorTheme || (window.__forgorTheme = { mode: null, swaps: 0, since: 0, observer: null, swapped: [] });
  const was = state.mode;
  state.mode = theme && (theme.mode === "dark" || theme.mode === "light") ? theme.mode : null;
  // Off, or the other mode: give Slack its own class back first.
  if (was && was !== state.mode) {
    for (const [el, own] of state.swapped) el.classList.replace("sk-client-theme--" + was, own);
    state.swapped = [];
  }
  const place = () => {
    let style = document.getElementById(ID);
    if (!theme) return style && style.remove();
    if (!style) {
      style = document.createElement("style");
      style.id = ID;
    }
    if (style.textContent !== theme.css) style.textContent = theme.css;
    // Last in <head> (or <html> before there is one).
    const parent = document.head || document.documentElement;
    if (style.parentNode !== parent || style.nextSibling) parent.append(style);
  };
  const fix = (el) => {
    if (!el || !state.mode) return;
    const want = "sk-client-theme--" + state.mode;
    const other = "sk-client-theme--" + (state.mode === "dark" ? "light" : "dark");
    if (!el.classList.contains(other)) return;
    const now = Date.now();
    if (now - state.since > 10000) { state.since = now; state.swaps = 0; }
    if (++state.swaps > 20) return;
    el.classList.replace(other, want);
    if (!state.swapped.some(([e]) => e === el)) state.swapped.push([el, other]);
  };
  const fixAll = () => { fix(document.documentElement); fix(document.body); };
  if (!state.observer) {
    state.observer = new MutationObserver((records) => {
      for (const r of records) if (r.type === "attributes") fix(r.target);
      if (state.mode && document.body && !state.bodySeen) {
        state.bodySeen = true;
        state.observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
        fix(document.body);
      }
    });
    state.observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"], childList: true });
    if (document.body) { state.bodySeen = true; state.observer.observe(document.body, { attributes: true, attributeFilter: ["class"] }); }
  }
  place();
  fixAll();
  if (theme && !document.head) document.addEventListener("DOMContentLoaded", place, { once: true });
})
"#;

/// Slack's variables Forgor may set: its design tokens (`dt_color-…`) and
/// the older `sk_…` ones.
fn valid_var(name: &str) -> bool {
    let rest = name
        .strip_prefix("dt_color-")
        .or_else(|| name.strip_prefix("forgor-"))
        .map(|r| (r, '-'))
        .or_else(|| name.strip_prefix("sk_").map(|r| (r, '_')));
    match rest {
        Some((rest, sep)) => !rest.is_empty() && rest.len() <= 48 && rest.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == sep),
        None => false,
    }
}

/// `#rrggbb` or `#rrggbbaa` → its bytes.
fn parse_color(value: &str) -> Option<Vec<u8>> {
    let hex = crate::access::hex_color(value, true)?;
    (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).ok()).collect()
}

/// The stylesheet from what the page sent: only known kinds of names and plain
/// colors make it in (anything else in CSS could reach out of Slack's page).
/// The `sk_` variables and the palette (`dt_color-plt-…`) are "r, g, b"
/// (Slack writes `rgba(var(--sk_…), a)`).
/// `!important`, so it beats Slack's own (also those it sets inline from the
/// user's Slack theme), on every element Slack sets them on.
fn build_css(appearance: &str, vars: &std::collections::HashMap<String, String>) -> Result<SlackTheme, String> {
    let mode = match appearance {
        "light" => "light",
        "dark" => "dark",
        _ => return Err("Unknown appearance.".into()),
    };
    if vars.is_empty() || vars.len() > 300 {
        return Err("Not a theme.".into());
    }
    let mut names: Vec<&String> = vars.keys().collect();
    names.sort();
    let mut body = String::new();
    for name in names {
        let bytes = parse_color(&vars[name]).filter(|_| valid_var(name)).ok_or("Not a theme.")?;
        let value = if name.starts_with("sk_") || name.starts_with("dt_color-plt-") {
            if bytes.len() != 3 {
                return Err("Not a theme.".into());
            }
            format!("{}, {}, {}", bytes[0], bytes[1], bytes[2])
        } else {
            format!("#{}", bytes.iter().map(|b| format!("{b:02x}")).collect::<String>())
        };
        body.push_str(&format!("--{name}:{value} !important;"));
    }
    let blend = if mode == "dark" { "lighten" } else { "multiply" };
    let css = format!(
        ":root,.sk-client-theme--light,.sk-client-theme--dark,.sk-client-theme--light-inverted-sidebar,.p-view_contents--sidebar,[style*=\"--dt_color-\"],[style*=\"--sk_\"]{{{body}--dt_blend-mode-interaction:{blend} !important;}}:root{{color-scheme:{mode};}}{FIXED}"
    );
    Ok(SlackTheme { mode, css })
}

/// Rules of our own on top of the variables, where Slack draws a part with a
/// see-through layer (fine over its colored frame, too light over Forgor's).
/// `--forgor-*` are colors Forgor sends for these only.
const FIXED: &str = ".p-ia4_client .p-view_contents--sidebar{background:var(--forgor-sidebar) !important;}";

fn apply_theme(view: &Webview) {
    let theme = THEME.lock().unwrap().clone();
    let Some(theme) = theme else { return };
    let payload = serde_json::to_string(&theme).unwrap_or_else(|_| "null".into());
    let _ = view.eval(format!("{}({payload})", THEME_SCRIPT.trim()));
}

/// Forgor's current theme for Slack (`appearance` "light"/"dark" and Slack's
/// CSS variables without `--`, as `#rrggbb(aa)`), or none for Slack's own.
#[tauri::command]
pub async fn slack_view_theme(
    app: AppHandle,
    webview: Webview,
    appearance: Option<String>,
    vars: Option<std::collections::HashMap<String, String>>,
) -> Result<(), String> {
    only_main(&webview)?;
    let theme = match (appearance, vars) {
        (Some(a), Some(v)) => Some(build_css(&a, &v)?),
        _ => None,
    };
    *THEME.lock().unwrap() = Some(theme);
    if let Some(view) = app.get_webview(LABEL) {
        apply_theme(&view);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn emoji_names_are_checked() {
        use super::emoji_name;
        assert_eq!(emoji_name(":White_Check_Mark:").as_deref(), Some("white_check_mark"));
        assert_eq!(emoji_name("+1").as_deref(), Some("+1"));
        assert_eq!(emoji_name("eyes").as_deref(), Some("eyes"));
        assert_eq!(emoji_name(""), None);
        assert_eq!(emoji_name("x\"); alert(1); //"), None);
        assert_eq!(emoji_name(&"a".repeat(65)), None);
    }

    #[test]
    fn message_links_open_in_the_client() {
        use super::Permalink;
        let parse = |u: &str| Permalink::parse(&url::Url::parse(u).unwrap());
        let link = parse("https://bikkelhart.slack.com/archives/C062WJ43PS6/p1796655457822869").unwrap();
        assert_eq!(
            link,
            Permalink { host: "bikkelhart.slack.com".into(), channel: "C062WJ43PS6".into(), thread: None, message: Some("1796655457.822869".into()) }
        );
        // The message itself opens (in the thread pane, next to its channel).
        assert!(link.script().contains(r#""/C062WJ43PS6/thread/C062WJ43PS6-1796655457.822869""#));
        // A reply: its thread opens.
        let reply = parse("https://bikkelhart.slack.com/archives/C1/p1796655457822869?thread_ts=1796655400.000100&cid=C1").unwrap();
        assert_eq!(reply.thread.as_deref(), Some("1796655400.000100"));
        assert!(reply.script().contains(r#""/C1/thread/C1-1796655400.000100""#));
        // A DM and a plain channel link.
        assert!(parse("https://bikkelhart.slack.com/archives/D0123ABC/p1796655457822869").is_some());
        assert_eq!(parse("https://bikkelhart.slack.com/archives/C1").unwrap().route(), "/C1");
        // Not message links: they load as before.
        for u in [
            "https://app.slack.com/client/T1/C1",
            "https://slack.com/signin",
            "https://bikkelhart.slack.com/signin",
            "https://bikkelhart.slack.com/archives/c1/p1796655457822869",
            "https://bikkelhart.slack.com/archives/C1/x123",
            "https://bikkelhart.slack.com/archives/C1/p1796655457822869/more",
            "http://bikkelhart.slack.com/archives/C1",
            "https://evil.example/archives/C1",
        ] {
            assert!(parse(u).is_none(), "{u}");
        }
        // A thread_ts that isn't one is left out, not passed on.
        assert_eq!(parse("https://bikkelhart.slack.com/archives/C1?thread_ts=1;alert(1)").unwrap().thread, None);
    }

    #[test]
    fn saved_items_are_checked() {
        let v = serde_json::json!([
            { "team": "T1", "channel": "C062WJ43PS6", "ts": "1796655457.822869", "kind": "todo", "created": 1796669762, "text": "Als het niet kan", "user": "U025ZM4GCQ6", "author": "Ha", "where": "#techniek", "url": "https://bikkelhart.slack.com/archives/C062WJ43PS6/p1796655457822869" },
            { "team": "T1", "channel": "C1", "ts": "1796655457.822869", "kind": "saved", "url": "https://evil.example/x" },
            { "team": "T1", "channel": "C1", "ts": "17966.1", "kind": "todo" },
            { "team": "T1", "channel": "c1", "ts": "1796655457.822869", "kind": "todo" },
            { "team": "T1", "channel": "C1", "ts": "1796655457.822869", "kind": "other" }
        ]);
        let items = super::saved_items(Some(&v));
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].kind, "todo");
        assert_eq!(items[0].created, 1796669762000);
        assert_eq!(items[1].url, "");
    }

    #[test]
    fn slack_links() {
        let ok = |u: &str| super::is_slack_link(&url::Url::parse(u).unwrap());
        assert!(ok("https://bikkelhart.slack.com/archives/C123/p1700000000123456"));
        assert!(ok("https://app.slack.com/client/T1/C2"));
        assert!(!ok("http://bikkelhart.slack.com/archives/C1"));
        assert!(!ok("https://slack.com.evil.example/x"));
        assert!(!ok("https://a.b.slack.com/x"));
        assert!(!ok("https://user@bikkelhart.slack.com/x"));
    }

    use super::*;

    #[test]
    fn new_windows() {
        let kind = |u: &str| new_window_kind(&u.parse().unwrap());
        assert_eq!(kind("about:blank"), NewWindow::PopOut);
        assert_eq!(kind("https://app.slack.com/huddle/T1/C1"), NewWindow::PopOut);
        assert_eq!(kind("https://slack.com/signin"), NewWindow::InTab);
        assert_eq!(kind("https://slack.com/workspace-signin"), NewWindow::InTab);
        assert_eq!(kind("https://acme.slack.com/"), NewWindow::InTab);
        assert_eq!(kind("https://app.slack.com/client/T2"), NewWindow::InTab);
        assert_eq!(kind("https://example.com/"), NewWindow::Outside);
        assert_eq!(kind("https://slack.com.evil.example/"), NewWindow::Outside);
    }

    #[test]
    fn chrome_version_follows_the_date() {
        let at = |secs: u64| chrome_ua(std::time::UNIX_EPOCH + std::time::Duration::from_secs(secs));
        assert!(at(1_796_169_600).contains("Chrome/159.0.0.0"));
        assert!(at(1_796_169_600 + 27 * 86_400).contains("Chrome/159."));
        assert!(at(1_796_169_600 + 365 * 86_400).contains("Chrome/172."));
        assert!(at(0).contains("Chrome/159."));
    }

    #[test]
    fn waiting_list_is_checked() {
        let v = serde_json::json!([
            { "team": "T1", "teamName": "Acme", "channel": "D2", "kind": "dm", "name": "Joa", "mentions": 1, "latest": 1_796_169_600.5 },
            { "team": "T1", "channel": "threads", "kind": "threads", "name": "Threads", "mentions": 2, "latest": 0 },
            { "team": "T1", "channel": "../x", "kind": "dm", "name": "bad id" },
            { "team": "T1", "channel": "C3", "kind": "other", "name": "bad kind" },
            "not an object"
        ]);
        let list = waiting(Some(&v));
        assert_eq!(list.len(), 2);
        assert_eq!(list[0], Waiting { team: "T1".into(), team_name: "Acme".into(), channel: "D2".into(), kind: "dm", name: "Joa".into(), mentions: 1, latest: 1_796_169_600_500 });
        assert_eq!((list[1].channel.as_str(), list[1].kind, list[1].latest), ("threads", "threads", 0));
        assert!(waiting(None).is_empty());
    }

    #[test]
    fn unread_list_is_checked() {
        let v = serde_json::json!([
            { "team": "T1", "channel": "C2", "latest": 1_796_169_600.5 },
            { "team": "T1", "channel": "threads", "latest": 0 },
            { "team": "T1", "channel": "c-bad" },
            { "team": "nope", "channel": "C3" },
            "not an object"
        ]);
        let list = unread(Some(&v)).unwrap();
        assert_eq!(list, vec![
            UnreadConversation { team: "T1".into(), channel: "C2".into(), latest: 1_796_169_600_500 },
            UnreadConversation { team: "T1".into(), channel: "threads".into(), latest: 0 },
        ]);
        assert_eq!(unread(Some(&serde_json::Value::Null)), None);
        assert_eq!(unread(None), None);
    }

    #[test]
    fn theme_takes_only_known_names_and_plain_colors() {
        let vars = |pairs: &[(&str, &str)]| pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect::<std::collections::HashMap<_, _>>();
        let theme = build_css("dark", &vars(&[("dt_color-base-pry", "#131316"), ("dt_color-surf-pry", "#ECECEF0F"), ("sk_primary_background", "#131316")])).unwrap();
        assert_eq!(theme.mode, "dark");
        assert!(theme.css.contains("--dt_color-base-pry:#131316 !important;"));
        assert!(theme.css.contains("--dt_color-surf-pry:#ececef0f !important;"));
        assert!(theme.css.contains("--sk_primary_background:19, 19, 22 !important;"));
        let palette = build_css("dark", &vars(&[("dt_color-plt-primary-10", "#131316")])).unwrap();
        assert!(palette.css.contains("--dt_color-plt-primary-10:19, 19, 22 !important;"));
        assert!(build_css("dark", &vars(&[("dt_color-plt-primary-10", "#13131680")])).is_err());
        assert!(theme.css.contains("--dt_blend-mode-interaction:lighten"));
        // Anything that isn't a plain color or a Slack variable name is refused.
        for bad in [
            vars(&[("dt_color-base-pry", "red")]),
            vars(&[("dt_color-base-pry", "#fff")]),
            vars(&[("dt_color-base-pry", "#131316;}body{background:url(https://x)")]),
            vars(&[("dt_color-base-pry;}*{x", "#131316")]),
            vars(&[("background", "#131316")]),
            vars(&[("sk_primary_background", "#13131680")]),
            vars(&[("sk_", "#131316")]),
            vars(&[]),
        ] {
            assert!(build_css("dark", &bad).is_err(), "{bad:?}");
        }
        assert!(build_css("sepia", &vars(&[("dt_color-base-pry", "#131316")])).is_err());
    }

    #[test]
    fn page_text_is_capped_and_plain() {
        let v = serde_json::json!("hi\u{7}\u{1b}[31m there\nnext");
        assert_eq!(clean(Some(&v), 100), "hi[31m there\nnext");
        assert_eq!(clean(Some(&serde_json::json!("abcdef")), 3), "abc");
        assert_eq!(clean(Some(&serde_json::json!(3)), 3), "");
    }
}
