import { useEffect, useState } from "react";
import { create } from "zustand";
import { X, FileText, ListTodo, Trash2, Settings, Puzzle, LayoutDashboard } from "lucide-react";
import { MAIN_WINDOW, layoutOfWindow, useUI, windowOfGroup, type PageKind, type PluginView, type Tab } from "./store";
import { overlayTitleBar, TABBAR_INSET } from "./titleBar";
import { onAllWindows } from "./allWindows";
import { endTabDrag, outsideEveryWindow, setDropPoint, watchTabDrag } from "./windows";
import { groupIds } from "./layout";
import { useNotes } from "./queries";
import { usePluginTab } from "@/plugins/views";
import { PluginBoundary } from "@/plugins/Boundary";
import { getPlugin } from "@/plugins/registry";
import { pluginIcon } from "@/plugins/host";
import { cn } from "@/lib/utils";
import { useOwnerWindow } from "./windowContext";
import { showError } from "@/components/Toasts";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/menu";
import { ItemMenuItems, noteItem } from "@/features/explorer/ItemMenu";
import { WindowMenuItems } from "./windowMenu";

/** Labels and icons of the app's own pages (also the work log's names for them). */
export const PAGE_TABS: Record<PageKind, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
  all: { label: "Todos", icon: ListTodo },
  trash: { label: "Trash", icon: Trash2 },
  settings: { label: "Settings", icon: Settings },
  plugins: { label: "Plugins", icon: Puzzle },
  overview: { label: "Overview", icon: LayoutDashboard },
};

type TabButtonProps = Parameters<typeof TabButton>[0];

/**
 * A plugin page's tab: its label comes from the plugin (keyed per page, so its
 * hooks stay the same); its icon is always the plugin's own (Settings →
 * Appearance → Plugin icons), whatever the page, so a tab keeps its icon while
 * it moves between a plugin's pages.
 */
function PluginTabLabel(props: TabButtonProps & { tab: { view: PluginView } }) {
  const { label, live } = usePluginTab(props.tab.view);
  return <TabButton {...props} label={{ label, icon: pluginIcon(props.tab.view.plugin), live }} />;
}

/** The label comes from the plugin: if its code throws, the tab stands in with the plugin's name and the plugin is switched off. */
function PluginTabButton(props: TabButtonProps & { tab: { view: PluginView } }) {
  const plugin = getPlugin(props.tab.view.plugin);
  const fallback = <TabButton {...props} label={{ label: plugin?.name ?? "Plugin", icon: plugin ? pluginIcon(plugin.id) : Puzzle }} />;
  return (
    <PluginBoundary id={plugin?.builtIn ? undefined : props.tab.view.plugin} plugin={plugin?.name ?? props.tab.view.plugin} quiet fallback={fallback}>
      <PluginTabLabel {...props} />
    </PluginBoundary>
  );
}

/** The tab being dragged (from any split view's bar), so every bar and group can take it. */
export const useTabDrag = create<{ tabId: string | null }>(() => ({ tabId: null }));
const endDrag = () => useTabDrag.setState({ tabId: null });

/** Clears the drag when it ends anywhere (the dragged tab may have unmounted, so its own dragend never comes). */
export function useTabDragCleanup() {
  const dragging = useTabDrag((s) => !!s.tabId);
  useEffect(() => {
    if (!dragging) return;
    // Every window: a tab can be dragged between them.
    // A mouse press can't happen during a drag: a drag whose end got lost (its tab moved
    // to a window of its own, or its window closed) would otherwise leave every split
    // view's drop overlay up, and no window could be clicked until the next tab drag.
    const stops = [onAllWindows("dragend", endDrag, true), onAllWindows("drop", endDrag), onAllWindows("mousedown", endDrag, true)];
    return () => stops.forEach((stop) => stop());
  }, [dragging]);
}

/**
 * A split view's tabs. Drag to reorder or to another split view's bar (or onto
 * its page, see Workspace.tsx), middle-click or × to close, right-click for the
 * same menu as in the explorer.
 */
