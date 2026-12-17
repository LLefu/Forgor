import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { X, FileText, ListTodo, Trash2, Settings, Puzzle, LayoutDashboard, ChevronLeft, Plus, Volume2, VolumeX, Pin } from "lucide-react";
import { STICK, dropFloat, holdFloat, liftTab, offBar, registerBar } from "./dragFloat";
import { MAIN_WINDOW, PINNED, bundleOf, layoutOfWindow, ownBundle, useUI, windowOfGroup, type PageKind, type PluginView, type Tab } from "./store";
import { NEW_BUNDLE, PULL, planBundleDrop, planTabDrop, samePlan, type DropItem, type DropPlan } from "./tabGroups";
import { useFlip } from "./flip";
import { placeTabAfter, tabOpenedBy } from "./tabPlace";
import { overlayTitleBar, TABBAR_INSET } from "./titleBar";
import { onAllWindows } from "./allWindows";
import { endTabDrag, outsideEveryWindow, setDropPoint, watchTabDrag } from "./windows";
import { groupIds } from "./layout";
import { useNoteTitles } from "./queries";
import { usePluginTab } from "@/plugins/views";
import { PluginBoundary } from "@/plugins/Boundary";
import { getPlugin } from "@/plugins/registry";
import { tabMenuOf, type TabSound } from "@/plugins/types";
import { pluginIcon } from "@/plugins/host";
import { cn } from "@/lib/utils";
import { useOwnerWindow } from "./windowContext";
import { showError } from "@/components/Toasts";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/menu";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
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

/**
 * A plugin page's tab: its label comes from the plugin (keyed per page, so its
 * hooks stay the same); its icon is always the plugin's own (Settings →
 * Appearance → Plugin icons), whatever the page, so a tab keeps its icon while
 * it moves between a plugin's pages.
 */
