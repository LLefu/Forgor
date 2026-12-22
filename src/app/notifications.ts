import { create } from "zustand";
import { useUI } from "./store";
import { ctx } from "@/data/context";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { notifications, type DesktopNotification } from "@/platform/notifications";
import { presence } from "@/platform/presence";
import { showNotice } from "@/components/Toasts";

/**
 * Desktop notifications for anything in the app (plugins first: Jira,
 * Bitbucket, community plugins through `api.notifications`). A source checks
 * for news on a timer (`pollForNotifications`) and hands what it found to
 * `notifyNew`, which remembers what was already shown, so only new things
 * notify: the first check only takes stock. Everything runs in the main
 * window, also while it's hidden in the tray, but not when Forgor is quit.
 *
 * Kinds are "<source>:<kind>" (e.g. "bitbucket:review"); each can be switched
 * off (a plugin's panel lists its kinds), and all of them in Settings.
 */

export interface NotifyItem {
  /** Stable and unique within the kind (a PR, a ticket key, a comment id). */
  id: string;
  title: string;
  body: string;
  /** What clicking it opens (in the source plugin): in the history, and on macOS the notification itself. */
  open?: NotificationTarget;
}

/** A page and/or right-hand panel of the source plugin. */
export interface NotificationTarget {
  page?: string;
  pageParam?: string;
  panel?: string;
  panelParam?: string;
}

/** A notification in the history (the bell in the sidebar opens it in the right-hand panel). */
export interface HistoryEntry {
  /** Unique in the history. */
  id: string;
  source: string;
  kind: string;
  title: string;
  body: string;
  /** ISO time it came in. */
  at: string;
  open?: NotificationTarget;
  /** Clicked (or marked read): no longer highlighted in the list. */
  read: boolean;
  /** Was in the list while it was open: the bell's dot only counts what hasn't been seen (missing before 1.5). */
  seen?: boolean;
}

/** Kept in the history per source (newest), so a busy plugin doesn't push the others out. */
const MAX_PER_SOURCE = 50;
const HISTORY_KEY = "notification_history";

export const useNotificationHistory = create<{ entries: HistoryEntry[]; loaded: boolean }>(() => ({ entries: [], loaded: false }));

let loading: Promise<void> | null = null;

/** Reads the history from the database once (the settings table; loadSettings skips unknown keys). */
export function loadNotificationHistory(): Promise<void> {
  loading ??= (async () => {
    const rows = await ctx().sql.select<{ value: string }>(`SELECT value FROM settings WHERE key = ?`, [HISTORY_KEY]);
    let entries: HistoryEntry[] = [];
    try {
      entries = rows.length ? (JSON.parse(rows[0].value) as HistoryEntry[]) : [];
    } catch {
      // a broken history starts empty
    }
    useNotificationHistory.setState({ entries: Array.isArray(entries) ? entries : [], loaded: true });
  })();
  return loading;
}

async function saveHistory(entries: HistoryEntry[]) {
  useNotificationHistory.setState({ entries });
  await ctx().sql.execute(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [HISTORY_KEY, JSON.stringify(entries)]);
}

/** Keeps history ids apart when several come in within the same millisecond (a web page showing three at once). */
let recorded = 0;

/** Adds them to the history; returns their history ids. */
async function record(source: string, kind: string, items: (DesktopNotification & { id?: string; open?: NotificationTarget })[]): Promise<string[]> {
  await loadNotificationHistory();
  const at = new Date().toISOString();
  const added = items.map((i, n) => ({ id: `${source}:${kind}:${i.id ?? n}:${at}:${++recorded}`, source, kind, title: i.title, body: i.body, at, open: i.open, read: false }));
  await saveHistory(capHistory([...[...added].reverse(), ...useNotificationHistory.getState().entries]));
  return added.map((e) => e.id);
}

/** Newest first, at most MAX_PER_SOURCE of each source. */
export function capHistory(entries: HistoryEntry[]): HistoryEntry[] {
  const count = new Map<string, number>();
  return entries.filter((e) => {
    const n = (count.get(e.source) ?? 0) + 1;
    count.set(e.source, n);
    return n <= MAX_PER_SOURCE;
  });
}

