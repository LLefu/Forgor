import { create } from "zustand";
import type { Settings } from "@/data/types";
import type { TodoInput } from "@/data/todos";
import { DEFAULT_SETTINGS, saveSetting } from "@/data/settings";
import { ctx } from "@/data/context";
import { newId } from "@/lib/utils";
import { emitAppEvent } from "./events";
import { groupIds, insertBeside, normalize, parseLayout, withSizes, type DropSide, type Layout } from "./layout";

export type PageKind = "today" | "all" | "search" | "trash" | "settings" | "plugins";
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
}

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
}

interface UIState {
  /**
   * The main area: split views (layout.ts), each a group with its own tabs.
   * Every page and note gets a tab of its own, and each is open at most once
   * (opening it again shows it where it is).
   */
  groups: Group[];
  layout: Layout;
  /** The group last clicked or typed in: new tabs open there. */
  activeGroup: string;
  /** Every open tab, in all groups (reading order). */
  tabs: Tab[];
  /** The active group's shown tab; null = it has none (the "nothing open" state). */
  activeTab: string | null;
  /** What the active group shows (kept in sync); null when nothing is open. */
  view: View | null;
  back: View[];
  forward: View[];
  setView: (v: View, opts?: OpenOptions) => void;
  /** Keeps a preview tab open (it stops being replaced). */
  pinTab: (id: string) => void;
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
  closeTab: (id: string) => void;
  /** Closes the other tabs of that tab's group. */
  closeOtherTabs: (id: string) => void;
  /** Closes a group's tabs (all tabs when no group is given). */
  closeAllTabs: (groupId?: string) => void;
  /** Moves a tab to `toIndex` in a group (its own when not given) and shows it there. */
  moveTab: (id: string, toIndex: number, toGroup?: string) => void;
  /** Moves a tab into a new group on `side` of `targetGroup`. */
  splitTab: (id: string, targetGroup: string, side: Exclude<DropSide, "center">) => void;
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
}

