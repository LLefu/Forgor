import { useEffect } from "react";
import { reveal, useUI, windowOfGroup } from "@/app/store";
import { loadNotificationHistory, markNotificationsRead, useNotificationHistory, type NotificationClick, type NotificationTarget } from "@/app/notifications";
import { onNotificationClick, takeNotificationClicks } from "@/platform/notifications";
import { showError } from "@/components/Toasts";
import { getPlugin } from "@/plugins/registry";
import { resolveTarget, type TargetHost } from "./group";

export const host = (source: string): TargetHost => {
  const plugin = getPlugin(source);
  return { hasPanel: (n) => !!plugin?.panels?.[n], hasPage: (n) => !!plugin?.pages?.[n] };
};

/** Opens what a notification is about: its source's page (in a preview tab) and/or panel. */
export function openTarget(source: string, t: NotificationTarget) {
  const ui = useUI.getState();
  if (t.page) ui.setView({ kind: "plugin", plugin: source, page: t.page, ...(t.pageParam ? { param: t.pageParam } : {}) }, { preview: true });
  if (t.panel && t.panelParam) ui.openPluginPanel({ plugin: source, panel: t.panel, param: t.panelParam, fromFolder: null });
}

/** A click on a desktop notification: the same as clicking it in the list; a summary of several opens the list. */
async function openClicked(text: string) {
  const click = JSON.parse(text) as NotificationClick;
  if (!click.entry) {
    const ui = useUI.getState();
    if (ui.listPanel !== "notifications" || ui.panelWindow !== ui.currentWindow) ui.toggleListPanel("notifications");
    return reveal(useUI.getState().panelWindow);
  }
  await loadNotificationHistory();
  // The history knows best (a source may have learned better where it opens); it may be gone from there (read in Slack).
  const entry = useNotificationHistory.getState().entries.find((e) => e.id === click.entry);
  const target = resolveTarget(entry?.open ?? click.open, host(click.source));
  if (target) {
    openTarget(click.source, target);
    const ui = useUI.getState();
    reveal(target.page ? windowOfGroup(ui.windows, ui.activeGroup) : ui.panelWindow);
  }
  await markNotificationsRead([click.entry]);
}

/** Main window: opens what clicked desktop notifications are about (macOS, Rust `notify.rs`). */
export function useNotificationClicks(): void {
  useEffect(() => {
    let busy = Promise.resolve();
    const take = () => {
      busy = busy
        .then(async () => {
          for (const text of await takeNotificationClicks()) await openClicked(text);
        })
        .catch((e) => showError(e, "Couldn't open the notification"));
    };
    const stop = onNotificationClick(take);
    take();
    return stop;
  }, []);
}