function PluginTabLabel(props: TabButtonProps & { tab: { view: PluginView } }) {
  const { label, live, image, sound } = usePluginTab(props.tab.view);
  return <TabButton {...props} label={{ label, icon: pluginIcon(props.tab.view.plugin), live, image, sound }} />;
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

/** What's being dragged: one tab, or a whole tab group (`bundle`). `tabId` null = nothing. */
export interface TabDrag {
  /** The tab grabbed (a group: its first tab). */
  tabId: string | null;
  tabIds: string[];
  /** The split view it came from. */
  from: string | null;
  /** Its own tab group while that has other tabs: it's held at the group's edge before it lets go. */
  home: string | null;
  /** A whole tab group dragged (by its handle or folded icon). */
  bundle: string | null;
  /** That group was folded (it stays folded where it's dropped). */
  collapsed: boolean;
  /** How wide the gap it leaves where it would land is. */
  width: number;
  /** Pulled far enough out of its own group (planTabDrop). */
  escaped: boolean;
  /** Where the dragged tab was in the bar when picked up (its group's span until the gap shows). */
  slot?: { left: number; right: number };
}
const NO_DRAG: TabDrag = { tabId: null, tabIds: [], from: null, home: null, bundle: null, collapsed: false, width: 0, escaped: false };

/** The tab being dragged (from any split view's bar), so every bar and group can take it. */
export const useTabDrag = create<TabDrag>(() => NO_DRAG);
export const endTabDragState = () => {
  useTabDrag.setState(NO_DRAG);
  dropFloat();
};

function startTabDrag(drag: Omit<TabDrag, "tabId" | "escaped">) {
  useTabDrag.setState({ ...drag, tabId: drag.tabIds[0] ?? null, escaped: false });
  watchTabDrag(drag.tabIds, endTabDragState);
}

/** A drag that ended: let go outside every window (nothing took it), the tabs get a window of their own, like VS Code. */
function finishTabDrag(e: React.DragEvent) {
  const ids = useTabDrag.getState().tabIds;
  endTabDragState();
  // On macOS that already happened when the button went up (watchTabDrag).
  if (!ids.length || endTabDrag(ids) || e.dataTransfer.dropEffect !== "none") return;
  const { screenX, screenY } = e;
  void outsideEveryWindow(screenX, screenY).then((outside) => {
    if (!outside || !useUI.getState().tabs.some((t) => ids.includes(t.id))) return;
    setDropPoint({ screenX, screenY });
    useUI.getState().moveTabsToNewWindow(ids, { atCursor: true });
  });
}

/** Clears the drag when it ends anywhere (the dragged tab may have unmounted, so its own dragend never comes). */
export function useTabDragCleanup() {
  const dragging = useTabDrag((s) => !!s.tabId);
  useEffect(() => {
    if (!dragging) return;
    // Every window: a tab can be dragged between them.
    // A mouse press can't happen during a drag: a drag whose end got lost (its tab moved
    // to a window of its own, or its window closed) would otherwise leave every split
    // view's drop overlay up, and no window could be clicked until the next tab drag.
    const stops = [onAllWindows("dragend", endTabDragState, true), onAllWindows("drop", endTabDragState), onAllWindows("mousedown", endTabDragState, true)];
    return () => stops.forEach((stop) => stop());
  }, [dragging]);
}

/**
 * Where an element is laid out, without the transform it's drawn with (sliding
 * into place, popping in, a stretched gap's shift): planning from where things
 * are drawn mid-animation made the gap jump back and forth.
 */
function layoutRect(node: HTMLElement): { left: number; right: number } {
  const r = node.getBoundingClientRect();
  const t = getComputedStyle(node).transform;
  if (!t || t === "none") return { left: r.left, right: r.right };
  const m = new DOMMatrixReadOnly(t);
  const scale = m.a || 1;
  const width = r.width / scale;
  // Transforms are around the centre: undo the shift, then the scale.
  const left = r.left - m.m41 + (r.width - width) / 2;
  return { left, right: left + width };
}

/** The tabs and folded groups on screen, for planning a drop (dragged tabs are left out: they're hidden). */
function readItems(bar: HTMLElement, rest: Tab[]): DropItem[] {
  const index = new Map(rest.map((t, i) => [t.id, i]));
  return [...bar.querySelectorAll<HTMLElement>("[data-drop-item]")].flatMap((node): DropItem[] => {
    const r = layoutRect(node);
    const bundle = node.dataset.bundle!;
    if (node.dataset.chip !== undefined) {
      const at = rest.flatMap((t, i) => (bundleOf(t) === bundle ? [i] : []));
      return at.length ? [{ bundle, left: r.left, right: r.right, first: at[0], last: at[at.length - 1], chip: true }] : [];
    }
    if (node.dataset.gap !== undefined) {
      // Without its stretch (which follows the pointer).
      const at = Number(node.dataset.at);
      return [{ bundle, left: r.left, right: r.left + Number(node.dataset.base ?? r.right - r.left), first: at, last: at - 1, gap: true }];
    }
    const i = index.get(node.dataset.tabId!);
    return i === undefined ? [] : [{ bundle, left: r.left, right: r.right, first: i, last: i }];
  });
}

type Unit = { kind: "run"; bundle: string; tabs: Tab[] } | { kind: "ghost" };

/**
 * A split view's tabs, in tab groups (`bundleOf`: every kind of tab together
 * by default) with a small separator between groups. Drag a tab to reorder,
 * into another group, out of its own (it's held at the group's edge until
 * pulled far enough), to another split view's bar or page (Workspace.tsx), or
 * out of the window. A group's handle (hover the separator before it) folds
 * it into one icon; dragging the handle or icon moves the whole group.
 * Middle-click or × closes, right-click has the explorer's menu.
 */
export function TabBar({ groupId }: { groupId: string }) {
  const tabs = useUI((s) => s.groups.find((g) => g.id === groupId)?.tabs ?? NO_TABS);
  const collapsed = useUI((s) => s.groups.find((g) => g.id === groupId)?.collapsed ?? NO_STRINGS);
  const activeTab = useUI((s) => s.groups.find((g) => g.id === groupId)?.activeTab ?? null);
  const drag = useTabDrag();
  const [plan, setPlan] = useState<DropPlan | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  useFlip(bar);
  useEffect(() => {
    if (!drag.tabId) setPlan(null);
  }, [drag.tabId]);

  // macOS: the window buttons float over the top-left of an extra window (no sidebar there).
  const owner = useOwnerWindow().id;
  const underButtons = useUI((s) => overlayTitleBar && owner !== MAIN_WINDOW && groupIds(layoutOfWindow(s, owner))[0] === groupId);

  const planAt = (x: number): DropPlan | null => {
    const el = bar.current;
    const d = useTabDrag.getState();
    if (!el || !d.tabId) return null;
    const items = readItems(
      el,
      tabs.filter((t) => !d.tabIds.includes(t.id)),
    );
    if (d.bundle) return planBundleDrop(items, x, d.bundle);
    const { plan: next, escaped } = planTabDrop(items, x, d.from === groupId ? d.home : null, d.escaped, d.slot);
    if (escaped !== d.escaped) useTabDrag.setState({ escaped });
    // Until it lets go, the lifted tab stays inside its own group (catching on the border it's pulled towards).
    const run = !escaped && d.from === groupId && d.home ? [...el.querySelectorAll<HTMLElement>("[data-run]")].find((r) => r.dataset.run === d.home) : null;
    const box = run?.getBoundingClientRect();
    holdFloat(box ? { left: box.left, right: box.right, pull: Math.min(next.stretch / PULL, 1) } : null);
    return next;
  };

  const drop = (p: DropPlan) => {
    const d = useTabDrag.getState();
    const ui = useUI.getState();
    const here = d.from === groupId;
    if (d.bundle) {
      // A group of the same kind already here (from another split view) stays apart: the dropped one gets an id of its own.
      const clash = !here && tabs.some((t) => bundleOf(t) === d.bundle);
      ui.moveTabs(d.tabIds, p.at, groupId, { bundle: clash ? ownBundle() : undefined, collapsed: d.collapsed, activate: !here && !d.collapsed });
      return;
    }
    const tab = ui.tabs.find((t) => t.id === d.tabId);
    if (!tab) return;
    let bundle = p.bundle;
    if (bundle === NEW_BUNDLE) {
      // From another split view, into a gap: it keeps its group when that isn't here (a Jira tab stays a Jira group).
      const own = bundleOf(tab);
      bundle = !here && !tabs.some((t) => t.id !== tab.id && bundleOf(t) === own) ? own : ownBundle();
    }
    ui.moveTabs(d.tabIds, p.at, groupId, { bundle });
  };

  // While something is dragged over this bar, the dragged tabs fold away and a gap opens where they'd land.
  const hiding = plan ? drag.tabIds : NO_STRINGS;
  const rest = tabs.filter((t) => !hiding.includes(t.id));
  const runs: { bundle: string; tabs: Tab[] }[] = [];
  for (const t of tabs) {
    const b = bundleOf(t);
    const last = runs[runs.length - 1];
    if (last?.bundle === b) last.tabs.push(t);
    else runs.push({ bundle: b, tabs: [t] });
  }
  const units: Unit[] = runs.map((r) => ({ kind: "run", ...r }));
  // Where the gap goes: on its own between groups, or inside the group it joins.
  let ghostIn: { bundle: string; after: string | null; before: string | null } | null = null;
  if (plan) {
    const left = rest[plan.at - 1];
    const right = rest[plan.at];
    const runOf = (t: Tab | undefined) => (t ? units.findIndex((u) => u.kind === "run" && u.tabs.includes(t)) : -1);
    if (drag.bundle || plan.bundle === NEW_BUNDLE) {
      const r = runOf(right);
      const l = runOf(left);
      const at = drag.bundle ? (r < 0 ? units.length : r) : l >= 0 ? l + 1 : r < 0 ? units.length : r;
      units.splice(at, 0, { kind: "ghost" });
    } else if (!collapsed.includes(plan.bundle)) {
      ghostIn = left && bundleOf(left) === plan.bundle ? { bundle: plan.bundle, after: left.id, before: null } : { bundle: plan.bundle, after: null, before: right?.id ?? null };
    }
  }
  const ghostWidth = drag.width || 120;
  // The gap stays inside its group (how far it's pulled shows as the lifted tab's fading ring).
  const ghost = (key: string, bundle?: string) => {
    return (
      <div
        key={key}
        data-flip={key}
        className="h-[26px] shrink-0 rounded-md border border-dashed border-primary/45 bg-primary/[0.06]"
        style={{ width: ghostWidth }}
        {...(bundle ? { "data-drop-item": "", "data-gap": "", "data-bundle": bundle, "data-base": ghostWidth, "data-at": plan?.at } : {})}
        data-testid="tab-drop-gap"
      />
    );
  };

  let shown = 0;
  // flatMap, not map: nested arrays are keyed by position, so the gap going in between groups remounted
  // every group after it, the dragged tab's element too, which ended the drag.
  // A group of several tabs sits on a soft box of its own; between two plain tabs of different kinds there's a line.
  const boxedUnit = (u: Unit | undefined): boolean => {
    if (!u) return false;
    if (u.kind === "ghost") return true;
    // Pinned tabs are a row of icons, not a group.
    if (u.bundle === PINNED) return false;
    if (collapsed.includes(u.bundle)) return false;
    return u.tabs.filter((t) => !hiding.includes(t.id)).length > 1 || ghostIn?.bundle === u.bundle;
  };
  const shownUnits = units.filter((u) => u.kind === "ghost" || u.tabs.some((t) => !hiding.includes(t.id)) || ghostIn?.bundle === u.bundle);
  const prevBoxed = (u: Unit) => boxedUnit(shownUnits[shownUnits.indexOf(u) - 1]);
  const content = units.flatMap((unit, ui) => {
    // A gap of its own (a new group) is a place to drop too; a whole group's gap isn't planned from. It shows as a new group's box.
    if (unit.kind === "ghost") {
      const line = shown++ > 0;
      return [
        line && <Spacer key={`gs:${ui}`} />,
        <div key="ghost-box" className="flex shrink-0 rounded-[9px] bg-primary/[0.07] p-[2px] ring-1 ring-inset ring-primary/30">
          {ghost("ghost", drag.bundle ? undefined : NEW_BUNDLE)}
        </div>,
      ];
    }
    const visible = unit.tabs.filter((t) => !hiding.includes(t.id));
    const folded = collapsed.includes(unit.bundle);
    const hasGhost = ghostIn?.bundle === unit.bundle;
    const isVisible = visible.length > 0 || hasGhost;
    const boxed = boxedUnit(unit);
    // The + for a new tab (a browser tab's): after the shown tab, or in a group that has none of its tabs shown, after its last tab that has one.
    const plusAfter = unit.tabs.some((t) => t.id === activeTab) ? activeTab : (unit.tabs.filter((t) => newTabAction(t.view)).at(-1)?.id ?? null);
    // Pulled towards its group's border (held there, planTabDrop): that edge of the box lights up, brighter as it gets closer to letting go
    // (just outside the box: the lifted tab sits against its border and would cover it).
    const edge = plan && plan.bundle === unit.bundle && plan.stretch > 0 && boxed ? { side: plan.side, strength: Math.min(plan.stretch / PULL, 1) } : null;
    const first = isVisible && shown++ === 0;
    const target = !!plan && plan.bundle === unit.bundle;
    const startGroupDrag = (e: React.DragEvent<HTMLElement>, el: HTMLElement | null) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("application/x-forgor-tab", unit.tabs[0].id);
      if (el) liftTab(e, el);
      startTabDrag({ tabIds: unit.tabs.map((t) => t.id), from: groupId, home: null, bundle: unit.bundle, collapsed: folded, width: el?.offsetWidth ?? 44 });
    };
    return [
      isVisible && (
        <GroupHandle key={`h:${unit.bundle}`} id={unit.bundle} line={!first && !boxed && !prevBoxed(unit)} gap={!first} />
      ),
      <div
        key={`r:${unit.bundle}`}
        className={cn(
          "relative flex shrink-0 items-center gap-0.5 rounded-[9px] transition-[background-color,box-shadow] duration-200",
          boxed && "bg-foreground/[0.04] p-[2px] dark:bg-foreground/[0.06]",
          boxed && target && "bg-primary/[0.07] ring-1 ring-inset ring-primary/30",
          !isVisible && "hidden",
        )}
        data-run={unit.bundle}
        data-boxed={boxed || undefined}
        onMouseDown={(e) => boxed && e.button === 1 && !(e.target as Element).closest('[data-testid="tab"]') && e.preventDefault()}
        onAuxClick={(e) => boxed && middleCloseGroup(e, groupId, unit.bundle)}
        data-testid="tab-group"
      >
        {folded ? (
          <FoldedGroup
            groupId={groupId}
            bundle={unit.bundle}
            tabs={unit.tabs}
            hidden={hiding.includes(unit.tabs[0].id)}
            target={target}
            onDragStart={(e) => startGroupDrag(e, e.currentTarget)}
            onDragEnd={finishTabDrag}
          />
        ) : (
          <>
          {boxed && unit.tabs.length > 1 && (
            <FoldButton
              id={unit.bundle}
              onFold={() => useUI.getState().setBundleCollapsed(groupId, unit.bundle, true)}
              onDragStart={(e) => startGroupDrag(e, e.currentTarget.closest<HTMLElement>("[data-run]"))}
              onDragEnd={finishTabDrag}
            />
          )}
          <div className="flex items-center gap-0.5" data-run-tabs>
            {unit.tabs.flatMap((tab) => {
              const props: TabButtonProps = {
                tab,
                groupId,
                index: tabs.indexOf(tab),
                bundle: { id: unit.bundle, size: unit.tabs.length },
                hidden: hiding.includes(tab.id),
                dimmed: !plan && drag.tabIds.includes(tab.id),
                onDragStart: (e) => {
                  e.dataTransfer.effectAllowed = "move";
                  // Not text/plain: dropped in an editor, that would type the title.
                  e.dataTransfer.setData("application/x-forgor-tab", tab.id);
                  const r = layoutRect(e.currentTarget);
                  liftTab(e, e.currentTarget);
                  startTabDrag({ tabIds: [tab.id], from: groupId, home: unit.tabs.length > 1 ? unit.bundle : null, bundle: null, collapsed: false, width: e.currentTarget.offsetWidth, slot: { left: r.left, right: r.right } });
                },
                onDragEnd: finishTabDrag,
              };
              const view = tab.view;
              const button = view.kind === "plugin" ? <PluginTabButton key={`${tab.id}:${view.plugin}/${view.page}`} {...props} tab={{ ...tab, view }} /> : <TabButton key={tab.id} {...props} />;
              const before = ghostIn?.bundle === unit.bundle && ghostIn.before === tab.id;
              const after = ghostIn?.bundle === unit.bundle && ghostIn.after === tab.id;
              return [
                before && ghost("ghost", unit.bundle),
                button,
                after && ghost("ghost", unit.bundle),
                tab.id === plusAfter && !drag.tabId && <NewTabButton key={`plus:${tab.id}`} tab={tab} />,
              ];
            })}
            {ghostIn?.bundle === unit.bundle && !ghostIn.after && !ghostIn.before && ghost("ghost", unit.bundle)}
          </div>
          </>
        )}
        {edge && (
          <span
            aria-hidden
            className={cn("pointer-events-none absolute inset-y-1 w-[3px] rounded-full bg-primary", edge.side === 1 ? "right-[-5px]" : "left-[-5px]")}
            style={{ opacity: 0.25 + 0.75 * edge.strength, boxShadow: `0 0 ${4 + 8 * edge.strength}px var(--primary)`, transition: "opacity 120ms, box-shadow 120ms" }}
            data-testid="tab-group-edge"
          />
        )}
      </div>,
    ];
  });

  const overAt = (x: number) => {
    const next = planAt(x);
    setPlan((prev) => (samePlan(prev, next) ? prev : next));
  };
  const dropAt = (x: number) => {
    // The place comes from where it was let go, not from the last dragover: WebKit's
    // dragleave between windows has no relatedTarget, which cleared it, so a tab from
    // another window only landed when dropped right on a tab.
    const p = planAt(x) ?? plan;
    if (p) drop(p);
    endTabDragState();
    setPlan(null);
  };
  const leaveBar = () => {
    setPlan(null);
    holdFloat(null);
    // Taken out of the bar (to a split view, another window): back over it, it isn't held at its group's edge any more.
    if (useTabDrag.getState().from === groupId) useTabDrag.setState({ escaped: true });
  };
  // The tab stays held by this bar while the pointer is a little above or below it (dragFloat.ts).
  const hooks = useRef({ over: overAt, drop: dropAt, leave: leaveBar });
  hooks.current = { over: overAt, drop: dropAt, leave: leaveBar };
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    return registerBar(el, { over: (x) => hooks.current.over(x), drop: (x) => hooks.current.drop(x), leave: () => hooks.current.leave() });
  }, []);

  return (
    <div
      ref={bar}
      className={cn("relative flex h-9 shrink-0 items-center overflow-x-auto overflow-y-hidden border-b px-1 [scrollbar-width:none]", underButtons && TABBAR_INSET)}
      role="tablist"
      data-window-drag
      data-testid="tabbar"
      onDragOver={(e) => {
        if (!useTabDrag.getState().tabId) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        overAt(e.clientX);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        // The element under the pointer can be replaced while dragging (the gap moving): that's a
        // dragleave without relatedTarget, though the pointer is still over the bar.
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom) return;
        // Just above or below: the bar still holds the tab (dragFloat.ts lets go past STICK).
        const off = useTabDrag.getState().tabId ? offBar(e.currentTarget, e.clientX, e.clientY, e.currentTarget.ownerDocument) : null;
        if (off !== null && Math.abs(off) < STICK) return;
        leaveBar();
      }}
      onDrop={(e) => {
        e.preventDefault();
        dropAt(e.clientX);
      }}
    >
      {content}
      <div className="h-full min-w-4 flex-1" />
      <CloseGroupAsk groupId={groupId} />
    </div>
  );
}

