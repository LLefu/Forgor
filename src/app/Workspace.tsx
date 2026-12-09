import { memo, useEffect, useRef, useState } from "react";
import { useScrollMemory } from "./scrollMemory";
import { MAIN_WINDOW, layoutOfWindow, useUI, type View } from "./store";
import { useNotes } from "./queries";
import { heldOffBar } from "./dragFloat";
import { dropSide, type DropSide, type Layout } from "./layout";
import { TabBar, endTabDragState, useTabDrag, useTabDragCleanup } from "./TabBar";
import { OverviewPage } from "@/features/overview/OverviewPage";
import { NothingOpen } from "./NothingOpen";
import { cn } from "@/lib/utils";
import type { Platform } from "@/platform/types";
import { AllTasks } from "@/features/todos/AllTasks";
import { NoteView } from "@/features/editor/NoteView";
import { TrashView } from "@/features/history/TrashView";
import { SettingsView } from "@/features/settings/SettingsView";
import { PluginPageView } from "@/plugins/views";
import { PluginsPage } from "@/features/plugins/PluginsPage";

/**
 * The main area: split views side by side or above each other (layout.ts),
 * each with its own tabs. Drag a tab onto another split view's page to move it
 * there (middle) or split it (edges); drag the lines between them to resize.
 * New tabs open in the split view last clicked or typed in.
 */
export function Workspace({ platform, windowId }: { platform: Platform; windowId: string }) {
  const layout = useUI((s) => layoutOfWindow(s, windowId));
  return (
    <div className="panel-card flex min-h-0 overflow-hidden min-w-0 flex-1" data-testid="workspace">
      {windowId === MAIN_WINDOW && <MainWindowWork />}
      <LayoutNode node={layout} platform={platform} />
    </div>
  );
}

/** Once for the app (the main window's workspace): drag cleanup and pruning restored tabs. */
function MainWindowWork() {
  useTabDragCleanup();
  usePruneMissingNotes();
  return null;
}

/** Tabs are restored from the last session; drop the ones whose note is gone (once, at startup). */
function usePruneMissingNotes() {
  const { data: notes, isFetched } = useNotes();
  const pruned = useRef(false);
  useEffect(() => {
    if (!isFetched || !notes || pruned.current) return;
    pruned.current = true;
    const ids = new Set(notes.map((n) => n.id));
    for (const t of useUI.getState().tabs) if (t.view.kind === "note" && !ids.has(t.view.id)) useUI.getState().closeTab(t.id);
    useUI.setState({ closedTabs: [] }); // not something to reopen
  }, [isFetched, notes]);
}

function LayoutNode({ node, platform }: { node: Layout; platform: Platform }) {
  if (node.kind === "group") return <Group id={node.id} platform={platform} />;
  return <Split node={node} platform={platform} />;
}

/** Smallest share a split view can be resized to. */
const MIN_SIZE = 0.1;

