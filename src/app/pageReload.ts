import { getPlugin } from "@/plugins/registry";
import { tabMenuOf } from "@/plugins/types";
import { showError } from "@/components/Toasts";
import { allDocuments } from "./allWindows";
import { useUI } from "./store";

/**
 * ⌘R (shortcut `reload-page`): the reload/refresh button of the page in front
 * (the focused split view), marked `data-page-refresh`. Pages that are a site
 * (Slack, Gmail, Calendar) have no button: their tab menu's item with
 * `reload: true` instead. Browser tabs take ⌘R themselves.
 */
export function reloadPage(): void {
  const ui = useUI.getState();
  const group = ui.activeGroup;
  for (const doc of allDocuments()) {
    const button = doc.querySelector<HTMLElement>(`[data-testid="group"][data-group-id="${CSS.escape(group)}"] [data-page-refresh]`);
    if (!button) continue;
    if (!button.matches(":disabled")) button.click();
    return;
  }
  const view = ui.view;
  if (view?.kind !== "plugin") return;
  const item = tabMenuOf(getPlugin(view.plugin)?.pages?.[view.page], view.param).find((i) => i.reload);
  if (item) void Promise.resolve(item.run()).catch((e) => showError(e, item.label));
}