const NO_TABS: Tab[] = [];
const NO_STRINGS: string[] = [];

/** A thin line between tab groups. */
/** A plugin page's own items in its tab's menu (`tabMenu`), read as the menu opens (Mute / Unmute follows the tab). */
function PageMenuItems({ view }: { view: PluginView }) {
  const items = tabMenuOf(getPlugin(view.plugin)?.pages?.[view.page], view.param);
  if (!items.length) return null;
  return (
    <>
      <ContextMenuSeparator />
      {items.map((item) => (
        <ContextMenuItem key={item.label} onSelect={() => void Promise.resolve().then(item.run).catch((e) => showError(e, item.label))}>
          {item.label}
        </ContextMenuItem>
      ))}
    </>
  );
}

function Spacer() {
  return <div className="h-[26px] w-1.5 shrink-0" aria-hidden />;
}

/**
 * The separator before a tab group, and its handle: hovered, a small button
 * folds the group; dragged, it moves the whole group.
 */
/** Before each group: room, and a line between two plain tabs of different kinds (a group's box needs none). */
function GroupHandle({ id, line, gap }: { id: string; line: boolean; gap: boolean }) {
  return (
    <div className={cn("relative flex h-[26px] shrink-0 items-center justify-center", line ? "w-2.5" : gap ? "w-2" : "w-1")} data-flip={`h:${id}`} data-testid="tab-group-handle">
      {line && <span className="h-3.5 w-px rounded-full bg-border" />}
    </div>
  );
}

