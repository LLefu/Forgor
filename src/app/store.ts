import { create } from "zustand";
import type { Settings } from "@/data/types";
import type { TodoInput } from "@/data/todos";
import { DEFAULT_SETTINGS, saveSetting } from "@/data/settings";
import { ctx } from "@/data/context";
import { newId } from "@/lib/utils";
import { emitAppEvent } from "./events";
import { groupIds, insertBeside, normalize, parseLayout, withSizes, type DropSide, type Layout } from "./layout";

export type PageKind = "all" | "trash" | "settings" | "plugins" | "overview";
/** A page of a plugin (src/plugins): `page` is one of its `pages`, `param` e.g. a folder id. */
export type PluginView = { kind: "plugin"; plugin: string; page: string; param?: string };
export type View = { kind: PageKind } | { kind: "note"; id: string } | PluginView;

export interface Tab {
  id: string;
  view: View;
  /**
   * A preview tab (italic): opened with one click, and the next one-click open
   * in its split view replaces it. Double-click, editing it or dragging it keeps
   * it (`pinTab`). At most one per split view.
   */
  preview?: true;
  /**
   * Views this tab showed before, newest last: a page that opens something
   * "in place" (`openInTab`: a ticket from the Jira overview) pushes the old
   * one, and the page's back arrow (`tabBack`) returns to it.
   */
  back?: View[];
  /**
   * The tab group it belongs to (`bundleOf`): `auto:<kind>` (every tab of a kind
   * together by default: all browser tabs, all Jira tabs, notes…) or `own:<id>`
   * (a group made by dragging a tab out). A group's tabs always sit together in
   * their split view (`tidy`). Missing on tabs saved before groups existed.
   */
  bundle?: string;
  /**
   * Pinned (Dec 2026): at the start of its split view's bar, before every group (its own run,
   * `PINNED`, never boxed or folded), with a pin where its close button is (the button shows on
   * hover). "Close other tabs" passes it by. Its view is remembered (`pins`): opened again after
   * closing, it comes back pinned in the same window and split view. Saved with the tabs.
   */
  pinned?: true;
  /** The tab group a pinned tab came from (`bundleOf` before pinning): unpinned, it goes back there when that's still open. */
  pinnedFrom?: string;
}

/** The run pinned tabs sit in, first in the bar (not a tab group: never boxed, folded or saved as a bundle). */
export const PINNED = "pinned";

/** What kind of tab this is, for its default group: a plugin's pages, notes, or Forgor's own pages. */
export function tabKind(v: View): string {
  return v.kind === "plugin" ? `plugin:${v.plugin}` : v.kind === "note" ? "notes" : "app";
}

/** The group a tab is in (its kind's when it was never moved). */
export const bundleOf = (t: Tab): string => (t.pinned ? PINNED : t.bundle && t.bundle !== PINNED ? t.bundle : `auto:${tabKind(t.view)}`);

/** A group id of its own, for a tab or group taken out of another. */
export const ownBundle = () => `own:${newId()}`;

const BUNDLE_ID = /^(auto|own):[\w:.-]{1,80}$/;

function lastIndex<T>(list: T[], match: (x: T) => boolean): number {
  for (let i = list.length - 1; i >= 0; i--) if (match(list[i])) return i;
  return -1;
}
const lastOf = <T,>(list: T[], match: (x: T) => boolean): T | undefined => list[lastIndex(list, match)];

/** How many views a tab remembers for its back arrow. */
const TAB_BACK_LIMIT = 20;

/** How `setView` opens a view: `preview` reuses the split view's preview tab (settings.previewTabs). */
export interface OpenOptions {
  preview?: boolean;
}

export const sameView = (a: View, b: View) =>
  a.kind === b.kind &&
  (a.kind !== "note" || (b.kind === "note" && a.id === b.id)) &&
  (a.kind !== "plugin" || (b.kind === "plugin" && a.plugin === b.plugin && a.page === b.page && (a.param ?? null) === (b.param ?? null)));

/** A right-hand panel of a plugin (e.g. a Jira ticket). `fromFolder`: opened from that folder's panel (back button). */
export interface PluginPanel {
  plugin: string;
  panel: string;
  param: string;
  fromFolder?: string | null;
}

export type ListPanel = "notifications" | "activity";

/** One split view: its own row of tabs, one of them shown. */
export interface Group {
  id: string;
  tabs: Tab[];
  activeTab: string | null;
  /** Tab groups (`bundleOf`) folded into one icon in this split view's bar. */
  collapsed?: string[];
}

/** Where moved tabs go in a split view (`moveTabs`). */
export interface MoveOptions {
  /** The tab group they join (`ownBundle()` for a new one); unset = each keeps its own. */
  bundle?: string;
  /** Fold that group in the target split view (a collapsed group dragged as one). */
  collapsed?: boolean;
  /** Show the moved tab there (default true). */
  activate?: boolean;
}

/** The main window's id (where the sidebar is). Other windows hold only split views and a right-hand panel. */
export const MAIN_WINDOW = "main";

/** Where a window is on screen: its outer top-left and inner size, in logical pixels. */
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A window of its own (a second monitor): split views like the main area,
 * their groups in `groups` like the main window's. Closing it puts its tabs
 * back in the main window; one whose last tab leaves closes.
 */
export interface AppWindow {
  id: string;
  layout: Layout;
  bounds?: Bounds;
  /** Opens where the pointer is (a tab dragged out of a window); not saved. */
  atCursor?: true;
}