const change = (ids: string[], fn: (e: HistoryEntry) => HistoryEntry) => {
  const set = new Set(ids);
  const entries = useNotificationHistory.getState().entries;
  if (!entries.some((e) => set.has(e.id) && fn(e) !== e)) return Promise.resolve();
  return saveHistory(entries.map((e) => (set.has(e.id) ? fn(e) : e)));
};

/** Changes history entries (e.g. a source learned better where one should open). */
export const updateNotifications = change;
export const markNotificationsRead = (ids: string[]) => change(ids, (e) => (e.read ? e : { ...e, read: true, seen: true }));
/** Everything in the list was seen (the panel is open): the bell's dot goes, the highlights stay until read. */
export const markNotificationsSeen = () =>
  change(
    useNotificationHistory.getState().entries.map((e) => e.id),
    (e) => (e.seen || e.read ? e : { ...e, seen: true }),
  );
export const deleteNotifications = (ids: string[]) => {
  const set = new Set(ids);
  return saveHistory(useNotificationHistory.getState().entries.filter((e) => !set.has(e.id)));
};
/** Clears the history, or one source's part of it. */
export const clearNotifications = (source?: string) => saveHistory(source ? useNotificationHistory.getState().entries.filter((e) => e.source !== source) : []);

/** Not yet seen in the list: the bell shows a dot. */
export const isUnseen = (e: HistoryEntry) => !e.read && !e.seen;

/** Up to this many at once are shown one by one; more become one summary. */
const MAX_SINGLE = 3;
/** Remembered ids per kind (the newest ones). */
const MAX_SEEN = 1000;

export function isNotificationOn(source: string, kind: string): boolean {
  const s = useUI.getState().settings;
  return s.notificationsEnabled && !s.notificationsMuted.includes(`${source}:${kind}`);
}

export async function setNotificationOn(source: string, kind: string, on: boolean) {
  const { settings, updateSetting } = useUI.getState();
  const key = `${source}:${kind}`;
  await updateSetting("notificationsMuted", on ? settings.notificationsMuted.filter((k) => k !== key) : [...new Set([...settings.notificationsMuted, key])]);
}

let lastSound = 0;

/** The chosen sound, at most once every few seconds (a burst of notifications, from one check or several, makes one sound). */
async function sound() {
  const name = useUI.getState().settings.notificationSound;
  if (name === "none" || Date.now() - lastSound < 3000) return;
  lastSound = Date.now();
  await notifications().playSound(name).catch((e) => console.warn("Notification sound failed", e));
}

/**
 * What a click on a desktop notification needs, sent along with it as text
 * (features/notifications/open.ts reads it back, also after a restart).
 * Without `entry` (a summary of several) it opens the notification list.
 */
export interface NotificationClick {
  source: string;
  /** Its history id. */
  entry?: string;
  open?: NotificationTarget;
}

/** A Forgor window is the one in use, also while a web page in it (Slack, Gmail, T3 Code…) has the focus instead of Forgor's own page. */
const forgorInFront = async () => document.hasFocus() || !!(await presence().catch(() => null))?.focused;

/**
 * Shows it on the desktop. macOS only puts it in Notification Center while
 * Forgor is the app in front, so then it's also shown inside the app, unless
 * the user wants macOS's own banners there too (`notificationsInFront`).
 */
async function show(n: DesktopNotification, click: NotificationClick, inApp: InApp = {}): Promise<boolean> {
  const inFront = notifications().hiddenWhileInFront && useUI.getState().settings.notificationsInFront;
  const ok = await notifications().send({ title: n.title, body: n.body }, { inFront, click: JSON.stringify(click) });
  // With an action (a meeting's Join), the notice shows on every system: the desktop
  // notification has no button, so the notice is the only place for it.
  if (!inApp.action && (!ok || inFront || !notifications().hiddenWhileInFront)) return ok;
  if (await forgorInFront()) showNotice(n.title, n.body, inApp.action ? { action: inApp.action, duration: inApp.actionFor } : undefined);
  return ok;
}

/** The in-app notice (shown while Forgor is in front) gets a button, shown `actionFor` ms. Not plugin API. */
interface InApp {
  action?: { label: string; run: () => unknown };
  actionFor?: number;
}