/** At the left inside a group's box, always there: click folds the group into one icon, drag moves the whole group. */
function FoldButton({ id, onFold, onDragStart, onDragEnd }: { id: string; onFold: () => void; onDragStart: (e: React.DragEvent<HTMLElement>) => void; onDragEnd: (e: React.DragEvent) => void }) {
  return (
    <button
      type="button"
      draggable
      onClick={onFold}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      aria-label="Collapse group"
      title="Collapse group (drag to move it)"
      className="flex h-[26px] w-4 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground/60 transition-colors duration-150 hover:bg-foreground/[0.06] hover:text-foreground"
      data-flip={`fold:${id}`}
      data-testid="tab-group-collapse"
    >
      <ChevronLeft className="size-3" />
    </button>
  );
}

/** A folded tab group: its first tab's icon and how many tabs. Click opens it, drag moves the whole group, a tab dropped on it joins. */
/** Closing a whole group asks first, in a small popup right under the pointer (Close is focused: Enter or one click). */
const useCloseAsk = create<{ ask: { groupId: string; bundle: string; count: number; x: number; y: number } | null }>(() => ({ ask: null }));
/** Where the last right-click was (a menu item's "Close group" asks there). */
let menuPoint = { x: 0, y: 0 };
const rememberMenuPoint = (e: React.MouseEvent) => {
  menuPoint = { x: e.clientX, y: e.clientY };
};

