import { bundleOf, useUI } from "./store";

/**
 * Puts a tab that was just opened right after `anchorId`, in the anchor's
 * split view and tab group (the + after a browser tab, a link middle-clicked
 * in a tab). `background`: the anchor stays the tab shown.
 */
export function placeTabAfter(madeId: string, anchorId: string, opts?: { background?: boolean }): void {
  const ui = useUI.getState();
  const group = ui.groups.find((g) => g.tabs.some((t) => t.id === anchorId));
  const anchor = group?.tabs.find((t) => t.id === anchorId);
  const made = ui.tabs.find((t) => t.id === madeId);
  if (!group || !anchor || !made || madeId === anchorId) return;
  const at = group.tabs.findIndex((t) => t.id === anchorId);
  if (group.tabs[at + 1]?.id !== madeId || bundleOf(made) !== bundleOf(anchor)) {
    const rest = group.tabs.filter((t) => t.id !== madeId);
    ui.moveTabs([madeId], rest.findIndex((t) => t.id === anchorId) + 1, group.id, { bundle: bundleOf(anchor) });
  }
  if (opts?.background) useUI.getState().activateTab(anchorId);
}

/** Runs `open` and returns the tab it opened, if it opened one. */
export function tabOpenedBy(open: () => void): string | null {
  const before = new Set(useUI.getState().tabs.map((t) => t.id));
  open();
  return useUI.getState().tabs.find((t) => !before.has(t.id))?.id ?? null;
}
