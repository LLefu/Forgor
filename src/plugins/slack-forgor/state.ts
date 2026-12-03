import { create } from "zustand";
import { notify } from "@/app/notifications";
import { queryClient } from "@/app/queries";
import { useUI } from "@/app/store";
import { showError, showNotice } from "@/components/Toasts";
import { onSlackEvent, startSlackView, stopSlackView, type SlackWaiting } from "@/platform/slackView";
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

/** The plugin's start: Slack loads hidden, its notifications become Forgor's. */
export function startSlack(): () => void {
  let stopped = false;
  let unlisten: (() => void) | null = null;
  void onSlackEvent((e) => {
    if (e.kind === "title") useSlackState.setState({ title: e.title, needsYou: titleNeedsYou(e.title) });
    if (e.kind === "unread") {
      useSlackState.setState({ count: e.conversations, mentions: e.mentions, dms: e.dms, waiting: e.waiting ?? [] });
      // Lists of items show it now, not at their next refresh.
      void queryClient.invalidateQueries({ queryKey: ["plugin-items"] });
    }
    if (e.kind === "download") {
      if (e.failed) showError(new Error(e.name ? `“${e.name}” didn't download.` : "A file didn't download."), "Slack");
      else showNotice("Slack", e.name ? `Saving “${e.name}” to Downloads.` : "Saving the file to Downloads.");
    }
    if (e.kind === "notify")
      void notify(PLUGIN, "message", {
        title: e.title || "Slack",
        body: e.body,
        open: { page: "main", pageParam: notificationParam(e.id, e.url) },
      }, { silent: true }); // Slack's page plays its own sound (per your Slack settings)
  }).then((un) => (stopped ? un() : (unlisten = un)));
  void startSlackView().catch((err) => console.warn("Slack Forgor: couldn't start Slack", err));
  return () => {
    stopped = true;
    useSlackState.setState({ waiting: [] });
    unlisten?.();
    void stopSlackView().catch(() => {});
  };
}