function askCloseGroup(groupId: string, bundle: string, x: number, y: number) {
  const count = useUI.getState().groups.find((g) => g.id === groupId)?.tabs.filter((t) => bundleOf(t) === bundle).length ?? 0;
  if (count <= 1) return useUI.getState().closeBundle(groupId, bundle);
  useCloseAsk.setState({ ask: { groupId, bundle, count, x, y } });
}

/** Middle click on a group (its box, fold button or folded chip; not on a tab, which closes only that tab). */
function middleCloseGroup(e: React.MouseEvent, groupId: string, bundle: string) {
  if (e.button !== 1 || (e.target as Element).closest('[data-testid="tab"]')) return;
  e.preventDefault();
  e.stopPropagation();
  askCloseGroup(groupId, bundle, e.clientX, e.clientY);
}

function CloseGroupAsk({ groupId }: { groupId: string }) {
  const ask = useCloseAsk((s) => (s.ask?.groupId === groupId ? s.ask : null));
  const close = () => useCloseAsk.setState({ ask: null });
  return (
    <Popover open={!!ask} onOpenChange={(open) => !open && close()}>
      <PopoverAnchor asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: ask?.x ?? 0, top: ask?.y ?? 0 }} />
      </PopoverAnchor>
      {ask && (
        <PopoverContent side="bottom" align="center" sideOffset={10} className="w-auto p-2" data-testid="tab-group-close-ask">
          <div className="px-1 pb-2 text-[13px] font-medium">Close {ask.count} tabs?</div>
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              autoFocus
              onClick={() => {
                close();
                useUI.getState().closeBundle(ask.groupId, ask.bundle);
              }}
              data-testid="tab-group-close-confirm"
            >
              Close
            </Button>
          </div>
        </PopoverContent>
      )}
    </Popover>
  );
}