function parseTabs(list: unknown): Tab[] {
  if (!Array.isArray(list)) return [];
  // Drops tabs of pages that no longer exist (the calendar was removed in 0.5).
  return list.flatMap((t) => {
    const view = t && typeof t.id === "string" ? migrateView(t.view) : null;
    if (!view) return [];
    const back = Array.isArray(t.back) ? t.back.map(migrateView).filter((v: View | null): v is View => !!v).slice(-TAB_BACK_LIMIT) : [];
    return [{ id: t.id as string, view, ...(t.preview === true ? { preview: true as const } : {}), ...(back.length ? { back } : {}) }];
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
      return [{ id: g.id as string, tabs, activeTab: tabs.some((t) => t.id === g.activeTab) ? (g.activeTab as string) : (tabs[0]?.id ?? null) }];
    });
    const layout = parseLayout(r.layout);
    if (!layout || !groups.length) return null;
    return tidy({ groups, layout, activeGroup: typeof r.activeGroup === "string" ? r.activeGroup : "" });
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
 * Groups and layout in step: empty groups closed (the last one stays, as
 * "nothing open"), groups missing from the layout dropped, a tab open twice
 * kept once, and an active group that exists.
 */
export function tidy({ groups, layout, activeGroup }: Saved): Saved {
  const seen = new Set<string>();
  let list = groups.map((g) => {
    let previews = 0;
    const tabs = g.tabs
      .filter((t) => !seen.has(t.id) && seen.add(t.id))
      // One preview tab per split view (the first stays one).
      .map(({ preview, ...t }) => (preview && previews++ === 0 ? { ...t, preview } : t));
    return { ...g, tabs, activeTab: tabs.some((t) => t.id === g.activeTab) ? g.activeTab : (tabs[0]?.id ?? null) };
  });
  const inLayout = new Set(groupIds(layout));
  list = list.filter((g) => inLayout.has(g.id));
  const withTabs = list.filter((g) => g.tabs.length);
  const keep = new Set((withTabs.length ? withTabs : list.slice(0, 1)).map((g) => g.id));
  let next = normalize(layout, (id) => keep.has(id));
  if (!next) {
    const id = list[0]?.id ?? newId();
    next = { kind: "group", id };
    if (!list.length) list = [{ id, tabs: [], activeTab: null }];
    keep.clear();
    keep.add(id);
  }
  const order = groupIds(next);
  list = order.map((id) => list.find((g) => g.id === id)!).filter(Boolean);
  return { groups: list, layout: next, activeGroup: order.includes(activeGroup) ? activeGroup : order[0] };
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
  return { groups: [{ id, tabs: [{ id: tab, view: { kind: "today" } }], activeTab: tab }], layout: { kind: "group", id }, activeGroup: id };
}

function saveTabs(saved: Saved) {
  try {
    localStorage.setItem(TABS_KEY, JSON.stringify(saved));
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

const initial = loadTabs();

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
/** Where a view really goes (a folder note: its folder's page), or null. */
export const redirectView = (v: View) => redirect(v);
export function setViewRedirects(fns: { view: (v: View) => View | null; folderPage: (folderId: string) => PluginView | null }) {
  redirect = fns.view;
  folderPage = fns.folderPage;
}

/** Everything the right-hand panel can show, closed (it shows one at a time). */
const NO_PANEL = { selectedTodoId: null, selectedFolderId: null, selectedPluginId: null, pluginPanel: null, listPanel: null } as const;

export const useUI = create<UIState>((set, get) => {
  const commit = (saved: Saved) => {
    const next = tidy(saved);
    set({ ...next, ...derived(next.groups, next.activeGroup) });
    saveTabs(next);
  };
  const snapshot = (): Saved => {
    const { groups, layout, activeGroup } = get();
    return { groups, layout, activeGroup };
  };
  const groupOf = (tabId: string) => get().groups.find((g) => g.tabs.some((t) => t.id === tabId));
  const update = (groups: Group[], id: string, change: (g: Group) => Group) => groups.map((g) => (g.id === id ? change(g) : g));

  const unpreview = ({ preview: _, ...t }: Tab): Tab => t;

  /**
   * Show `v`: where it's already open (an open preview tab is kept unless this
   * is a preview open too), else in the active group: in place of its preview
   * tab for a preview open, otherwise in a new tab after its shown tab.
   */
  const navigate = (v: View, preview = false) => {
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
    const group = groups.find((g) => g.id === activeGroup);
    const reuse = preview ? group?.tabs.find((t) => t.preview) : undefined;
    if (reuse)
      return commit({
        layout,
        activeGroup,
        groups: update(groups, activeGroup, (g) => ({ ...g, activeTab: reuse.id, tabs: g.tabs.map((t) => (t.id === reuse.id ? { ...t, view: v } : t)) })),
      });
    const tab: Tab = preview ? { id: newId(), view: v, preview: true } : { id: newId(), view: v };
    commit({
      layout,
      activeGroup,
      groups: update(groups, activeGroup, (g) => {
        const tabs = [...g.tabs];
        const at = tabs.findIndex((t) => t.id === g.activeTab);
        tabs.splice(at < 0 ? tabs.length : at + 1, 0, tab);
        return { ...g, tabs, activeTab: tab.id };
      }),
    });
  };

  const pin = (match: (t: Tab) => boolean) => {
    const s = snapshot();
    if (!s.groups.some((g) => g.tabs.some((t) => t.preview && match(t)))) return;
    commit({ ...s, groups: s.groups.map((g) => ({ ...g, tabs: g.tabs.map((t) => (t.preview && match(t) ? unpreview(t) : t)) })) });
  };

  /** Closes the tabs `close` picks; a group's shown tab is replaced by the one that slid into its place. */
  const remove = (close: (t: Tab, g: Group) => boolean) => {
    const { groups, layout, activeGroup } = get();
    const closed: View[] = [];
    const next = groups.map((g) => {
      const tabs = g.tabs.filter((t) => !close(t, g));
      closed.push(...g.tabs.filter((t) => close(t, g)).map((t) => t.view));
      if (tabs.some((t) => t.id === g.activeTab)) return { ...g, tabs };
      const old = g.tabs.findIndex((t) => t.id === g.activeTab);
      return { ...g, tabs, activeTab: tabs[Math.min(Math.max(old, 0), tabs.length - 1)]?.id ?? null };
    });
    if (closed.length) set({ closedTabs: [...get().closedTabs, ...closed].slice(-20) });
    // A group that empties closes; the active one hands over to its neighbour.
    let active = activeGroup;
    if (!next.find((g) => g.id === activeGroup)?.tabs.length) {
      const order = groupIds(layout);
      const i = order.indexOf(activeGroup);
      const alive = order.filter((id) => id === activeGroup || next.find((g) => g.id === id)?.tabs.length);
      const j = alive.indexOf(activeGroup);
      active = alive[j - 1] ?? alive[j + 1] ?? order[i];
    }
    commit({ groups: next, layout, activeGroup: active });
  };

  const history = (view: View | null) => {
    if (view) set({ back: [...get().back.slice(-50), view], forward: [] });
  };

  return {
    ...initial,
    ...derived(initial.groups, initial.activeGroup),
    back: [],
    forward: [],
    // Global browser-style history over everything shown in any tab.
    setView: (asked, opts) => {
      const v = redirect(asked) ?? asked;
      const preview = !!opts?.preview && get().settings.previewTabs;
      const cur = get().view;
      if (cur && sameView(cur, v)) {
        if (!preview) get().pinView(v);
        return;
      }
      set({ back: cur ? [...get().back.slice(-50), cur] : get().back, forward: [] });
      navigate(v, preview);
    },
    openInTab: (asked) => {
      const v = redirect(asked) ?? asked;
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
    pinView: (v) => pin((t) => sameView(t.view, v)),
    goBack: () => {
      const back = [...get().back];
      const prev = back.pop();
      if (!prev) return;
      const cur = get().view;
      set({ back, forward: cur ? [cur, ...get().forward] : get().forward });
      navigate(redirect(prev) ?? prev);
    },
    goForward: () => {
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
    },
    focusGroup: (id) => {
      if (id === get().activeGroup || !get().groups.some((g) => g.id === id)) return;
      commit({ ...snapshot(), activeGroup: id });
    },
    closeTab: (id) => remove((t) => t.id === id),
    closeOtherTabs: (id) => {
      const group = groupOf(id);
      if (group) remove((t, g) => g.id === group.id && t.id !== id);
    },
    closeAllTabs: (groupId) => remove((_, g) => !groupId || g.id === groupId),
    moveTab: (id, toIndex, toGroup) => {
      const from = groupOf(id);
      if (!from) return;
      const target = toGroup ?? from.id;
      // Dragging a preview tab keeps it.
      const tab = unpreview(from.tabs.find((t) => t.id === id)!);
      const s = snapshot();
      let groups = update(s.groups, from.id, (g) => {
        const tabs = g.tabs.filter((t) => t.id !== id);
        return { ...g, tabs, activeTab: g.activeTab === id && target !== from.id ? (tabs[Math.min(g.tabs.findIndex((t) => t.id === id), tabs.length - 1)]?.id ?? null) : g.activeTab };
      });
      groups = update(groups, target, (g) => {
        const tabs = [...g.tabs];
        tabs.splice(Math.max(0, Math.min(toIndex, tabs.length)), 0, tab);
        return { ...g, tabs, activeTab: id };
      });
      if (target !== from.id) history(get().view);
      commit({ ...s, groups, activeGroup: target });
    },
    splitTab: (id, targetGroup, side) => {
      const from = groupOf(id);
      if (!from || !get().groups.some((g) => g.id === targetGroup)) return;
      if (from.id === targetGroup && from.tabs.length === 1) return; // nothing would be left to split from
      const tab = unpreview(from.tabs.find((t) => t.id === id)!);
      const s = snapshot();
      const fresh: Group = { id: newId(), tabs: [tab], activeTab: id };
      const groups = [
        ...update(s.groups, from.id, (g) => {
          const tabs = g.tabs.filter((t) => t.id !== id);
          return { ...g, tabs, activeTab: g.activeTab === id ? (tabs[Math.min(g.tabs.findIndex((t) => t.id === id), tabs.length - 1)]?.id ?? null) : g.activeTab };
        }),
        fresh,
      ];
      commit({ groups, layout: insertBeside(s.layout, targetGroup, fresh.id, side, newId), activeGroup: fresh.id });
    },
    resizeSplit: (splitId, sizes) => {
      const s = snapshot();
      commit({ ...s, layout: withSizes(s.layout, splitId, sizes) });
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
    openTodo: (id) => set({ ...NO_PANEL, selectedTodoId: id }),
    selectedFolderId: null,
    openFolder: (id, opts) => {
      const page = id && !opts?.panel ? folderPage(id) : null;
      if (page) get().setView(page);
      else set({ ...NO_PANEL, selectedFolderId: id });
      if (id) emitAppEvent("folder-open", id);
    },
    selectedPluginId: null,
    openPluginInfo: (id) => set({ ...NO_PANEL, selectedPluginId: id }),
    pluginPanel: null,
    openPluginPanel: (panel) => set({ ...NO_PANEL, pluginPanel: panel }),
    listPanel: null,
    toggleListPanel: (panel) => set({ ...NO_PANEL, listPanel: get().listPanel === panel ? null : panel }),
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