export function TabBar({ groupId }: { groupId: string }) {
  const tabs = useUI((s) => s.groups.find((g) => g.id === groupId)?.tabs ?? NO_TABS);
  const moveTab = useUI((s) => s.moveTab);
  const dragging = useTabDrag((s) => s.tabId);
  const [dropAt, setDropAt] = useState<number | null>(null);
  useEffect(() => {
    if (!dragging) setDropAt(null);
  }, [dragging]);

  // macOS: the window buttons float over the top-left of an extra window (no sidebar there).
  const owner = useOwnerWindow().id;
  const underButtons = useUI((s) => overlayTitleBar && owner !== MAIN_WINDOW && groupIds(layoutOfWindow(s, owner))[0] === groupId);

  const drop = (e: React.DragEvent<HTMLElement>) => {
    // The place comes from where it was let go, not from the last dragover: WebKit's
    // dragleave between windows has no relatedTarget, which cleared it, so a tab from
    // another window only landed when dropped right on a tab.
    const at = dropIndex(e.currentTarget, e.clientX);
    if (dragging) {
      const from = tabs.findIndex((t) => t.id === dragging);
      // Within this bar, the tab's own old place doesn't count.
      moveTab(dragging, from >= 0 && at > from ? at - 1 : at, groupId);
    }
    endDrag();
    setDropAt(null);
  };

  return (
    <div
      className={cn("flex h-9 shrink-0 items-center gap-0.5 overflow-x-auto border-b px-1 [scrollbar-width:none]", underButtons && TABBAR_INSET)}
      role="tablist"
      data-window-drag
      data-testid="tabbar"
      onDragOver={(e) => {
        if (!dragging) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        // Tabs handle their own dragover; anywhere else in the bar means "move to the end".
        setDropAt(tabs.length);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        drop(e);
      }}
    >
      {tabs.map((tab, i) => {
        const props = {
          tab,
          groupId,
          index: i,
          dragging: dragging === tab.id,
          dropBefore: dropAt === i && !!dragging,
          dropAfter: dropAt === tabs.length && i === tabs.length - 1 && !!dragging,
          onDragStart: () => {
            useTabDrag.setState({ tabId: tab.id });
            watchTabDrag(tab.id, endDrag);
          },
          onDragEnd: (e: React.DragEvent) => {
            endDrag();
            setDropAt(null);
            // Let go outside every window (nothing took it): the tab gets a window of its own, like VS Code.
            // On macOS that already happened when the button went up (watchTabDrag).
            if (endTabDrag(tab.id) || e.dataTransfer.dropEffect !== "none") return;
            const { screenX, screenY } = e;
            void outsideEveryWindow(screenX, screenY).then((outside) => {
              if (!outside || !useUI.getState().tabs.some((t) => t.id === tab.id)) return;
              setDropPoint({ screenX, screenY });
              useUI.getState().moveTabToNewWindow(tab.id, { atCursor: true });
              endDrag();
            });
          },
          onDragOverTab: (before: boolean) => setDropAt(before ? i : i + 1),
        };
        const view = tab.view;
        return view.kind === "plugin" ? (
          <PluginTabButton key={`${tab.id}:${view.plugin}/${view.page}`} {...props} tab={{ ...tab, view }} />
        ) : (
          <TabButton key={tab.id} {...props} />
        );
      })}
      <div className="h-full min-w-4 flex-1" />
    </div>
  );
}

const NO_TABS: Tab[] = [];

/** Where a tab let go at `x` goes in a bar: before the first tab whose middle is right of it, else at the end. */
function dropIndex(bar: HTMLElement, x: number): number {
  const tabs = [...bar.querySelectorAll<HTMLElement>('[data-testid="tab"]')];
  const i = tabs.findIndex((t) => {
    const r = t.getBoundingClientRect();
    return x < r.left + r.width / 2;
  });
  return i < 0 ? tabs.length : i;
}