function FoldedGroup({
  groupId,
  bundle,
  tabs,
  hidden,
  target,
  onDragStart,
  onDragEnd,
}: {
  groupId: string;
  bundle: string;
  tabs: Tab[];
  hidden: boolean;
  target: boolean;
  onDragStart: (e: React.DragEvent<HTMLElement>) => void;
  onDragEnd: (e: React.DragEvent) => void;
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="button"
          tabIndex={0}
          draggable
          onClick={() => useUI.getState().setBundleCollapsed(groupId, bundle, false)}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && useUI.getState().setBundleCollapsed(groupId, bundle, false)}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onMouseDown={(e) => e.button === 1 && e.preventDefault() /* no autoscroll */}
          onAuxClick={(e) => middleCloseGroup(e, groupId, bundle)}
          onContextMenu={rememberMenuPoint}
          title={`${tabs.length} tabs: click to open the group, middle-click to close it`}
          className={cn(
            // Shaped like an open group's box (same height, radius and tint).
            "flex h-[30px] shrink-0 cursor-pointer select-none items-center gap-1 rounded-[9px] bg-foreground/[0.04] px-2 text-muted-foreground transition-[background-color,box-shadow,transform] duration-150 hover:bg-foreground/[0.08] hover:text-foreground dark:bg-foreground/[0.06] dark:hover:bg-foreground/[0.1]",
            target && "scale-[1.06] bg-primary/10 text-foreground ring-1 ring-inset ring-primary/50",
          )}
          style={hidden ? HIDDEN : undefined}
          data-flip={`c:${bundle}`}
          {...(hidden ? { "data-flip-hidden": "" } : {})}
          {...(hidden ? {} : { "data-drop-item": "", "data-chip": "" })}
          data-bundle={bundle}
          data-testid="tab-group-folded"
        >
          <FoldedIcons tabs={tabs} />
          <span className="ml-0.5 text-[11px] font-medium tabular-nums">{tabs.length}</span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={(e) => e.preventDefault()}>
        <ContextMenuItem onSelect={() => useUI.getState().setBundleCollapsed(groupId, bundle, false)}>Expand group</ContextMenuItem>
        <ContextMenuItem onSelect={() => askCloseGroup(groupId, bundle, menuPoint.x, menuPoint.y)}>Close group</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** At most this many different icons on a folded group. */
const FOLDED_ICONS = 4;

/**
 * A folded group's icons: one of each kind its tabs show (a browser group: each
 * site's icon; Jira page + ticket: one Jira icon), in tab order. Which icon is
 * which is only known inside each tab's own component (a plugin's `useTab`), so
 * they share one map, made fresh each render: the first tab with an icon shows it.
 */
function FoldedIcons({ tabs }: { tabs: Tab[] }) {
  const seen = new Map<string, number>();
  return <span className="flex items-center gap-1">{tabs.map((t, i) => <TabGlyph key={t.id} tab={t} slot={{ seen, index: i }} />)}</span>;
}

type GlyphSlot = { seen: Map<string, number>; index: number };

/** Whether this tab draws the icon `key` (the first one with it, while there's room). */
function firstWith(slot: GlyphSlot | undefined, key: string): boolean {
  if (!slot) return true;
  const owner = slot.seen.get(key);
  if (owner !== undefined) return owner === slot.index;
  if (slot.seen.size >= FOLDED_ICONS) return false;
  slot.seen.set(key, slot.index);
  return true;
}

/** A tab's icon, small. */
function TabGlyph({ tab, slot }: { tab: Tab; slot?: GlyphSlot }) {
  const view = tab.view;
  if (view.kind === "plugin")
    return (
      <PluginBoundary id={getPlugin(view.plugin)?.builtIn ? undefined : view.plugin} plugin={getPlugin(view.plugin)?.name ?? view.plugin} quiet fallback={<Puzzle className="size-3.5 shrink-0" />}>
        <PluginGlyph view={view} slot={slot} />
      </PluginBoundary>
    );
  if (!firstWith(slot, view.kind === "note" ? "note" : view.kind)) return null;
  const Icon = view.kind === "note" ? FileText : PAGE_TABS[view.kind].icon;
  return <Icon className="size-3.5 shrink-0" data-testid="tab-group-icon" />;
}

function PluginGlyph({ view, slot }: { view: PluginView; slot?: GlyphSlot }) {
  const { image } = usePluginTab(view);
  const Icon = pluginIcon(view.plugin);
  if (!firstWith(slot, image ?? `plugin:${view.plugin}`)) return null;
  return image ? (
    <img src={image} alt="" draggable={false} className="size-3.5 shrink-0 rounded-[3px]" data-testid="tab-group-icon" />
  ) : (
    <Icon className="size-3.5 shrink-0" data-testid="tab-group-icon" />
  );
}

/** Right after the shown tab, when its page opens more of itself (a new browser tab). */
const newTabAction = (view: Tab["view"]) => (view.kind === "plugin" ? getPlugin(view.plugin)?.pages?.[view.page]?.newTab : undefined);

function NewTabButton({ tab }: { tab: Tab }) {
  const action = newTabAction(tab.view);
  if (!action) return null;
  return (
    <button
      type="button"
      // Not focused by the click: the new tab's address box takes the keys.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        const made = tabOpenedBy(() => {
          try {
            action.run();
          } catch (e) {
            showError(e, action.label);
          }
        });
        // The new tab goes right after the one the + is next to, in its group.
        if (made) placeTabAfter(made, tab.id);
      }}
      aria-label={action.label}
      title={action.label}
      className="flex size-[22px] shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
      data-flip="plus"
      data-testid="tab-new"
    >
      <Plus className="size-3.5" />
    </button>
  );
}