/**
 * Shows one notification now (if its kind is on), and keeps it in the history.
 * `silent`: no Forgor sound, for a source that plays its own (Slack's page
 * does; both at once was one sound too many, and Slack's tells you it's Slack).
 */
export async function notify(source: string, kind: string, n: DesktopNotification & { open?: NotificationTarget }, opts: { silent?: boolean } & InApp = {}): Promise<string | null> {
  if (!isNotificationOn(source, kind)) return null;
  const [id] = await record(source, kind, [n]);
  if ((await show(n, { source, entry: id, open: n.open }, opts)) && !opts.silent) await sound();
  return id;
}

/** Settings → Send a test notification: always, with the chosen sound, and in the history too. False when the system doesn't allow it. */
export async function sendTestNotification(): Promise<boolean> {
  lastSound = 0;
  const test = { title: "Forgor", body: "Notifications work." };
  const [entry] = await record("app", "test", [test]);
  const ok = await show(test, { source: "app", entry });
  if (ok) await sound();
  return ok;
}

/**
 * Notifies about the items it hasn't seen before. The very first call for a
 * kind only remembers them (no flood of everything that's already there),
 * unless `baseline` is false (the caller already filtered on "new since").
 * Items not in `items` stay remembered, so a source may pass only part of
 * its data. More than a few at once become one summary.
 */
export async function notifyNew(
  source: string,
  kind: string,
  items: NotifyItem[],
  options: { baseline?: boolean; summary?: (n: number) => DesktopNotification; quiet?: (item: NotifyItem) => boolean } = {},
): Promise<NotifyItem[]> {
  const key = `notifications.seen.${kind}`;
  const seen = await getPluginValue<string[] | null>(source, key, null);
  // `quiet`: remembered without notifying (e.g. the tickets of an account connected just now).
  const fresh = (seen ? items.filter((i) => !seen.includes(i.id)) : options.baseline === false ? items : []).filter((i) => !options.quiet?.(i));
  const ids = [...(seen ?? []).filter((id) => !items.some((i) => i.id === id)), ...items.map((i) => i.id)].slice(-MAX_SEEN);
  if (!seen || fresh.length) await setPluginValue(source, key, ids);
  if (!fresh.length || !isNotificationOn(source, kind)) return fresh;
  await notifyMany(source, kind, fresh, options);
  return fresh;
}

/**
 * Notifies about all of these now (if the kind is on): each in the history,
 * on the desktop one by one, or one summary when there are more than a few.
 * Returns their history ids in order ([] when the kind is off), so a source
 * can take them out again once they're dealt with (Gmail Forgor).
 */
export async function notifyMany(
  source: string,
  kind: string,
  items: NotifyItem[],
  options: { summary?: (n: number) => DesktopNotification; silent?: boolean } = {},
): Promise<string[]> {
  if (!items.length || !isNotificationOn(source, kind)) return [];
  // Each one in the history, also when the desktop gets one summary.
  const ids = await record(source, kind, items);
  let shown = false;
  if (items.length > MAX_SINGLE) {
    shown = await show(options.summary?.(items.length) ?? { title: `${items.length} new`, body: items.slice(0, MAX_SINGLE).map((i) => i.title).join("\n") }, { source });
  } else {
    for (const [at, i] of items.entries()) shown = (await show(i, { source, entry: ids[at], open: i.open })) || shown;
  }
  if (shown && !options.silent) await sound();
  return ids;
}

const checks = new Set<() => Promise<void>>();

async function run(check: () => Promise<void>) {
  try {
    await check();
  } catch (e) {
    // A check failing (offline, token expired) mustn't toast every few minutes: the pages show those errors.
    console.warn("Notification check failed", e);
  }
}

/** Runs `check` shortly after it's registered and then every `everyMs`; returns how to stop. */
export function pollForNotifications(check: () => Promise<void>, everyMs = 5 * 60_000): () => void {
  checks.add(check);
  const first = setTimeout(() => void run(check), 15_000);
  const timer = setInterval(() => void run(check), everyMs);
  return () => {
    checks.delete(check);
    clearTimeout(first);
    clearInterval(timer);
  };
}

/** Runs every registered check now (tests; a manual "check now"). */
export async function checkNotificationsNow(): Promise<void> {
  for (const c of [...checks]) await run(c);
}
