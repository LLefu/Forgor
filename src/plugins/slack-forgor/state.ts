import { runShortcutById } from "@/app/shortcuts";
import { create } from "zustand";
import { deleteNotifications, loadNotificationHistory, notify, updateNotifications, useNotificationHistory } from "@/app/notifications";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { queryClient } from "@/app/queries";
import { useUI } from "@/app/store";
import { showError, showNotice } from "@/components/Toasts";
import { onSlackEvent, startSlackView, stopSlackView, type SlackUnread, type SlackWaiting } from "@/platform/slackView";
import { pluginView } from "../host";
import type { PluginItem } from "../types";

export const PLUGIN = "slack-forgor";

/** Slack's unread state, read from its page title. */
export const useSlackState = create<{
  title: string;
  /** Unread conversations (bold rows in Slack's sidebar). */
  count: number;
  /** Mentions waiting (thread mentions included). */
  mentions: number;
  /** DMs and group DMs with unread messages. */
  dms: number;
  /** The title starts with "!": a DM or mention is waiting. */
  needsYou: boolean;
  /** Conversations waiting for me: the plugin's items. */
  waiting: SlackWaiting[];
}>(() => ({ title: "", count: 0, mentions: 0, dms: 0, needsYou: false, waiting: [] }));

/** Slack's title: "! Joachim (DM) - Bikkelhart - 1 new item - Slack" ("!" = a DM or mention waits, "*" = other unreads; seen Dec 2026). */
export const titleNeedsYou = (title: string) => title.startsWith("! ");

/** A clicked notification for the Slack tab to hand to Slack's page (taken once). */
export const useSlackNav = create<{ click: { id: string; url: string } | null }>(() => ({ click: null }));
export function takeSlackClick() {
  const { click } = useSlackNav.getState();
  if (click) useSlackNav.setState({ click: null });
  return click;
}

/** History entries open the page with "<id> <path>" (`routeParam` turns that into a click on the one Slack tab). */
export const notificationParam = (id: string, url: string) => `${id} ${url}`;
export function parseNotificationParam(param: string | undefined) {
  if (!param) return null;
  const [id, url = "/client"] = param.split(" ");
  return id ? { id, url } : null;
}