interface UIState {
  /**
   * The main area: split views (layout.ts), each a group with its own tabs.
   * Every page and note gets a tab of its own, and each is open at most once
   * (opening it again shows it where it is).
   */
  groups: Group[];
  /** The main window's split views. */
  layout: Layout;
  /** Windows of their own (app/windows.tsx), each with its own split views. */
  windows: AppWindow[];
  /** The group last clicked or typed in: new tabs open there. */
  activeGroup: string;
  /** Each window's group last active (focusing a window makes it the active group again); not saved. */
  windowGroups: Record<string, string>;
  /** The window last clicked or focused: dialogs, toasts and the right-hand panel open there. */
  currentWindow: string;
  /** Makes a window the current one, and its last active group the active one (a click or focus in it). */
  focusWindow: (id: string) => void;
  /** Moves a tab into a new window (`atCursor`: where the pointer is, for a tab dragged out). */
  moveTabToNewWindow: (tabId: string, opts?: { atCursor?: boolean }) => void;
  /** Moves a tab to the end of a window's active split view. */
  moveTabToWindow: (tabId: string, windowId: string) => void;
  /** Opens a view (or finds its tab) and moves it to a window: `null` = a new one (a sidebar item's menu). */
  openViewInWindow: (v: View, windowId: string | null) => void;
  /** Closes a window: its tabs go to the main window's active split view. */
  closeWindow: (id: string) => void;
  setWindowBounds: (id: string, bounds: Bounds) => void;
  /** Every open tab, in all groups (reading order). */
  tabs: Tab[];
  /** The active group's shown tab; null = it has none (the "nothing open" state). */
  activeTab: string | null;
  /** What the active group shows (kept in sync); null when nothing is open. */
  view: View | null;
  back: View[];
  forward: View[];
  /** Bumped when a page's own history (`addPageHistory`) changes, so the back/forward arrows look again. */
  pageHistoryTick: number;
  setView: (v: View, opts?: OpenOptions) => void;
  /** Keeps a preview tab open (it stops being replaced). */
  pinTab: (id: string) => void;
  /** Pins or unpins a tab (`Tab.pinned`; not to be confused with `pinTab`, which keeps a preview tab). */
  setTabPinned: (id: string, pinned: boolean) => void;
  /** Pinned views and where they live, also while closed (localStorage `forgor.pins`). */
  pins: PinPlace[];
  /** Keeps the tab showing `v` open, if it's a preview tab (cheap when it isn't: called on every edit). */
  pinView: (v: View) => void;
  goBack: () => void;
  goForward: () => void;
  /**
   * Shows `v` in the active tab instead of what it shows now, which its back
   * arrow returns to (`tabBack`). A view that's open elsewhere is shown there.
   */
  openInTab: (v: View) => void;
  /** The tab showing `v` goes back to what it showed before (or to `fallback` when it has nothing to go back to). */
  tabBack: (v: View, fallback?: View) => void;
  activateTab: (id: string) => void;
  /** Makes a group the active one (a click or focus inside it). */
  focusGroup: (id: string) => void;
  /** Closes a tab; a close guard (`addCloseGuard`) may hold it to ask first, unless `force`. */
  closeTab: (id: string, opts?: { force?: boolean }) => void;
  /** Closes the other tabs of that tab's group. */
  closeOtherTabs: (id: string) => void;
  /** Closes a group's tabs (all tabs when no group is given). */
  closeAllTabs: (groupId?: string) => void;
  /** Moves a tab to `toIndex` in a group (its own when not given) and shows it there. */
  moveTab: (id: string, toIndex: number, toGroup?: string) => void;
  /** Moves a tab into a new group on `side` of `targetGroup`. */
  splitTab: (id: string, targetGroup: string, side: Exclude<DropSide, "center">) => void;
  /** Moves tabs (a whole tab group, or one tab into another group) to `toIndex` of a split view. */
  moveTabs: (ids: string[], toIndex: number, toGroup: string, opts?: MoveOptions) => void;
  /** Moves tabs into a new split view on `side` of `targetGroup`. */
  splitTabs: (ids: string[], targetGroup: string, side: Exclude<DropSide, "center">) => void;
  /** Moves tabs into a new window. */
  moveTabsToNewWindow: (ids: string[], opts?: { atCursor?: boolean }) => void;
  /** Folds a tab group into one icon (a shown tab inside hands over to a neighbour) or opens it again. */
  setBundleCollapsed: (groupId: string, bundle: string, collapsed: boolean) => void;
  /** Takes a tab out of its tab group: it becomes a group of its own, right after the old one. */
  ungroupTab: (id: string) => void;
  /** Closes every tab of a tab group in a split view. */
  closeBundle: (groupId: string, bundle: string) => void;
  resizeSplit: (splitId: string, sizes: number[]) => void;
  /** Views of closed tabs, newest last (Mod+Shift+T reopens them). */
  closedTabs: View[];
  reopenClosedTab: () => void;

  /**
   * The right-hand panel shows one thing at a time: a todo, a folder, a plugin's
   * info, a plugin's own panel, or one of the sidebar's lists (`listPanel`).
   */
  selectedTodoId: string | null;
  openTodo: (id: string | null) => void;
  selectedFolderId: string | null;
  /** A folder's page when a plugin gives it one (`folderView`), else its panel; `{ panel: true }`: always the panel. */
  openFolder: (id: string | null, opts?: { panel?: boolean }) => void;
  /** The plugin whose info and settings are shown (Plugins page). */
  selectedPluginId: string | null;
  openPluginInfo: (id: string | null) => void;
  pluginPanel: PluginPanel | null;
  openPluginPanel: (panel: PluginPanel | null) => void;
  /** The notifications or AI activity list (the bell and the activity button in the sidebar). */
  listPanel: ListPanel | null;
  /** The window the right-hand panel shows in: the one it was opened from. */
  panelWindow: string;
  /** Shows that list, or closes it when it's already shown. */
  toggleListPanel: (panel: ListPanel) => void;
  closePanel: () => void;

  /** Explorer item ("f:<id>" / "n:<id>") to put into rename mode once it appears in the tree. */
  pendingRename: string | null;
  requestRename: (treeId: string | null) => void;
  /** Explorer item to expand to, scroll to and select (the counter re-triggers the same item). */
  reveal: { treeId: string; n: number } | null;
  revealInExplorer: (treeId: string) => void;

  searchOverlay: boolean;
  setSearchOverlay: (open: boolean) => void;

  /** The Settings page's tab (features/settings/SettingsView.tsx). */
  settingsTab: string;
  /** Settings, on `tab` if given. */
  openSettings: (tab?: string) => void;
  /** The ⌘/ overview of all keyboard shortcuts. */
  shortcutsHelp: boolean;
  setShortcutsHelp: (open: boolean) => void;

  quickAdd: { open: boolean; defaults: TodoInput };
  openQuickAdd: (defaults?: TodoInput) => void;
  closeQuickAdd: () => void;

  settings: Settings;
  initSettings: (s: Settings) => void;
  updateSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => Promise<void>;
}

// ---------------------------------------------------------------- tab persistence (per device)

const TABS_KEY = "forgor.tabs";
const PINS_KEY = "forgor.pins";
/** How many pinned views are remembered (a pinned browser tab, once closed, never comes back by itself). */
const PIN_LIMIT = 40;

/** A pinned view and where it lives: opening it brings it back pinned there (`pins`). */
export interface PinPlace {
  view: View;
  /** The split view it was in, else (gone) the window's last active one, else the active one. */
  group: string;
  window: string;
}

function loadPins(): PinPlace[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PINS_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((p) => {
      const view = p && typeof p.group === "string" && typeof p.window === "string" ? migrateView(p.view) : null;
      return view ? [{ view, group: p.group as string, window: p.window as string }] : [];
    });
  } catch {
    return [];
  }
}

function savePins(pins: PinPlace[]) {
  try {
    localStorage.setItem(PINS_KEY, JSON.stringify(pins));
  } catch {
    // ignore
  }
}

/** Pages that no longer exist: the calendar (removed in 0.5), one board's page (now per folder, 0.5.1). */
const REMOVED_PAGES: string[] = ["calendar", "jira-board"];

/**
 * A saved tab's view as it is now: up to 0.5.1 the Jira and Meetings pages
 * were app pages ("jira", "jira-folder", "meetings"); now they are plugin
 * pages. Inbox (up to 1.1) is now Todos, Archive the Trash. null: drop the tab (a removed page or a corrupt entry).
 */
