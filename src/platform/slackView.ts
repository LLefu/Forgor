import { isTauri } from "./env";

/**
 * Slack Forgor: Slack's web client in a child webview inside the main window
 * (src-tauri/src/slack_view.rs). Desktop only.
 */

async function call<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** Loads Slack in the background (hidden), so it can notify. */
export async function startSlackView() {
  if (isTauri()) await call("slack_view_start");
}

export async function stopSlackView() {
  if (isTauri()) await call("slack_view_stop");
}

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
  | { kind: "download"; name: string; failed: boolean }
  /** A Forgor shortcut pressed inside Slack's page (slack_view.rs SHORTCUT_SCRIPT): `runShortcutById`. */
  | { kind: "shortcut"; id: string };

export async function onSlackEvent(handler: (e: SlackEvent) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<SlackEvent>("slack://event", (e) => handler(e.payload));
}

/** Forgor's colors for Slack's page (Slack's CSS variables as `#rrggbb(aa)`), or null for Slack's own theme. */
export async function setSlackTheme(theme: { appearance: "light" | "dark"; vars: Record<string, string> } | null) {
  if (isTauri()) await call("slack_view_theme", { appearance: theme?.appearance ?? null, vars: theme?.vars ?? null });
}