function TabButton({
  tab,
  groupId,
  index,
  dragging,
  dropBefore,
  dropAfter,
  onDragStart,
  onDragEnd,
  onDragOverTab,
  label,
}: {
  tab: Tab;
  groupId: string;
  index: number;
  dragging: boolean;
  dropBefore: boolean;
  dropAfter: boolean;
  onDragStart: () => void;
  onDragEnd: (e: React.DragEvent) => void;
  onDragOverTab: (before: boolean) => void;
  /** Set for a plugin page (see PluginTabButton). */
  label?: { label: string; icon: React.ComponentType<{ className?: string }>; live?: boolean };
}) {
  const active = useUI((s) => s.groups.find((g) => g.id === groupId)?.activeTab === tab.id);
  // Split views: the focused one's shown tab is filled, the others' only outlined.
  const focused = useUI((s) => s.activeGroup === groupId);
  const split = useUI((s) => s.groups.length > 1);
  const activateTab = useUI((s) => s.activateTab);
  const closeTab = useUI((s) => s.closeTab);
  const closeOtherTabs = useUI((s) => s.closeOtherTabs);
  const closeAllTabs = useUI((s) => s.closeAllTabs);
  const splitTab = useUI((s) => s.splitTab);
  const pinTab = useUI((s) => s.pinTab);
  const count = useUI((s) => s.groups.find((g) => g.id === groupId)?.tabs.length ?? 0);
  const windowId = useUI((s) => windowOfGroup(s.windows, groupId));
  const { data: notes = [] } = useNotes();

  const note = tab.view.kind === "note" ? notes.find((n) => n.id === (tab.view as { id: string }).id) : null;
  const pageMenu = tab.view.kind === "plugin" ? (getPlugin(tab.view.plugin)?.pages?.[tab.view.page]?.tabMenu ?? []) : [];
  const page = label ?? (tab.view.kind !== "note" && tab.view.kind !== "plugin" ? PAGE_TABS[tab.view.kind] : null);
  const title = page ? page.label : (note?.title ?? "Missing note");
  const Icon = page ? page.icon : FileText;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="tab"
          aria-selected={active}
          draggable
          title={note ? note.path : title}
          onClick={() => activateTab(tab.id)}
          onDoubleClick={() => pinTab(tab.id)}
          onMouseDown={(e) => e.button === 1 && e.preventDefault() /* no autoscroll */}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              closeTab(tab.id);
            }
          }}
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "move";
            // Not text/plain: dropped in an editor, that would type the title.
            e.dataTransfer.setData("application/x-forgor-tab", tab.id);
            onDragStart();
          }}
          onDragEnd={onDragEnd}
          onDragOver={(e) => {
            if (!useTabDrag.getState().tabId) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = "move";
            const r = e.currentTarget.getBoundingClientRect();
            onDragOverTab(e.clientX < r.left + r.width / 2);
          }}
          className={cn(
            "group relative flex h-[26px] min-w-0 max-w-52 shrink-0 cursor-pointer select-none items-center gap-1.5 rounded-md pl-2.5 pr-1 text-[12.5px] font-medium",
            active
              ? focused || !split
                ? "bg-accent text-foreground"
                : "text-foreground ring-1 ring-inset ring-border"
              : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
            dragging && "opacity-40",
            // Highlighted while something's live there (the Meet tab during a call).
            label?.live && "bg-emerald-500/12 text-foreground ring-1 ring-inset ring-emerald-500/35",
          )}
          data-testid="tab"
          data-live={label?.live || undefined}
          data-title={title}
          data-index={index}
          data-preview={tab.preview || undefined}
        >
          {dropBefore && <span className="absolute inset-y-0.5 -left-[2px] w-0.5 rounded bg-ring" />}
          {dropAfter && <span className="absolute inset-y-0.5 -right-[2px] w-0.5 rounded bg-ring" />}
          <Icon className="size-3.5 shrink-0" />
          {label?.live && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" />}
          <span className={cn("truncate", tab.preview && "italic")}>{title}</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              closeTab(tab.id);
            }}
            aria-label={`Close ${title}`}
            className={cn(
              "ml-0.5 flex size-5 shrink-0 items-center justify-center rounded-sm hover:bg-muted-foreground/15",
              active ? "opacity-70 hover:opacity-100" : "opacity-0 group-hover:opacity-70",
            )}
            data-testid="tab-close"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={(e) => e.preventDefault()}>
        <ContextMenuItem onSelect={() => closeTab(tab.id)}>Close</ContextMenuItem>
        {tab.preview && <ContextMenuItem onSelect={() => pinTab(tab.id)}>Keep open</ContextMenuItem>}
        <ContextMenuItem disabled={count < 2} onSelect={() => closeOtherTabs(tab.id)}>
          Close other tabs
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => closeAllTabs(groupId)}>Close all</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={count < 2} onSelect={() => splitTab(tab.id, groupId, "right")} data-testid="tab-split-right">
          Split right
        </ContextMenuItem>
        <ContextMenuItem disabled={count < 2} onSelect={() => splitTab(tab.id, groupId, "bottom")} data-testid="tab-split-down">
          Split down
        </ContextMenuItem>
        <ContextMenuSeparator />
        <WindowMenuItems
          current={windowId}
          newDisabled={windowId !== MAIN_WINDOW && count < 2}
          onNew={() => useUI.getState().moveTabToNewWindow(tab.id)}
          onPick={(w) => useUI.getState().moveTabToWindow(tab.id, w)}
          testId="tab"
        />
        {note && (
          <>
            <ContextMenuSeparator />
            <ItemMenuItems item={noteItem(note)} showReveal />
          </>
        )}
        {pageMenu.length > 0 && (
          <>
            <ContextMenuSeparator />
            {pageMenu.map((item) => (
              <ContextMenuItem key={item.label} onSelect={() => void Promise.resolve().then(item.run).catch((e) => showError(e, item.label))}>
                {item.label}
              </ContextMenuItem>
            ))}
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