export function migrateView(v: unknown): View | null {
  if (!v || typeof v !== "object") return null;
  const view = v as Record<string, unknown>;
  const kind = view.kind;
  if (typeof kind !== "string" || REMOVED_PAGES.includes(kind)) return null;
  if (kind === "jira") return { kind: "plugin", plugin: "jira", page: "overview" };
  if (kind === "jira-folder") return typeof view.folderId === "string" ? { kind: "plugin", plugin: "jira", page: "folder", param: view.folderId } : null;
  if (kind === "meetings") return { kind: "plugin", plugin: "meetings", page: "list" };
  // Inbox was removed in 1.2: its todos (no folder) are in Todos.
  if (kind === "inbox") return { kind: "all" };
  // Archive too: completed todos go to the Trash.
  if (kind === "archive") return { kind: "trash" };
  // Today was removed in 2.0: the Overview has what it showed (what's due, what waits on you).
  if (kind === "today") return { kind: "overview" };
  // The Search page was removed in 2.0: ⌘⇧F opens the search popup instead.
  if (kind === "search") return null;
  // The Work log page moved into the Overview (its "Work log" switch) before 2.0 shipped.
  if (kind === "worklog") return { kind: "overview" };
  if (kind === "note") return typeof view.id === "string" ? { kind: "note", id: view.id } : null;
  if (kind === "plugin") {
    if (typeof view.plugin !== "string" || typeof view.page !== "string") return null;
    return { kind: "plugin", plugin: view.plugin, page: view.page, ...(typeof view.param === "string" ? { param: view.param } : {}) };
  }
  return { kind } as View;
}

interface Saved {
  groups: Group[];
  layout: Layout;
  activeGroup: string;
  windows?: AppWindow[];
}

function parseBounds(v: unknown): Bounds | undefined {
  if (!v || typeof v !== "object") return undefined;
  const b = v as Record<string, unknown>;
  const n = [b.x, b.y, b.width, b.height];
  if (!n.every((x) => typeof x === "number" && Number.isFinite(x))) return undefined;
  const [x, y, width, height] = n as number[];
  return width >= 200 && height >= 150 ? { x, y, width, height } : undefined;
}

function parseWindows(v: unknown): AppWindow[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((w) => {
    const layout = w && typeof w.id === "string" && w.id !== MAIN_WINDOW ? parseLayout(w.layout) : null;
    if (!layout) return [];
    const bounds = parseBounds(w.bounds);
    return [{ id: w.id as string, layout, ...(bounds ? { bounds } : {}) }];
  });
}

function parseTabs(list: unknown): Tab[] {
  if (!Array.isArray(list)) return [];
  // Drops tabs of pages that no longer exist (the calendar was removed in 0.5).
  return list.flatMap((t) => {
    const view = t && typeof t.id === "string" ? migrateView(t.view) : null;
    if (!view) return [];
    const back = Array.isArray(t.back) ? t.back.map(migrateView).filter((v: View | null): v is View => !!v).slice(-TAB_BACK_LIMIT) : [];
    const bundle = typeof t.bundle === "string" && BUNDLE_ID.test(t.bundle) ? (t.bundle as string) : null;
    return [{ id: t.id as string, view, ...(t.preview === true ? { preview: true as const } : {}), ...(back.length ? { back } : {}), ...(bundle ? { bundle } : {}), ...(t.pinned === true ? { pinned: true as const } : {}), ...(t.pinned === true && typeof t.pinnedFrom === "string" && BUNDLE_ID.test(t.pinnedFrom) ? { pinnedFrom: t.pinnedFrom as string } : {}) }];
  });
}

/** The saved tabs: split views since 1.5, one row of tabs before. */
export function loadSaved(raw: unknown): Saved | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (Array.isArray(r.groups)) {
    const groups: Group[] = r.groups.flatMap((g) => {
      if (!g || typeof g.id !== "string") return [];
      const tabs = parseTabs(g.tabs);
      const collapsed = Array.isArray(g.collapsed) ? (g.collapsed as unknown[]).filter((b): b is string => typeof b === "string") : [];
      return [{ id: g.id as string, tabs, activeTab: tabs.some((t) => t.id === g.activeTab) ? (g.activeTab as string) : (tabs[0]?.id ?? null), ...(collapsed.length ? { collapsed } : {}) }];
    });
    const layout = parseLayout(r.layout);
    if (!layout || !groups.length) return null;
    return tidy({ groups, layout, activeGroup: typeof r.activeGroup === "string" ? r.activeGroup : "", windows: parseWindows(r.windows) });
  }
  if (Array.isArray(r.tabs)) {
    const tabs = parseTabs(r.tabs);
    const id = newId();
    const activeTab = tabs.some((t) => t.id === r.activeTab) ? (r.activeTab as string) : (tabs[0]?.id ?? null);
    return { groups: [{ id, tabs, activeTab }], layout: { kind: "group", id }, activeGroup: id };
  }
  return null;
}

/**
 * Groups and layouts in step: empty groups closed (the main window's last one
 * stays, as "nothing open"; another window without tabs closes), groups
 * missing from every layout dropped, a tab open twice kept once, and an active
 * group that exists.
 */
export function tidy({ groups, layout, activeGroup, windows = [] }: Saved): Saved & { windows: AppWindow[] } {
  const seen = new Set<string>();
  let list = groups.map((g) => {
    let previews = 0;
    const kept = g.tabs
      .filter((t) => !seen.has(t.id) && seen.add(t.id))
      // One preview tab per split view (the first stays one).
      .map((tab) => {
        const { preview, ...t } = tab;
        const keepPreview = preview && previews++ === 0;
        const bundle = bundleOf(t as Tab);
        // Unchanged tabs keep their object, so tab bars and buttons that didn't change skip rendering.
        if (tab.bundle === bundle && !!preview === !!keepPreview) return tab;
        return { ...(keepPreview ? { ...t, preview } : t), bundle };
      });
    // A tab group's tabs sit together, where its first tab is; pinned tabs first of all.
    const order = [...new Set(kept.map((t) => t.bundle))].sort((a, b) => Number(b === PINNED) - Number(a === PINNED));
    const tabs = order.flatMap((b) => kept.filter((t) => t.bundle === b));
    const activeTab = tabs.some((t) => t.id === g.activeTab) ? g.activeTab : (tabs[0]?.id ?? null);
    // Folded: groups of two or more tabs, never the one with the shown tab (showing a tab opens its group).
    const shown = tabs.find((t) => t.id === activeTab)?.bundle;
    const collapsed = (g.collapsed ?? []).filter((b, i, all) => all.indexOf(b) === i && b !== shown && b !== PINNED && tabs.filter((t) => t.bundle === b).length > 1);
    const same =
      activeTab === g.activeTab &&
      tabs.length === g.tabs.length &&
      tabs.every((t, i) => t === g.tabs[i]) &&
      (collapsed.length ? collapsed.length === g.collapsed?.length && collapsed.every((b, i) => b === g.collapsed![i]) : g.collapsed === undefined);
    if (same) return g;
    const { collapsed: _, ...rest } = g;
    return { ...rest, tabs, activeTab, ...(collapsed.length ? { collapsed } : {}) };
  });
  const mainIds = groupIds(layout);
  const inLayout = new Set([...mainIds, ...windows.flatMap((w) => groupIds(w.layout))]);
  list = list.filter((g) => inLayout.has(g.id));
  const withTabs = new Set(list.filter((g) => g.tabs.length).map((g) => g.id));
  let main = normalize(layout, (id) => withTabs.has(id));
  if (!main) {
    // Nothing open in the main window: one empty group stays.
    const id = mainIds.find((id) => list.some((g) => g.id === id)) ?? newId();
    main = { kind: "group", id };
    if (!list.some((g) => g.id === id)) list = [...list, { id, tabs: [], activeTab: null }];
  }
  // A group is in one window only (the first that has it).
  const claimed = new Set(groupIds(main));
  const wins = windows.flatMap((w) => {
    const l = normalize(w.layout, (id) => withTabs.has(id) && !claimed.has(id));
    if (!l) return [];
    for (const id of groupIds(l)) claimed.add(id);
    return [{ ...w, layout: l }];
  });
  const order = [...groupIds(main), ...wins.flatMap((w) => groupIds(w.layout))];
  list = order.map((id) => list.find((g) => g.id === id)!).filter(Boolean);
  return { groups: list, layout: main, activeGroup: order.includes(activeGroup) ? activeGroup : order[0], windows: wins };
}