function Split({ node, platform }: { node: Extract<Layout, { kind: "split" }>; platform: Platform }) {
  const box = useRef<HTMLDivElement>(null);
  const row = node.dir === "row";

  const startResize = (i: number, e: React.PointerEvent) => {
    const el = box.current;
    if (!el) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();
    const total = row ? rect.width : rect.height;
    const start = row ? e.clientX : e.clientY;
    const sizes = [...node.sizes];
    const pair = sizes[i] + sizes[i + 1];
    let frame = 0;
    const move = (ev: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const delta = ((row ? ev.clientX : ev.clientY) - start) / total;
        const a = Math.min(Math.max(sizes[i] + delta, MIN_SIZE), pair - MIN_SIZE);
        const next = [...sizes];
        next[i] = a;
        next[i + 1] = pair - a;
        useUI.getState().resizeSplit(node.id, next);
      });
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  return (
    <div ref={box} className={cn("flex min-h-0 min-w-0 flex-1", row ? "flex-row" : "flex-col")} data-testid="split" data-dir={node.dir}>
      {node.children.map((child, i) => (
        <div key={child.id} className="contents">
          {i > 0 && (
            <div
              role="separator"
              aria-orientation={row ? "vertical" : "horizontal"}
              onPointerDown={(e) => startResize(i - 1, e)}
              onDoubleClick={() => useUI.getState().resizeSplit(node.id, node.sizes.map(() => 1))}
              className={cn(
                "relative z-10 shrink-0 bg-border",
                // 1px line, with a wider invisible grip around it.
                row ? "w-px cursor-col-resize before:absolute before:inset-y-0 before:-left-1 before:-right-1" : "h-px cursor-row-resize before:absolute before:inset-x-0 before:-top-1 before:-bottom-1",
                "before:content-[''] hover:bg-ring",
              )}
              data-testid="split-handle"
            />
          )}
          <div className="flex min-h-0 min-w-0" style={{ flex: `${node.sizes[i]} 1 0` }}>
            <LayoutNode node={child} platform={platform} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Group({ id, platform }: { id: string; platform: Platform }) {
  const view = useUI((s) => {
    const g = s.groups.find((x) => x.id === id);
    return g?.tabs.find((t) => t.id === g.activeTab)?.view ?? null;
  });
  const tabId = useUI((s) => s.groups.find((x) => x.id === id)?.activeTab ?? null);
  const main = useRef<HTMLElement>(null);
  useScrollMemory(main, view ? tabId : null);
  const focused = useUI((s) => s.activeGroup === id);
  const dragging = useTabDrag((s) => !!s.tabId);
  // A click or focus anywhere in it makes it the split view new tabs open in.
  const focus = () => !focused && useUI.getState().focusGroup(id);
  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      onPointerDownCapture={focus}
      onFocusCapture={focus}
      data-testid="group"
      data-group-id={id}
      data-active={focused}
    >
      <TabBar groupId={id} />
      <div className="relative min-h-0 flex-1">
        <main ref={main} className="h-full overflow-y-auto" data-testid="main">
          <MainView view={view} platform={platform} />
        </main>
        {dragging && <DropZones groupId={id} />}
      </div>
    </section>
  );
}

const ZONE: Record<DropSide, string> = {
  center: "inset-0",
  left: "inset-y-0 left-0 w-1/2",
  right: "inset-y-0 right-0 w-1/2",
  top: "inset-x-0 top-0 h-1/2",
  bottom: "inset-x-0 bottom-0 h-1/2",
};

/**
 * Over a split view's page while a tab is dragged: the middle moves the tab
 * into this split view, an edge splits it. Covers the page, so the editor
 * underneath never sees the drag.
 */
function DropZones({ groupId }: { groupId: string }) {
  const [side, setSide] = useState<DropSide | null>(null);
  return (
    <div
      className="absolute inset-0 z-30"
      // T3 Code's page (a webview drawn on top of everything) hides while this is there.
      data-drop-overlay
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        // Just under the tab bar the tab is still held by it: no zone yet.
        const next = heldOffBar() ? null : dropSide(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
        if (next !== side) setSide(next);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSide(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        const { tabIds, collapsed } = useTabDrag.getState();
        endTabDragState();
        if (!tabIds.length || !side) return;
        const ui = useUI.getState();
        if (side === "center") {
          const group = ui.groups.find((g) => g.id === groupId);
          if (group && !group.tabs.some((t) => tabIds.includes(t.id))) ui.moveTabs(tabIds, group.tabs.length, groupId, { collapsed });
        } else ui.splitTabs(tabIds, groupId, side);
      }}
      data-testid="drop-zones"
    >
      {side && <div className={cn("pointer-events-none absolute rounded-sm bg-primary/15 ring-2 ring-inset ring-primary/50 transition-all", ZONE[side])} data-testid="drop-zone" data-side={side} />}
    </div>
  );
}

/** One view's page (memoized, so resizing or focusing another split view doesn't redraw it). */
const MainView = memo(function MainView({ view, platform }: { view: View | null; platform: Platform }) {
  if (!view) return <NothingOpen />;
  switch (view.kind) {
    case "all":
      return <AllTasks />;
    case "plugins":
      return <PluginsPage />;
    case "plugin":
      return <PluginPageView key={`${view.plugin}/${view.page}/${view.param ?? ""}`} view={view} />;
    case "trash":
      return <TrashView />;
    case "overview":
      return <OverviewPage />;
    case "settings":
      return <SettingsView platform={platform} />;
    case "note":
      return <NoteView key={view.id} id={view.id} />;
  }
});