interface TabButtonProps {
  tab: Tab;
  groupId: string;
  index: number;
  /** Its tab group and how many tabs that has (the menu's group items). */
  bundle: { id: string; size: number };
  /** Being dragged over its own bar: folded away (still there, so its drag goes on). */
  hidden: boolean;
  /** Being dragged elsewhere: faded. */
  dimmed: boolean;
  onDragStart: (e: React.DragEvent<HTMLElement>) => void;
  onDragEnd: (e: React.DragEvent) => void;
}

/** A dragged tab folded away in its own bar: still mounted, or its drag would end. */
/** The dragged tab while its place is shown as a gap: out of the layout but keeping its size. Squashed to
 *  width 0, Chromium dropped the drag session (no more dragover, no drop, no dragend). */
const HIDDEN: React.CSSProperties = { position: "absolute", left: 0, top: 0, opacity: 0, pointerEvents: "none" };

function TabButton({
  tab,
  groupId,
  index,
  bundle,
  hidden,
  dimmed,
  onDragStart,
  onDragEnd,
  label,
}: TabButtonProps & {
  /** Set for a plugin page (see PluginTabButton). */
  label?: { label: string; icon: React.ComponentType<{ className?: string }>; live?: boolean; image?: string; sound?: TabSound };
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
  const { data: notes = [] } = useNoteTitles();

  const note = tab.view.kind === "note" ? notes.find((n) => n.id === (tab.view as { id: string }).id) : null;
  const page = label ?? (tab.view.kind !== "note" && tab.view.kind !== "plugin" ? PAGE_TABS[tab.view.kind] : null);
  const title = page ? page.label : (note?.title ?? "Missing note");
  const Icon = page ? page.icon : FileText;
  const pinned = !!tab.pinned;
  const sound = label?.sound && (label.sound.playing || label.sound.muted) ? label.sound : null;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="tab"
          aria-selected={active}
          onContextMenu={rememberMenuPoint}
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
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          className={cn(
            "group relative flex h-[26px] min-w-0 max-w-52 shrink-0 cursor-pointer select-none items-center gap-1.5 rounded-md pl-2.5 pr-1 text-[12.5px] font-medium",
            active
              ? focused || !split
                ? "bg-background text-foreground shadow-raised"
                : "text-foreground ring-1 ring-inset ring-border"
              : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
            dimmed && "opacity-40",
            // Highlighted while something's live there (the Meet tab during a call).
            label?.live && "bg-emerald-500/12 text-foreground ring-1 ring-inset ring-emerald-500/35",
          )}
          style={hidden ? HIDDEN : undefined}
          data-flip={tab.id}
          {...(hidden ? { "data-flip-hidden": "" } : {})}
          {...(hidden ? {} : { "data-drop-item": "" })}
          data-tab-id={tab.id}
          data-bundle={bundle.id}
          data-testid="tab"
          data-live={label?.live || undefined}
          data-title={title}
          data-index={index}
          data-preview={tab.preview || undefined}
          data-pinned={pinned || undefined}
        >
          {/* A browser tab shows its site's own icon. */}
          {label?.image ? <img src={label.image} alt="" draggable={false} className="size-3.5 shrink-0 rounded-[3px]" /> : <Icon className="size-3.5 shrink-0" />}
          {label?.live && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" />}
          {sound && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                sound.toggle();
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              aria-label={sound.muted ? `Unmute ${title}` : `Mute ${title}`}
              title={sound.muted ? "Unmute tab" : "Mute tab"}
              className={cn("-mx-0.5 flex size-5 shrink-0 items-center justify-center rounded-sm hover:bg-muted-foreground/15", sound.muted ? "opacity-70" : "opacity-90")}
              data-testid="tab-sound"
              data-muted={sound.muted || undefined}
            >
              {sound.muted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
            </button>
          )}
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
              active || pinned ? "opacity-70 hover:opacity-100" : "opacity-0 group-hover:opacity-70",
            )}
            data-testid="tab-close"
          >
            {/* Pinned: a pin where the close button is, the button itself on hover. */}
            {pinned && <Pin className="size-3 rotate-45 group-hover:hidden" data-testid="tab-pinned-mark" />}
            <X className={cn("size-3.5", pinned && "hidden group-hover:block")} />
          </button>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={(e) => e.preventDefault()}>
        <ContextMenuItem onSelect={() => closeTab(tab.id)}>Close</ContextMenuItem>
        {tab.preview && <ContextMenuItem onSelect={() => pinTab(tab.id)}>Keep open</ContextMenuItem>}
        <ContextMenuItem onSelect={() => useUI.getState().setTabPinned(tab.id, !pinned)} data-testid="tab-pin">
          {pinned ? "Unpin tab" : "Pin tab"}
        </ContextMenuItem>
        <ContextMenuItem disabled={count < 2} onSelect={() => closeOtherTabs(tab.id)}>
          Close other tabs
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => closeAllTabs(groupId)}>Close all</ContextMenuItem>
        {bundle.size > 1 && bundle.id !== PINNED && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => useUI.getState().setBundleCollapsed(groupId, bundle.id, true)} data-testid="tab-collapse-group">
              Collapse group
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => useUI.getState().ungroupTab(tab.id)} data-testid="tab-ungroup">
              Remove from group
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => askCloseGroup(groupId, bundle.id, menuPoint.x, menuPoint.y)} data-testid="tab-close-group">
              Close group
            </ContextMenuItem>
          </>
        )}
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
        {tab.view.kind === "plugin" && <PageMenuItems view={tab.view} />}
      </ContextMenuContent>
    </ContextMenu>
  );
}