/** Slack's own address of a conversation (also what the Slack tab is pointed at). */
export const conversationPath = (w: Pick<SlackWaiting, "team" | "channel">) => `/client/${w.team}/${w.channel}`;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The waiting conversations as items (All work, other plugins' lists). */
export function toItems(waiting: SlackWaiting[], several: boolean): PluginItem[] {
  return waiting.map((w) => {
    const path = conversationPath(w);
    return {
      id: `${w.team}:${w.channel}`,
      title: w.kind === "threads" ? "Mentions in threads" : w.name,
      // Which workspace, only when there are several.
      key: several && w.teamName ? w.teamName : null,
      status: w.mentions ? plural(w.mentions, "mention") : w.kind === "group" ? "Unread group message" : "Unread message",
      needsMe: true,
      updatedAt: w.latest ? new Date(w.latest).toISOString() : null,
      url: `https://app.slack.com${path}`,
      // The one Slack tab opens it (the page's routeParam, as for notifications).
      open: () => useUI.getState().setView(pluginView(PLUGIN, "main", notificationParam("0", path))),
    };
  });
}

export function slackItems(): Promise<PluginItem[]> {
  const { waiting } = useSlackState.getState();
  return Promise.resolve(toItems(waiting, new Set(waiting.map((w) => w.team)).size > 1));
}

/**
 * A Slack notification in Forgor's history that is still about something
 * unread. Slack only says which conversation a notification is about in its
 * own click handler, so it's matched to one from the unread counts that come
 * right after it, and leaves the history once that conversation is read
 * (in the Slack tab, on the phone, anywhere).
 */
export interface OpenNotification {
  /** The history entry. */
  entry: string;
  /** Slack's page's id for it (clicks). */
  id: string;
  /** When it came in (ms). */
  at: number;
  /** "<team>:<channel>" once matched ("<team>:threads" for thread replies). */
  conv: string | null;
  /** The conversation Slack named in the notification itself ("" when none). */
  hint: string;
}

const convKey = (u: Pick<SlackUnread, "team" | "channel">) => `${u.team}:${u.channel}`;
/** Before this, a notification's message may not be in the counts yet. */
const MATCH_AFTER = 1_000;
/** Nothing unread and not matched yet: read after this (the counts may lag behind the notification). */
const EMPTY_AFTER = 10_000;
/** A message this much older than its notification isn't the one it's about. */
const CLOCK_SLACK = 60_000;

/**
 * Matches notifications to unread conversations and says which were read:
 * a matched one whose conversation is no longer unread, or any (after a
 * moment) once nothing is unread. Unmatched: the conversation Slack named if
 * it's unread, else the one with the newest message since the notification,
 * else unread threads (a reply in a thread doesn't move its channel's latest).
 */
export function settleNotifications(open: OpenNotification[], unread: SlackUnread[], now: number): { open: OpenNotification[]; read: OpenNotification[]; matched: OpenNotification[] } {
  const keys = new Set(unread.map(convKey));
  const kept: OpenNotification[] = [];
  const read: OpenNotification[] = [];
  const matched: OpenNotification[] = [];
  for (const n of open) {
    if (n.conv) {
      (keys.has(n.conv) ? kept : read).push(n);
      continue;
    }
    const age = now - n.at;
    if (!unread.length) {
      (age >= EMPTY_AFTER ? read : kept).push(n);
      continue;
    }
    const pick =
      age < MATCH_AFTER
        ? undefined
        : (unread.find((u) => n.hint && u.channel === n.hint) ??
          unread.filter((u) => u.channel !== "threads" && u.latest >= n.at - CLOCK_SLACK).sort((a, b) => b.latest - a.latest)[0] ??
          unread.find((u) => u.channel === "threads"));
    if (pick) {
      const m = { ...n, conv: convKey(pick) };
      kept.push(m);
      matched.push(m);
    } else kept.push(n);
  }
  return { open: kept, read, matched };
}

/** Slack's address of a matched conversation (threads: Slack's Threads view). */
export const convPath = (conv: string) => {
  const [team, channel] = conv.split(":");
  return `/client/${team}/${channel}`;
};

const OPEN_KEY = "notifications.open";

/**
 * Keeps Forgor's Slack notifications in step with what's unread in Slack:
 * read ones leave the history. Returns what the plugin's events call.
 */
function trackNotifications() {
  let open: OpenNotification[] = [];
  let unread: SlackUnread[] | null = null;
  let stopped = false;
  // Notifications from before (another run, or before this existed) start unmatched.
  const loaded = (async () => {
    const saved = await getPluginValue<OpenNotification[]>(PLUGIN, OPEN_KEY, []);
    await loadNotificationHistory();
    const tracked = new Set(saved.map((n) => n.entry));
    const untracked = useNotificationHistory
      .getState()
      .entries.filter((e) => e.source === PLUGIN && !tracked.has(e.id))
      .map((e) => ({ entry: e.id, id: parseNotificationParam(e.open?.pageParam)?.id ?? "0", at: Date.parse(e.at) || 0, conv: null, hint: "" }));
    open = [...(Array.isArray(saved) ? saved : []), ...untracked];
  })().catch((e) => console.warn("Slack Forgor: couldn't load its notifications", e));

  let busy = Promise.resolve();
  const settle = () =>
    (busy = busy.then(async () => {
      await loaded;
      if (stopped || !unread) return;
      // Ones deleted from the history meanwhile.
      const inHistory = new Set(useNotificationHistory.getState().entries.map((e) => e.id));
      const before = open.filter((n) => inHistory.has(n.entry));
      const pruned = before.length !== open.length;
      const r = settleNotifications(before, unread, Date.now());
      open = r.open;
      if (r.read.length) await deleteNotifications(r.read.map((n) => n.entry));
      // A click now opens the right conversation, also after Slack's page reloaded.
      const byEntry = new Map(r.matched.map((n) => [n.entry, n]));
      if (byEntry.size)
        await updateNotifications([...byEntry.keys()], (e) => {
          const n = byEntry.get(e.id)!;
          return { ...e, open: { ...e.open, page: "main", pageParam: notificationParam(n.id, convPath(n.conv!)) } };
        });
      if (r.read.length || r.matched.length || pruned) await setPluginValue(PLUGIN, OPEN_KEY, open);
    }).catch((e) => console.warn("Slack Forgor: couldn't update its notifications", e)));

  // Notifications waiting for their counts (or for nothing to be unread) are looked at again.
  const timer = setInterval(() => {
    if (open.some((n) => !n.conv)) void settle();
  }, 15_000);

  return {
    added: (n: Omit<OpenNotification, "conv">) =>
      (busy = busy.then(async () => {
        await loaded;
        open = [...open, { ...n, conv: null }];
        await setPluginValue(PLUGIN, OPEN_KEY, open);
      }).catch((e) => console.warn("Slack Forgor: couldn't keep track of a notification", e))),
    unread: (list: SlackUnread[] | null) => {
      unread = list;
      void settle();
    },
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}

/** The plugin's start: Slack loads hidden, its notifications become Forgor's. */
export function startSlack(): () => void {
  let stopped = false;
  let unlisten: (() => void) | null = null;
  const tracked = trackNotifications();
  void onSlackEvent((e) => {
    if (e.kind === "title") useSlackState.setState({ title: e.title, needsYou: titleNeedsYou(e.title) });
    if (e.kind === "unread") {
      useSlackState.setState({ count: e.conversations, mentions: e.mentions, dms: e.dms, waiting: e.waiting ?? [] });
      tracked.unread(e.unread ?? null);
      // Lists of items show it now, not at their next refresh.
      void queryClient.invalidateQueries({ queryKey: ["plugin-items"] });
    }
    // ⌘W and Forgor's other tab keys, pressed inside Slack's page.
    if (e.kind === "shortcut") void runShortcutById(e.id);
    if (e.kind === "download") {
      if (e.failed) showError(new Error(e.name ? `“${e.name}” didn't download.` : "A file didn't download."), "Slack");
      else showNotice("Slack", e.name ? `Saving “${e.name}” to Downloads.` : "Saving the file to Downloads.");
    }
    if (e.kind === "notify") {
      const at = Date.now();
      void notify(PLUGIN, "message", {
        title: e.title || "Slack",
        body: e.body,
        open: { page: "main", pageParam: notificationParam(e.id, e.url) },
      }, { silent: true }) // Slack's page plays its own sound (per your Slack settings)
        .then((entry) => void (entry && tracked.added({ entry, id: e.id, at, hint: e.channel ?? "" })));
    }
  }).then((un) => (stopped ? un() : (unlisten = un)));
  void startSlackView().catch((err) => console.warn("Slack Forgor: couldn't start Slack", err));
  return () => {
    stopped = true;
    tracked.stop();
    useSlackState.setState({ waiting: [] });
    unlisten?.();
    void stopSlackView().catch(() => {});
  };
}