/** The window a group is in (MAIN_WINDOW when it's in none of the others). */
export function windowOfGroup(windows: AppWindow[], groupId: string): string {
  return windows.find((w) => groupIds(w.layout).includes(groupId))?.id ?? MAIN_WINDOW;
}

/** A window's split views (the main window's when it's unknown). */
export function layoutOfWindow(s: { layout: Layout; windows: AppWindow[] }, windowId: string): Layout {
  return s.windows.find((w) => w.id === windowId)?.layout ?? s.layout;
}

/** The split views of the window `groupId` is in. */
export function layoutOfGroup(s: { layout: Layout; windows: AppWindow[] }, groupId: string): Layout {
  return layoutOfWindow(s, windowOfGroup(s.windows, groupId));
}

function loadTabs(): Saved {
  try {
    const saved = loadSaved(JSON.parse(localStorage.getItem(TABS_KEY) ?? "null"));
    if (saved) return saved;
  } catch {
    // unavailable or corrupt: start fresh
  }
  const id = newId();
  const tab = newId();
  return { groups: [{ id, tabs: [{ id: tab, view: { kind: "overview" } }], activeTab: tab }], layout: { kind: "group", id }, activeGroup: id, windows: [] };
}

function saveTabs(saved: Saved) {
  try {
    const windows = (saved.windows ?? []).map(({ atCursor: _, ...w }) => w);
    localStorage.setItem(TABS_KEY, JSON.stringify({ ...saved, windows }));
  } catch {
    // ignore
  }
}

/** The state's derived fields for these groups. */
function derived(groups: Group[], activeGroup: string) {
  const group = groups.find((g) => g.id === activeGroup);
  const activeTab = group?.activeTab ?? null;
  return {
    tabs: groups.flatMap((g) => g.tabs),
    activeTab,
    view: group?.tabs.find((t) => t.id === activeTab)?.view ?? null,
  };
}

const initial = { windows: [] as AppWindow[], ...loadTabs() };

/** The active group's tabs (Ctrl+Tab, ⌘1…⌘9 go through these). */
export function activeGroupTabs(): Tab[] {
  const { groups, activeGroup } = useUI.getState();
  return groups.find((g) => g.id === activeGroup)?.tabs ?? [];
}

/**
 * Plugins can show a folder as a page (`folderView`), and its folder note opens
 * that page. The plugin registry tells (it imports the plugins; the store can't).
 */
let redirect: (v: View) => View | null = () => null;
let folderPage: (folderId: string) => PluginView | null = () => null;
/** A page that's gone, asked for by a plugin made for an older Forgor: Today (removed in 2.0) is the Overview. */
const gonePage = (v: View): View | null => ((v as { kind: string }).kind === "today" ? { kind: "overview" } : null);
/** The Search page (up to 1.9, `{ kind: "search" }` from an older plugin) is the search popup now. */
const isSearchPage = (v: View) => (v as { kind: string }).kind === "search";
/** Where a view really goes (a folder note: its folder's page), or null. */
export const redirectView = (v: View) => redirect(v);
export function setViewRedirects(fns: { view: (v: View) => View | null; folderPage: (folderId: string) => PluginView | null }) {
  redirect = fns.view;
  folderPage = fns.folderPage;
}

/** Everything the right-hand panel can show, closed (it shows one at a time). */
const NO_PANEL = { selectedTodoId: null, selectedFolderId: null, selectedPluginId: null, pluginPanel: null, listPanel: null } as const;

/**
 * Asked before a single tab closes (its close button, ⌘W, middle click): a guard
 * that returns true holds the tab (the Browser asks the page "Leave this page?"
 * first) and closes it itself with `closeTab(id, { force: true })`. Not plugin API.
 */
type CloseGuard = (tab: Tab) => boolean;
const closeGuards = new Set<CloseGuard>();
export function addCloseGuard(guard: CloseGuard): () => void {
  closeGuards.add(guard);
  return () => closeGuards.delete(guard);
}

/**
 * A page's own history inside its tab (Dec 2026; not plugin API): back/forward (the sidebar's arrows,
 * the shortcuts, mouse side buttons, swipes) step through it first while that page is in front, then
 * through the views. `back`/`forward` return false when there's nothing left. Call
 * `pageHistoryChanged()` when what `can()` says changes, so the arrows update.
 */
export type PageHistory = { matches: (v: View) => boolean; back: () => boolean; forward: () => boolean; can: () => { back: boolean; forward: boolean } };
const pageHistories = new Set<PageHistory>();
export function addPageHistory(h: PageHistory): () => void {
  pageHistories.add(h);
  pageHistoryChanged();
  return () => {
    pageHistories.delete(h);
    pageHistoryChanged();
  };
}
export const pageHistoryChanged = () => useUI.setState((s) => ({ pageHistoryTick: s.pageHistoryTick + 1 }));
const pageHistoryFor = (v: View | null) => (v ? [...pageHistories].find((h) => h.matches(v)) : undefined);
/** Whether back / forward would go anywhere (the view history or the page's own). */
export const canGoBack = (s: { view: View | null; back: View[] }) => s.back.length > 0 || !!pageHistoryFor(s.view)?.can().back;
export const canGoForward = (s: { view: View | null; forward: View[] }) => s.forward.length > 0 || !!pageHistoryFor(s.view)?.can().forward;

/**
 * Bringing a window to the front (app/windows.tsx does it): something was shown in a
 * window other than the one in use (a notification, the search popup, a link opening a
 * tab that lives in a window of its own). The user clicking or focusing a window
 * (`focusWindow`) never asks: a late focus event of the window just left put it back
 * over the one that had just been brought up. Several asks in one go come out as one.
 */
const revealers = new Set<(windowId: string) => void>();
let revealing: string | null = null;
export function onWindowReveal(fn: (windowId: string) => void): () => void {
  revealers.add(fn);
  return () => revealers.delete(fn);
}
/** Brings a window to the front, also when it's the one in use by the page's account (a click on a desktop notification). */
export function reveal(windowId: string) {
  const first = revealing === null;
  revealing = windowId;
  if (!first) return;
  queueMicrotask(() => {
    const id = revealing;
    revealing = null;
    if (id !== null) for (const fn of revealers) fn(id);
  });
}

