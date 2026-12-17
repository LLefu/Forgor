import { onTauriEvent } from "./events";
import { fakeAppLinks } from "./appLinks";
import { isTauri } from "./env";
import { viewLife } from "./viewLife";

/**
 * Slack Forgor: Slack's web client in a child webview inside the main window
 * (src-tauri/src/slack_view.rs). Desktop only.
 */

async function call<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** Loads Slack in the background (hidden), so it can notify. */
const slackView = viewLife(
  () => (isTauri() ? call("slack_view_start") : Promise.resolve()),
  () => (isTauri() ? call("slack_view_stop") : Promise.resolve()),
);
export const startSlackView = () => slackView.start();
export const stopSlackView = () => slackView.stop();

/** Shows the webview over this rectangle (CSS pixels of this page; `zoom` is the page zoom). */
export async function placeSlackView(rect: { x: number; y: number; width: number; height: number; viewport: number; window: string }, zoom: number) {
  if (!isTauri()) return;
  await call("slack_view_place", { x: rect.x * zoom, y: rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom, viewport: rect.viewport * zoom, window: rect.window });
}

export async function hideSlackView() {
  if (isTauri()) await call("slack_view_hide");
}

export async function reloadSlackView() {
  if (isTauri()) await call("slack_view_reload");
}

/** Clicks a notification Slack showed (opens its conversation), or opens `url`. */
export async function clickSlackNotification(id: string, url: string) {
  if (isTauri()) await call("slack_view_click", { id, url });
}

/** Slack links opened in the tab in the browser build (there's no Slack there). */
export const fakeSlackLinks: string[] = [];

/** Loads a Slack link (slack.com / a workspace's address, checked in Rust) in the Slack tab. */
export async function openSlackLink(url: string) {
  if (!isTauri()) {
    fakeSlackLinks.push(url);
    return;
  }
  await call("slack_view_link", { url });
}

/** A conversation waiting for me (checked in Rust: ids are Slack's, text is capped). */
export interface SlackWaiting {
  team: string;
  teamName: string;
  /** A conversation id, or "threads". */
  channel: string;
  kind: "dm" | "group" | "channel" | "threads";
  /** "#general", a person, a group DM's people. */
  name: string;
  mentions: number;
  /** The latest message (ms), 0 when unknown. */
  latest: number;
}

/** An unread conversation ("threads" for unread threads). */
export interface SlackUnread {
  team: string;
  channel: string;
  /** The latest message (ms), 0 when unknown. */
  latest: number;
}

/** What Slack's page reports (its text comes from other people: show it as text only). */
export type SlackEvent =
  /** `channel`: the conversation Slack named in it ("" when it didn't; a guess). */
  | { kind: "notify"; id: string; title: string; body: string; tag: string; url: string; channel: string }
  | { kind: "title"; title: string }
  /** `unread`: every unread conversation; null when the page couldn't tell. */
  | { kind: "unread"; conversations: number; mentions: number; dms: number; waiting: SlackWaiting[]; unread: SlackUnread[] | null }
  /** A Forgor shortcut pressed inside Slack's page (slack_view.rs SHORTCUT_SCRIPT): `runShortcutById`. */
  | { kind: "shortcut"; id: string }
  /** Open saved messages and to-dos (only while `setSlackSaved(true)`); `ok` false = Slack couldn't be asked. */
  | { kind: "saved"; ok: boolean; items: SlackSavedItem[] };

/** An open saved message or to-do in Slack (checked in Rust; text is other people's: show as text only). */
export interface SlackSavedItem {
  team: string;
  channel: string;
  /** The message's ts. */
  ts: string;
  kind: "saved" | "todo";
  /** When it was saved (ms). */
  created: number;
  text: string;
  /** Who wrote it: a user id ("" unknown) and their name. */
  user: string;
  author: string;
  /** "#general", a person's name. */
  where: string;
  /** The message on slack.com, "" when unknown. */
  url: string;
}

/**
 * Browser build/e2e: a pretend Slack's saved list. `items` are what Slack has open; `check()` reports them
 * like the page does every minute (only while asked); `marks` are the ticks Forgor sent.
 */
export const fakeSlack = {
  on: false,
  items: [] as SlackSavedItem[],
  marks: [] as { channel: string; ts: string; done: boolean }[],
  reactions: [] as { channel: string; ts: string; emoji: string }[],
  handlers: new Set<(e: SlackEvent) => void>(),
  /** As if Slack's page asked to open another app's link (a Zoom call's "Join"): Forgor's page asks (platform/appLinks.ts). */
  appLink(url: string, site = "app.slack.com"): number | null {
    return fakeAppLinks.ask("slack", url, { site });
  },
  check() {
    if (!this.on) return;
    for (const h of this.handlers) h({ kind: "saved", ok: true, items: this.items.map((i) => ({ ...i })) });
  },
};

/** Whether Slack's page reports its saved messages and to-dos (every minute). */
export async function setSlackSaved(on: boolean) {
  if (!isTauri()) {
    fakeSlack.on = on;
    return;
  }
  await call("slack_view_saved", { on });
}

/** Ticks a saved message or to-do off in Slack, or opens it again. */
export async function markSlackSaved(item: { team: string; channel: string; ts: string; kind: "saved" | "todo" }, done: boolean) {
  if (!isTauri()) {
    fakeSlack.marks.push({ channel: item.channel, ts: item.ts, done });
    return;
  }
  await call("slack_view_saved_mark", { team: item.team, channel: item.channel, ts: item.ts, done, kind: item.kind });
}

/** An emoji reaction on the message a todo was made from (the opt-in switch); never on the user's own. */
export async function reactSlack(item: { team: string; channel: string; ts: string; user: string }, emoji: string) {
  if (!isTauri()) {
    fakeSlack.reactions.push({ channel: item.channel, ts: item.ts, emoji });
    return;
  }
  await call("slack_view_react", { team: item.team, channel: item.channel, ts: item.ts, user: item.user, emoji });
}

export async function onSlackEvent(handler: (e: SlackEvent) => void): Promise<() => void> {
  if (!isTauri()) {
    fakeSlack.handlers.add(handler);
    return () => fakeSlack.handlers.delete(handler);
  }
  return onTauriEvent<SlackEvent>("slack://event", handler);
}

/** Forgor's colors for Slack's page (Slack's CSS variables as `#rrggbb(aa)`), or null for Slack's own theme. */
export async function setSlackTheme(theme: { appearance: "light" | "dark"; vars: Record<string, string> } | null) {
  if (isTauri()) await call("slack_view_theme", { appearance: theme?.appearance ?? null, vars: theme?.vars ?? null });
}
