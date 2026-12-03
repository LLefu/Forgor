import { create } from "zustand";
import { notify } from "@/app/notifications";
import { showError, showNotice } from "@/components/Toasts";
import { onSlackEvent, startSlackView, stopSlackView } from "@/platform/slackView";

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
}>(() => ({ title: "", count: 0, mentions: 0, dms: 0, needsYou: false }));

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

/** The plugin's start: Slack loads hidden, its notifications become Forgor's. */
export function startSlack(): () => void {
  let stopped = false;
  let unlisten: (() => void) | null = null;
  void onSlackEvent((e) => {
    if (e.kind === "title") useSlackState.setState({ title: e.title, needsYou: titleNeedsYou(e.title) });
    if (e.kind === "unread") useSlackState.setState({ count: e.conversations, mentions: e.mentions, dms: e.dms });
    if (e.kind === "download") {
      if (e.failed) showError(new Error(e.name ? `“${e.name}” didn't download.` : "A file didn't download."), "Slack");
      else showNotice("Slack", e.name ? `Saving “${e.name}” to Downloads.` : "Saving the file to Downloads.");
    }
    if (e.kind === "notify")
      void notify(PLUGIN, "message", {
        title: e.title || "Slack",
        body: e.body,
        open: { page: "main", pageParam: notificationParam(e.id, e.url) },
      });
  }).then((un) => (stopped ? un() : (unlisten = un)));
  void startSlackView().catch((err) => console.warn("Slack Forgor: couldn't start Slack", err));
  return () => {
    stopped = true;
    unlisten?.();
    void stopSlackView().catch(() => {});
  };
}
