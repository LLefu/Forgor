import { useShallow } from "zustand/react/shallow";
import { MAIN_WINDOW, sameView, useUI, windowOfGroup, type View } from "./store";
import { ContextMenuItem, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@/components/ui/menu";

/** Forgor's windows as menu choices: "Main window", then "Window 2", "Window 3"… in the order they were opened. */
export function useWindowChoices(): { id: string; label: string }[] {
  const ids = useUI(useShallow((s) => s.windows.map((w) => w.id)));
  return [{ id: MAIN_WINDOW, label: "Main window" }, ...ids.map((id, i) => ({ id, label: `Window ${i + 2}` }))];
}

/** The window a view's tab is in, null when it isn't open anywhere. */
export function useWindowOfView(target: View): string | null {
  return useUI((s) => {
    const group = s.groups.find((g) => g.tabs.some((t) => sameView(t.view, target)));
    return group ? windowOfGroup(s.windows, group.id) : null;
  });
}

/** The window items for a view: open it in a new window or another one (moving its tab when it's open). */
export function ViewWindowMenuItems({ target, testId }: { target: View; testId: string }) {
  const current = useWindowOfView(target);
  return <WindowMenuItems current={current} onNew={() => useUI.getState().openViewInWindow(target, null)} onPick={(w) => useUI.getState().openViewInWindow(target, w)} testId={testId} />;
}

/**
 * "Move to new window" and "Move to window ▸" (the other open windows), for a
 * tab's menu and a sidebar item's. `current` is the window the thing is in
 * now (left out of the list), null when it isn't open anywhere yet.
 */
export function WindowMenuItems({ current, onNew, onPick, newDisabled, testId }: { current: string | null; onNew: () => void; onPick: (windowId: string) => void; newDisabled?: boolean; testId: string }) {
  const others = useWindowChoices().filter((w) => w.id !== current);
  return (
    <>
      <ContextMenuItem disabled={newDisabled} onSelect={onNew} data-testid={`${testId}-new-window`}>
        {current === null ? "Open in new window" : "Move to new window"}
      </ContextMenuItem>
      {others.length > 0 && (
        <ContextMenuSub>
          <ContextMenuSubTrigger data-testid={`${testId}-move-window`}>{current === null ? "Open in window" : "Move to window"}</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {others.map((w) => (
              <ContextMenuItem key={w.id} onSelect={() => onPick(w.id)} data-testid={`${testId}-window-${w.id === MAIN_WINDOW ? "main" : w.label.split(" ")[1]}`}>
                {w.label}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
      )}
    </>
  );
}