export const useUI = create<UIState>((set, get) => {
  /** `quiet`: the user focused that window themselves (it's in front already). */
  const commit = (saved: Saved, opts?: { quiet?: boolean }) => {
    const before = windowOfGroup(get().windows, get().activeGroup);
    const next = tidy({ windows: get().windows, ...saved });
    const win = windowOfGroup(next.windows, next.activeGroup);
    const alive = new Set([MAIN_WINDOW, ...next.windows.map((w) => w.id)]);
    const windowGroups = Object.fromEntries(Object.entries({ ...get().windowGroups, [win]: next.activeGroup }).filter(([w]) => alive.has(w)));
    const gone = (w: string) => !alive.has(w);
    set({
      ...next,
      ...derived(next.groups, next.activeGroup),
      windowGroups,
      ...(gone(get().currentWindow) ? { currentWindow: MAIN_WINDOW } : {}),
      ...(gone(get().panelWindow) ? { panelWindow: MAIN_WINDOW } : {}),
    });
    saveTabs(next);
    if (!opts?.quiet && win !== before) reveal(win);
  };
  /** After showing a view: its window comes to the front when it isn't the one in use (also when the active split view was there already). */
  const revealShown = () => {
    const win = windowOfGroup(get().windows, get().activeGroup);
    if (win !== get().currentWindow) reveal(win);
  };
  const snapshot = (): Saved & { windows: AppWindow[] } => {
    const { groups, layout, activeGroup, windows } = get();
    return { groups, layout, activeGroup, windows };
  };
  /** Every layout (the main window's and the others') changed by `fn`. */
  const mapLayouts = (s: Saved & { windows: AppWindow[] }, fn: (l: Layout) => Layout) => ({
    ...s,
    layout: fn(s.layout),
    windows: s.windows.map((w) => ({ ...w, layout: fn(w.layout) })),
  });
  /** Panels open in the window last clicked or focused. */
  const panel = <T extends object>(state: T) => ({ ...NO_PANEL, ...state, panelWindow: get().currentWindow });
  const groupOf = (tabId: string) => get().groups.find((g) => g.tabs.some((t) => t.id === tabId));
  const update = (groups: Group[], id: string, change: (g: Group) => Group) => groups.map((g) => (g.id === id ? change(g) : g));

  const unpreview = ({ preview: _, ...t }: Tab): Tab => t;

  /**
   * Show `v`: where it's already open (an open preview tab is kept unless this
   * is a preview open too), else in the active group: in place of its preview
   * tab for a preview open, otherwise in a new tab after its shown tab.
   */
  const navigate = (v: View, preview = false) => {
    show(v, preview);
    revealShown();
  };
  const show = (v: View, preview: boolean) => {
    const { groups, activeGroup, layout } = get();
    for (const g of groups) {
      const tab = g.tabs.find((t) => sameView(t.view, v));
      if (tab)
        return commit({
          layout,
          activeGroup: g.id,
          groups: update(groups, g.id, (x) => ({ ...x, activeTab: tab.id, tabs: preview ? x.tabs : x.tabs.map((t) => (t.id === tab.id ? unpreview(t) : t)) })),
        });
    }
    // A pinned view comes back pinned where it lived (never as a preview).
    const pins = get().pins;
    const pin = pins.find((p) => sameView(p.view, v));
    if (pin) {
      const home = groups.some((g) => g.id === pin.group) ? pin.group : groups.some((g) => g.id === get().windowGroups[pin.window]) ? get().windowGroups[pin.window] : activeGroup;
      const tab: Tab = { id: newId(), view: v, pinned: true };
      const rank = (t: Tab) => pins.findIndex((p) => sameView(p.view, t.view));
      return commit({
        layout,
        activeGroup: home,
        groups: update(groups, home, (g) => {
          const tabs = [...g.tabs];
          // Among the pinned tabs in the order they were pinned.
          // Unknown ones (pinned before pins were remembered: pinsInStep adds them on the next close) count as left of it.
          const before = tabs.filter((t) => t.pinned && rank(t) < pins.indexOf(pin)).length;
          tabs.splice(before, 0, tab);
          return { ...g, tabs, activeTab: tab.id };
        }),
      });
    }
    const group = groups.find((g) => g.id === activeGroup);
    const reuse = preview ? group?.tabs.find((t) => t.preview) : undefined;
    // The preview tab shows the new view in place, unless it's another kind of tab: then it moves to that kind's group.
    if (reuse && tabKind(reuse.view) === tabKind(v))
      return commit({
        layout,
        activeGroup,
        groups: update(groups, activeGroup, (g) => ({ ...g, activeTab: reuse.id, tabs: g.tabs.map((t) => (t.id === reuse.id ? { ...t, view: v } : t)) })),
      });
    const tab: Tab = preview ? { id: reuse?.id ?? newId(), view: v, preview: true } : { id: newId(), view: v };
    commit({
      layout,
      activeGroup,
      groups: update(groups, activeGroup, (g) => {
        const tabs = g.tabs.filter((t) => t.id !== reuse?.id);
        const shown = tabs.find((t) => t.id === g.activeTab);
        // Opened from a tab of the same kind (a ticket from the Jira overview): next to it, in its group.
        // Otherwise at the end of its kind's group, or at the end as a group of its own.
        let at: number;
        if (shown && tabKind(shown.view) === tabKind(v)) {
          tab.bundle = bundleOf(shown);
          at = tabs.indexOf(shown) + 1;
        } else {
          tab.bundle = `auto:${tabKind(v)}`;
          const last = lastIndex(tabs, (t) => bundleOf(t) === tab.bundle);
          at = last < 0 ? tabs.length : last + 1;
        }
        tabs.splice(at, 0, tab);
        return { ...g, tabs, activeTab: tab.id };
      }),
    });
  };

  const setPins = (pins: PinPlace[]) => {
    const kept = pins.slice(-PIN_LIMIT);
    set({ pins: kept });
    savePins(kept);
  };

  /**
   * The remembered pins in step with the bars: every open pinned tab has one (also tabs pinned before
   * pins were remembered) with its split view and window, and the open ones of a split view are in the
   * order they sit in its bar (dragged since), in the places those pins already held. Closed ones keep
   * their places, so a tab opened again lands between the same neighbours.
   */
  const pinsInStep = (groups: Group[]): PinPlace[] => {
    let pins = [...get().pins];
    for (const g of groups) {
      const open = g.tabs.filter((t) => t.pinned);
      if (!open.length) continue;
      const window = windowOfGroup(get().windows, g.id);
      const placeOf = (t: Tab): PinPlace => ({ view: t.view, group: g.id, window });
      const slots = pins.flatMap((p, i) => (open.some((t) => sameView(t.view, p.view)) ? [i] : []));
      const known = open.filter((t) => pins.some((p) => sameView(p.view, t.view)));
      known.forEach((t, k) => (pins[slots[k]] = placeOf(t)));
      // New to the list: after the pinned tab left of it, else first.
      for (const t of open) {
        if (pins.some((p) => sameView(p.view, t.view))) continue;
        const left = open.slice(0, open.indexOf(t)).reverse().map((o) => pins.findIndex((p) => sameView(p.view, o.view))).find((i) => i >= 0);
        pins = [...pins.slice(0, (left ?? -1) + 1), placeOf(t), ...pins.slice((left ?? -1) + 1)];
      }
    }
    return pins;
  };

  /** Takes tabs out of their split views (each split view's shown tab hands over to a neighbour when it leaves). */
  const takeOut = (groups: Group[], ids: string[]) =>
    groups.map((g) => {
      if (!g.tabs.some((t) => ids.includes(t.id))) return g;
      const tabs = g.tabs.filter((t) => !ids.includes(t.id));
      if (!ids.includes(g.activeTab ?? "")) return { ...g, tabs };
      const old = g.tabs.findIndex((t) => t.id === g.activeTab);
      // The nearest tab after it that stays, else before it.
      const after = g.tabs.slice(old + 1).find((t) => !ids.includes(t.id));
      const before = lastOf(g.tabs.slice(0, old), (t) => !ids.includes(t.id));
      return { ...g, tabs, activeTab: (after ?? before)?.id ?? null };
    });
  /** The tabs with these ids, in bar order, kept open (a dragged preview tab stays). */
  const tabsById = (ids: string[]) => get().groups.flatMap((g) => g.tabs).filter((t) => ids.includes(t.id)).map(unpreview);

  const pin = (match: (t: Tab) => boolean) => {
    const s = snapshot();
    if (!s.groups.some((g) => g.tabs.some((t) => t.preview && match(t)))) return;
    commit({ ...s, groups: s.groups.map((g) => ({ ...g, tabs: g.tabs.map((t) => (t.preview && match(t) ? unpreview(t) : t)) })) });
  };

  /** Closes the tabs `close` picks; a group's shown tab is replaced by the one that slid into its place. */
  const remove = (close: (t: Tab, g: Group) => boolean) => {
    const { groups, activeGroup } = get();
    const layout = layoutOfGroup(get(), activeGroup);
    const closed: View[] = [];
    const next = groups.map((g) => {
      const tabs = g.tabs.filter((t) => !close(t, g));
      closed.push(...g.tabs.filter((t) => close(t, g)).map((t) => t.view));
      if (tabs.some((t) => t.id === g.activeTab)) return { ...g, tabs };
      const old = g.tabs.findIndex((t) => t.id === g.activeTab);
      return { ...g, tabs, activeTab: tabs[Math.min(Math.max(old, 0), tabs.length - 1)]?.id ?? null };
    });
    if (closed.length) set({ closedTabs: [...get().closedTabs, ...closed].slice(-20) });
    // A pinned tab that closes keeps its place: where it was last.
    if (groups.some((g) => g.tabs.some((t) => t.pinned && close(t, g)))) setPins(pinsInStep(groups));
    // A group that empties closes; the active one hands over to its neighbour.
    let active = activeGroup;
    if (!next.find((g) => g.id === activeGroup)?.tabs.length) {
      const order = groupIds(layout);
      const i = order.indexOf(activeGroup);
      const alive = order.filter((id) => id === activeGroup || next.find((g) => g.id === id)?.tabs.length);
      const j = alive.indexOf(activeGroup);
      active = alive[j - 1] ?? alive[j + 1] ?? order[i];
    }
    // A window whose last tab closed: back to the main window's last active group.
    if (!next.find((g) => g.id === active)?.tabs.length && windowOfGroup(get().windows, active) !== MAIN_WINDOW) active = get().windowGroups[MAIN_WINDOW] ?? "";
    commit({ ...snapshot(), groups: next, activeGroup: active });
  };

  const history = (view: View | null) => {
    if (view) set({ back: [...get().back.slice(-50), view], forward: [] });
  };

  return {
    ...initial,
    ...derived(initial.groups, initial.activeGroup),
    back: [],
    forward: [],
    pageHistoryTick: 0,
    // Global browser-style history over everything shown in any tab.
    setView: (asked, opts) => {
      if (isSearchPage(asked)) return set({ searchOverlay: true });
      const v = gonePage(asked) ?? redirect(asked) ?? asked;
      const preview = !!opts?.preview && get().settings.previewTabs;
      const cur = get().view;
      if (cur && sameView(cur, v)) {
        if (!preview) get().pinView(v);
        return revealShown();
      }
      set({ back: cur ? [...get().back.slice(-50), cur] : get().back, forward: [] });
      navigate(v, preview);
    },
    openInTab: (asked) => {
      if (isSearchPage(asked)) return set({ searchOverlay: true });
      const v = gonePage(asked) ?? redirect(asked) ?? asked;
      const { groups, activeGroup, layout, view: cur } = get();
      const group = groups.find((g) => g.id === activeGroup);
      const tab = group?.tabs.find((t) => t.id === group.activeTab);
      if (!tab || !cur || groups.some((g) => g.tabs.some((t) => sameView(t.view, v)))) return get().setView(v);
      set({ back: [...get().back.slice(-50), cur], forward: [] });
      const back = [...(tab.back ?? []), tab.view].slice(-TAB_BACK_LIMIT);
      commit({ layout, activeGroup, groups: update(groups, activeGroup, (g) => ({ ...g, tabs: g.tabs.map((t) => (t.id === tab.id ? { ...t, view: v, back } : t)) })) });
    },
    tabBack: (v, fallback) => {
      const { groups, layout } = get();
      const group = groups.find((g) => g.tabs.some((t) => sameView(t.view, v)));
      const tab = group?.tabs.find((t) => sameView(t.view, v));
      if (!group || !tab) return;
      const back = [...(tab.back ?? [])];
      const prev = back.pop() ?? fallback;
      if (!prev) return;
      // Open at most once: a view that has meanwhile been opened in another tab closes there.
      const next = groups.map((g) => ({
        ...g,
        tabs: g.tabs.flatMap(({ back: _old, ...t }) => (t.id === tab.id ? [{ ...t, view: prev, ...(back.length ? { back } : {}) }] : sameView(t.view, prev) ? [] : [{ ...t, ...(_old ? { back: _old } : {}) }])),
      }));
      set({ back: [...get().back.slice(-50), v], forward: [] });
      commit({ layout, activeGroup: group.id, groups: next.map((g) => (g.id === group.id ? { ...g, activeTab: tab.id } : g.tabs.some((t) => t.id === g.activeTab) ? g : { ...g, activeTab: g.tabs[0]?.id ?? null })) });
    },
    pinTab: (id) => pin((t) => t.id === id),
    setTabPinned: (id, pinned) => {
      const s = snapshot();
      const group = s.groups.find((g) => g.tabs.some((t) => t.id === id));
      const tab = group?.tabs.find((t) => t.id === id);
      if (!group || !tab) return;
      const inStep = pinsInStep(s.groups);
      const others = inStep.filter((p) => !sameView(p.view, tab.view));
      // A newly pinned tab goes after the pinned ones (where tidy puts it in the bar).
      const lastPinned = [...group.tabs].reverse().find((t) => t.pinned && t.id !== id);
      const at = lastPinned ? others.findIndex((p) => sameView(p.view, lastPinned.view)) + 1 : others.length;
      const place = { view: tab.view, group: group.id, window: windowOfGroup(get().windows, group.id) };
      setPins(pinned ? [...others.slice(0, at), place, ...others.slice(at)] : others);
      const { pinned: _was, preview: _preview, bundle: _bundle, pinnedFrom, ...rest } = tab;
      let tabs: Tab[];
      if (pinned) {
        // It remembers the tab group it came from, to go back to when unpinned.
        tabs = group.tabs.map((t) => (t.id === id ? { ...rest, pinned: true as const, pinnedFrom: bundleOf(tab) } : t));
      } else {
        // Back into the group it came from, at its end, when that's still in this split view; else its kind's group.
        const home = pinnedFrom ?? `auto:${tabKind(tab.view)}`;
        const others = group.tabs.filter((t) => t.id !== id);
        const last = lastIndex(others, (t) => !t.pinned && bundleOf(t) === home);
        const back: Tab = last >= 0 ? { ...rest, bundle: home } : rest;
        tabs = last >= 0 ? [...others.slice(0, last + 1), back, ...others.slice(last + 1)] : group.tabs.map((t) => (t.id === id ? back : t));
      }
      commit({ ...s, groups: s.groups.map((g) => (g.id === group.id ? { ...g, tabs } : g)) });
    },
    pinView: (v) => pin((t) => sameView(t.view, v)),
    goBack: () => {
      // The page in front first steps back through its own history (the Crinkle page's picks).
      if (pageHistoryFor(get().view)?.back()) return;
      const back = [...get().back];
      const prev = back.pop();
      if (!prev) return;
      const cur = get().view;
      set({ back, forward: cur ? [cur, ...get().forward] : get().forward });
      navigate(redirect(prev) ?? prev);
    },
    goForward: () => {
      if (pageHistoryFor(get().view)?.forward()) return;
      const [next, ...forward] = get().forward;
      if (!next) return;
      const cur = get().view;
      set({ forward, back: cur ? [...get().back, cur] : get().back });
      navigate(redirect(next) ?? next);
    },
    activateTab: (id) => {
      const group = groupOf(id);
      if (!group || (group.id === get().activeGroup && group.activeTab === id)) return;
      history(get().view);
      const s = snapshot();
      commit({ ...s, activeGroup: group.id, groups: update(s.groups, group.id, (g) => ({ ...g, activeTab: id })) });
      revealShown();
    },
    focusGroup: (id) => {
      if (id === get().activeGroup || !get().groups.some((g) => g.id === id)) return;
      commit({ ...snapshot(), activeGroup: id });
    },
    closeTab: (id, opts) => {
      const tab = get().tabs.find((t) => t.id === id);
      // A guard that holds the tab closes it itself later (with `force`), or not at all.
      if (tab && !opts?.force && [...closeGuards].some((guard) => guard(tab))) return;
      remove((t) => t.id === id);
    },
    closeOtherTabs: (id) => {
      const group = groupOf(id);
      if (group) remove((t, g) => g.id === group.id && t.id !== id && !t.pinned);
    },
    closeAllTabs: (groupId) => remove((_, g) => !groupId || g.id === groupId),
    moveTab: (id, toIndex, toGroup) => {
      const from = groupOf(id);
      if (from) get().moveTabs([id], toIndex, toGroup ?? from.id);
    },
    moveTabs: (ids, toIndex, toGroup, opts) => {
      const s = snapshot();
      const moving = tabsById(ids).map((t) => (opts?.bundle ? { ...t, bundle: opts.bundle } : t));
      if (!moving.length || !s.groups.some((g) => g.id === toGroup)) return;
      const fromGroups = new Set(s.groups.filter((g) => g.tabs.some((t) => ids.includes(t.id))).map((g) => g.id));
      // The tab to show: the one shown where they came from, if it's among them, else the first.
      const shownBefore = s.groups.find((g) => ids.includes(g.activeTab ?? ""))?.activeTab;
      const activate = opts?.activate ?? true;
      const groups = update(takeOut(s.groups, ids), toGroup, (g) => {
        const tabs = [...g.tabs];
        tabs.splice(Math.max(0, Math.min(toIndex, tabs.length)), 0, ...moving);
        const bundle = bundleOf(moving[0]);
        const collapsed = opts?.collapsed ? [...(g.collapsed ?? []).filter((b) => b !== bundle), bundle] : g.collapsed;
        const active = activate || !g.activeTab ? (shownBefore ?? moving[0].id) : g.activeTab;
        return { ...g, tabs, activeTab: active, ...(collapsed ? { collapsed } : {}) };
      });
      const elsewhere = [...fromGroups].some((id) => id !== toGroup);
      if (elsewhere && activate) history(get().view);
      commit({ ...s, groups, activeGroup: activate || elsewhere ? toGroup : s.activeGroup });
    },
    splitTab: (id, targetGroup, side) => get().splitTabs([id], targetGroup, side),
    splitTabs: (ids, targetGroup, side) => {
      const target = get().groups.find((g) => g.id === targetGroup);
      if (!target) return;
      if (target.tabs.every((t) => ids.includes(t.id))) return; // nothing would be left to split from
      const moving = tabsById(ids);
      if (!moving.length) return;
      const s = snapshot();
      const shown = s.groups.find((g) => ids.includes(g.activeTab ?? ""))?.activeTab ?? moving[0].id;
      const fresh: Group = { id: newId(), tabs: moving, activeTab: shown };
      const groups = [...takeOut(s.groups, ids), fresh];
      commit({ ...mapLayouts(s, (l) => insertBeside(l, targetGroup, fresh.id, side, newId)), groups, activeGroup: fresh.id });
    },
    resizeSplit: (splitId, sizes) => {
      commit(mapLayouts(snapshot(), (l) => withSizes(l, splitId, sizes)));
    },
    windowGroups: { [MAIN_WINDOW]: initial.activeGroup },
    pins: loadPins(),
    currentWindow: MAIN_WINDOW,
    focusWindow: (id) => {
      const s = get();
      if (id !== MAIN_WINDOW && !s.windows.some((w) => w.id === id)) return;
      if (s.currentWindow !== id) set({ currentWindow: id });
      if (windowOfGroup(s.windows, s.activeGroup) === id) return;
      const ids = groupIds(layoutOfWindow(s, id));
      const group = ids.includes(s.windowGroups[id]) ? s.windowGroups[id] : ids[0];
      if (group) commit({ ...snapshot(), activeGroup: group }, { quiet: true });
    },
    moveTabToNewWindow: (tabId, opts) => get().moveTabsToNewWindow([tabId], opts),
    moveTabsToNewWindow: (ids, opts) => {
      const moving = tabsById(ids);
      if (!moving.length) return;
      const s = snapshot();
      const shown = s.groups.find((g) => ids.includes(g.activeTab ?? ""))?.activeTab ?? moving[0].id;
      const fresh: Group = { id: newId(), tabs: moving, activeTab: shown };
      const groups = [...takeOut(s.groups, ids), fresh];
      const win: AppWindow = { id: newId(), layout: { kind: "group", id: fresh.id }, ...(opts?.atCursor ? { atCursor: true as const } : {}) };
      set({ currentWindow: win.id });
      // A new window opens in front by itself.
      commit({ ...s, groups, windows: [...s.windows, win], activeGroup: fresh.id }, { quiet: true });
    },
    setBundleCollapsed: (groupId, bundle, collapsed) => {
      const s = snapshot();
      const group = s.groups.find((g) => g.id === groupId);
      if (!group) return;
      const inside = group.tabs.filter((t) => bundleOf(t) === bundle);
      if (!collapsed) {
        if (!group.collapsed?.includes(bundle)) return;
        return commit({ ...s, groups: update(s.groups, groupId, (g) => ({ ...g, collapsed: (g.collapsed ?? []).filter((b) => b !== bundle) })) });
      }
      if (inside.length < 2 || group.collapsed?.includes(bundle)) return;
      let activeTab = group.activeTab;
      if (inside.some((t) => t.id === activeTab)) {
        // The shown tab is inside: the nearest tab outside the group takes over (none: it can't fold).
        const at = group.tabs.findIndex((t) => t.id === activeTab);
        const outside = (t: Tab) => bundleOf(t) !== bundle;
        const next = group.tabs.slice(at + 1).find(outside) ?? lastOf(group.tabs.slice(0, at), outside);
        if (!next) return;
        activeTab = next.id;
      }
      commit({ ...s, groups: update(s.groups, groupId, (g) => ({ ...g, activeTab, collapsed: [...(g.collapsed ?? []), bundle] })) });
    },
    ungroupTab: (id) => {
      const group = groupOf(id);
      const tab = group?.tabs.find((t) => t.id === id);
      if (!group || !tab) return;
      const bundle = bundleOf(tab);
      const rest = group.tabs.filter((t) => t.id !== id);
      if (rest.length === group.tabs.length - 1 && !rest.some((t) => bundleOf(t) === bundle)) return; // alone already
      const at = lastIndex(rest, (t) => bundleOf(t) === bundle) + 1;
      get().moveTabs([id], at, group.id, { bundle: ownBundle(), activate: group.activeTab === id });
    },
    closeBundle: (groupId, bundle) => remove((t, g) => g.id === groupId && bundleOf(t) === bundle),
    moveTabToWindow: (tabId, windowId) => {
      const s = get();
      const ids = groupIds(layoutOfWindow(s, windowId));
      const target = ids.includes(s.windowGroups[windowId]) ? s.windowGroups[windowId] : ids[0];
      const group = s.groups.find((g) => g.id === target);
      if (group && !group.tabs.some((t) => t.id === tabId)) get().moveTab(tabId, group.tabs.length, target);
    },
    openViewInWindow: (v, windowId) => {
      get().setView(v);
      const tab = get().groups.flatMap((g) => g.tabs).find((t) => sameView(t.view, v));
      if (!tab) return;
      if (windowId === null) return get().moveTabToNewWindow(tab.id);
      const group = get().groups.find((g) => g.tabs.some((t) => t.id === tab.id));
      if (group && windowOfGroup(get().windows, group.id) !== windowId) get().moveTabToWindow(tab.id, windowId);
      get().focusWindow(windowId);
      reveal(windowId);
    },
    closeWindow: (id) => {
      const s = snapshot();
      const win = s.windows.find((w) => w.id === id);
      if (!win) return;
      const ids = groupIds(win.layout);
      const moving = s.groups.filter((g) => ids.includes(g.id)).flatMap((g) => g.tabs);
      const mainIds = groupIds(s.layout);
      const target = mainIds.includes(get().windowGroups[MAIN_WINDOW]) ? get().windowGroups[MAIN_WINDOW] : mainIds[0];
      const shown = s.groups.find((g) => ids.includes(s.activeGroup) && g.id === s.activeGroup)?.activeTab;
      const groups = s.groups
        .map((g) => (ids.includes(g.id) ? { ...g, tabs: [] } : g))
        .map((g) => (g.id === target ? { ...g, tabs: [...g.tabs, ...moving], activeTab: shown ?? g.activeTab ?? moving[0]?.id ?? null } : g));
      if (get().currentWindow === id) set({ currentWindow: MAIN_WINDOW });
      commit({ ...s, groups, windows: s.windows.filter((w) => w.id !== id), activeGroup: ids.includes(s.activeGroup) ? target : s.activeGroup });
    },
    setWindowBounds: (id, bounds) => {
      const s = snapshot();
      const win = s.windows.find((w) => w.id === id);
      const old = win?.bounds;
      if (!win || (old && old.x === bounds.x && old.y === bounds.y && old.width === bounds.width && old.height === bounds.height)) return;
      // Not a change anyone draws: saved without a store update.
      const windows = s.windows.map((w) => (w.id === id ? { ...w, bounds } : w));
      useUI.setState({ windows });
      saveTabs({ ...s, windows });
    },
    closedTabs: [],
    reopenClosedTab: () => {
      const closed = [...get().closedTabs];
      const view = closed.pop();
      if (!view) return;
      set({ closedTabs: closed });
      get().setView(view);
    },

    selectedTodoId: null,
    openTodo: (id) => set(panel({ selectedTodoId: id })),
    selectedFolderId: null,
    openFolder: (id, opts) => {
      const page = id && !opts?.panel ? folderPage(id) : null;
      if (page) get().setView(page);
      else set(panel({ selectedFolderId: id }));
      if (id) emitAppEvent("folder-open", id);
    },
    selectedPluginId: null,
    openPluginInfo: (id) => set(panel({ selectedPluginId: id })),
    pluginPanel: null,
    openPluginPanel: (p) => set(panel({ pluginPanel: p })),
    listPanel: null,
    panelWindow: MAIN_WINDOW,
    toggleListPanel: (list) => set(panel({ listPanel: get().listPanel === list && get().panelWindow === get().currentWindow ? null : list })),
    closePanel: () => set(NO_PANEL),

    pendingRename: null,
    requestRename: (treeId) => set({ pendingRename: treeId }),
    reveal: null,
    revealInExplorer: (treeId) => set({ reveal: { treeId, n: (get().reveal?.n ?? 0) + 1 } }),

    searchOverlay: false,
    setSearchOverlay: (open) => set({ searchOverlay: open }),

    settingsTab: "general",
    openSettings: (tab) => {
      if (tab) set({ settingsTab: tab });
      get().setView({ kind: "settings" });
    },
    shortcutsHelp: false,
    setShortcutsHelp: (open) => set({ shortcutsHelp: open }),

    quickAdd: { open: false, defaults: {} },
    openQuickAdd: (defaults = {}) => set({ quickAdd: { open: true, defaults } }),
    closeQuickAdd: () => set({ quickAdd: { open: false, defaults: {} } }),

    settings: DEFAULT_SETTINGS,
    initSettings: (s) => set({ settings: s }),
    updateSetting: async (key, value) => {
      set({ settings: { ...get().settings, [key]: value } });
      await saveSetting(ctx().sql, key, value);
    },
  };
});
