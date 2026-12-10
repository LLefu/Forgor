import { MAIN_WINDOW, activeGroupTabs, layoutOfGroup, useUI } from "./store";
import { useOverviewView } from "@/features/overview/viewStore";
import { groupIds } from "./layout";
import * as notes from "@/data/notes";
import { isMac, normalizeCombo, shortcutLabel } from "@/lib/keys";

/**
 * Keyboard shortcuts: the app's own (here) and plugins' (their `shortcuts`).
 * Each has default keys; the user can change them in Settings → Shortcuts
 * (`settings.shortcuts`: id → combos, [] = off). One window listener runs
 * them (features/shortcuts/all.ts). What the editor handles itself
 * (⌘B in a note) stays the editor's.
 *
 * The defaults are VS Code's (since 1.5), per platform: `mac(macKeys, otherKeys)`.
 */
export interface Shortcut {
  /** "new-note"; a plugin's are "<plugin id>:<id>". */
  id: string;
  label: string;
  /** Heading in Settings and the ⌘/ overview: "General", "Tabs", a plugin's name… */
  group: string;
  /** Default combos ("Mod+N"); empty: none until the user picks one. */
  keys: string[];
  run: () => void | Promise<void>;
}

/** Shown in the lists but handled elsewhere, and not changeable (zoom, tab numbers, Escape). */
export interface FixedShortcut {
  label: string;
  group: string;
  /** What to show ("⌘1 – ⌘9"). */
  display: string;
  /** The combos it takes, so nothing else can use them. */
  combos: string[];
}

const ui = () => useUI.getState();

/** macOS defaults, else Windows/Linux ones. */
const mac = (macKeys: string[], other: string[]) => (isMac ? macKeys : other);

/** New notes and folders go into the folder whose panel is open, else the top level (like the sidebar's buttons). */
const currentFolderPath = () => notes.folderPathForId(ui().selectedFolderId);

async function newNote() {
  const meta = await notes.createNote(await currentFolderPath());
  ui().setView({ kind: "note", id: meta.id });
  showSidebar();
  ui().requestRename(`n:${meta.id}`);
}

async function newFolder() {
  const f = await notes.createFolder(await currentFolderPath());
  showSidebar();
  ui().requestRename(`f:${f.id}`);
}

/** Renaming and revealing happen in the explorer: bring it back if it's hidden. */
function showSidebar() {
  if (ui().settings.sidebarHidden) void ui().updateSetting("sidebarHidden", false);
}

/** Within the active split view, like VS Code. */
function cycleTab(step: number) {
  const { activeTab, activateTab } = ui();
  const tabs = activeGroupTabs();
  if (!tabs.length) return;
  const i = tabs.findIndex((t) => t.id === activeTab);
  activateTab(tabs[(i + step + tabs.length) % tabs.length].id);
}

/** The active window's split views in reading order, and where the active one is. */
function splits() {
  const ids = groupIds(layoutOfGroup(ui(), ui().activeGroup));
  return { ids, at: ids.indexOf(ui().activeGroup) };
}

/** The active tab to the next/previous split view; past the last (or first) one it gets a new split there, like VS Code. */
function moveTabToSplit(step: 1 | -1) {
  const { activeTab, activeGroup, groups, moveTab, splitTab } = ui();
  if (!activeTab) return;
  const { ids, at } = splits();
  const target = ids[at + step];
  if (target) moveTab(activeTab, groups.find((g) => g.id === target)?.tabs.length ?? 0, target);
  else splitTab(activeTab, activeGroup, step > 0 ? "right" : "left");
}

/** Split view n (1 = the first, in reading order). */
export function focusSplit(n: number) {
  const id = splits().ids[n - 1];
  if (id) ui().focusGroup(id);
}

function openNoteView() {
  const view = ui().view;
  return view?.kind === "note" ? view.id : null;
}

export const APP_SHORTCUTS: Shortcut[] = [
  // Create
  { id: "new-note", group: "Create", label: "New note", keys: ["Mod+N"], run: newNote },
  { id: "new-todo", group: "Create", label: "New todo", keys: ["Mod+Shift+A"], run: () => ui().openQuickAdd(ui().selectedFolderId ? { folderId: ui().selectedFolderId! } : {}) },
  { id: "new-folder", group: "Create", label: "New folder", keys: ["Mod+Shift+N"], run: newFolder },
  // Find
  { id: "quick-open", group: "Find", label: "Quick open", keys: ["Mod+P", "Mod+O"], run: () => ui().setSearchOverlay(true) },
  {
    id: "find",
    group: "Find",
    label: "Find in note (elsewhere: search)",
    keys: ["Mod+F"],
    // To the note of the active split view (another one may be open next to it).
    run: () => {
      const id = openNoteView();
      if (id) window.dispatchEvent(new CustomEvent("find-in-note", { detail: id }));
      else ui().setSearchOverlay(true);
    },
  },
  {
    id: "search",
    group: "Find",
    label: "Search",
    keys: ["Mod+Shift+F"],
    // The search popup (the Search page until 1.9); already open: back to its search box.
    run: () => {
      if (ui().searchOverlay) window.dispatchEvent(new Event("focus-search"));
      else ui().setSearchOverlay(true);
    },
  },
  // Go to
  { id: "go-overview", group: "Go to", label: "Overview", keys: ["Mod+Shift+D"], run: () => ui().setView({ kind: "overview" }) },
  { id: "go-all", group: "Go to", label: "Todos", keys: ["Mod+Shift+L"], run: () => ui().setView({ kind: "all" }) },
  {
    id: "go-worklog",
    group: "Go to",
    label: "Work log",
    keys: [],
    // On the Overview since 2.0 (its third switch).
    run: () => {
      useOverviewView.getState().set({ mode: "worklog" });
      ui().setView({ kind: "overview" });
    },
  },
  { id: "go-settings", group: "Go to", label: "Settings", keys: ["Mod+,"], run: () => ui().openSettings() },
  { id: "back", group: "Go to", label: "Back", keys: mac(["Ctrl+-"], ["Alt+ArrowLeft"]), run: () => ui().goBack() },
  { id: "forward", group: "Go to", label: "Forward", keys: mac(["Ctrl+Shift+-"], ["Alt+ArrowRight"]), run: () => ui().goForward() },
  // Tabs
  { id: "next-tab", group: "Tabs", label: "Next tab", keys: mac(["Mod+Alt+ArrowRight", "Ctrl+Tab"], ["Ctrl+PageDown", "Ctrl+Tab"]), run: () => cycleTab(1) },
  { id: "previous-tab", group: "Tabs", label: "Previous tab", keys: mac(["Mod+Alt+ArrowLeft", "Ctrl+Shift+Tab"], ["Ctrl+PageUp", "Ctrl+Shift+Tab"]), run: () => cycleTab(-1) },
  {
    id: "close-tab",
    group: "Tabs",
    label: "Close tab",
    keys: ["Mod+W"],
    run: () => ui().activeTab && ui().closeTab(ui().activeTab!),
  },
  { id: "reopen-tab", group: "Tabs", label: "Reopen closed tab", keys: ["Mod+Shift+T"], run: () => ui().reopenClosedTab() },
  // Loaded when used: it reads plugin pages (the registry imports the plugins, which import this file).
  { id: "reload-page", group: "Tabs", label: "Reload or refresh the page", keys: ["Mod+R"], run: () => void import("./pageReload").then((m) => m.reloadPage()) },
  {
    id: "close-split-tabs",
    group: "Tabs",
    label: "Close all tabs in this split view",
    keys: [],
    run: () => ui().closeAllTabs(ui().activeGroup),
  },
  // Split views
  { id: "split-right", group: "Split views", label: "Split right", keys: ["Mod+\\"], run: () => ui().activeTab && ui().splitTab(ui().activeTab!, ui().activeGroup, "right") },
  { id: "split-down", group: "Split views", label: "Split down", keys: [], run: () => ui().activeTab && ui().splitTab(ui().activeTab!, ui().activeGroup, "bottom") },
  { id: "move-tab-next-split", group: "Split views", label: "Move tab to the next split view", keys: mac(["Mod+Ctrl+ArrowRight"], ["Mod+Alt+ArrowRight"]), run: () => moveTabToSplit(1) },
  { id: "move-tab-previous-split", group: "Split views", label: "Move tab to the previous split view", keys: mac(["Mod+Ctrl+ArrowLeft"], ["Mod+Alt+ArrowLeft"]), run: () => moveTabToSplit(-1) },
  { id: "focus-next-split", group: "Split views", label: "Focus the next split view", keys: [], run: () => focusSplit(splits().at + 2) },
  { id: "focus-previous-split", group: "Split views", label: "Focus the previous split view", keys: [], run: () => focusSplit(splits().at) },
  // Windows (VS Code has no default keys for these either)
  { id: "move-tab-new-window", group: "Windows", label: "Move tab to a new window", keys: [], run: () => ui().activeTab && ui().moveTabToNewWindow(ui().activeTab!) },
  { id: "move-tab-main-window", group: "Windows", label: "Move tab to the main window", keys: [], run: () => ui().activeTab && ui().moveTabToWindow(ui().activeTab!, MAIN_WINDOW) },
  // Note
  {
    id: "rename-note",
    group: "Note",
    label: "Rename note",
    keys: ["F2"],
    run: () => {
      const id = openNoteView();
      if (!id) return;
      showSidebar();
      ui().requestRename(`n:${id}`);
    },
  },
  {
    id: "reveal-note",
    group: "Note",
    label: "Show note in explorer",
    keys: ["Mod+Shift+E"],
    run: () => {
      const id = openNoteView();
      if (!id) return;
      showSidebar();
      ui().revealInExplorer(`n:${id}`);
    },
  },
  // General
  {
    id: "highlight",
    group: "Editor",
    label: "Highlight the selected text",
    keys: ["Mod+Shift+H"],
    // The note editor that has the focus does it (NoteEditor listens).
    run: () => void window.dispatchEvent(new CustomEvent("editor-command", { detail: "highlight" })),
  },
  {
    id: "underline",
    group: "Editor",
    label: "Underline",
    keys: ["Mod+U"],
    run: () => void window.dispatchEvent(new CustomEvent("editor-command", { detail: "underline" })),
  },
  { id: "toggle-sidebar", group: "General", label: "Show or hide the sidebar", keys: ["Mod+B"], run: () => void ui().updateSetting("sidebarHidden", !ui().settings.sidebarHidden) },
  { id: "shortcuts-help", group: "General", label: "All keyboard shortcuts", keys: ["Mod+/"], run: () => ui().setShortcutsHelp(!ui().shortcutsHelp) },
];

/** Tab n of the active split view: ⌃1–⌃9 (Alt on Windows/Linux), 0 = the last one. */
const TAB_KEY = isMac ? "Ctrl" : "Alt";
const TAB_COMBOS = Array.from({ length: 10 }, (_, n) => `${TAB_KEY}+${n}`);
/** Split view 1–8: ⌘1–⌘8. */
const SPLIT_COMBOS = Array.from({ length: 8 }, (_, i) => `Mod+${i + 1}`);

export const FIXED_SHORTCUTS: FixedShortcut[] = [
  { group: "Tabs", label: "Go to tab 1–9 (0 = the last one)", display: `${shortcutLabel(`${TAB_KEY}+1`)} – ${shortcutLabel(`${TAB_KEY}+9`)}, ${shortcutLabel(`${TAB_KEY}+0`)}`, combos: TAB_COMBOS },
  { group: "Split views", label: "Go to split view 1–8", display: `${shortcutLabel("Mod+1")} – ${shortcutLabel("Mod+8")}`, combos: SPLIT_COMBOS },
  // The note editor's own keys (Milkdown's): listed so they can be found; not reserved, since they only act while typing in a note.
  { group: "Editor", label: "Bold", display: shortcutLabel("Mod+B"), combos: [] },
  { group: "Editor", label: "Italic", display: shortcutLabel("Mod+I"), combos: [] },
  { group: "Editor", label: "Strikethrough", display: shortcutLabel("Mod+Alt+X"), combos: [] },
  { group: "Editor", label: "Inline code", display: shortcutLabel("Mod+E"), combos: [] },
  { group: "Editor", label: "Heading 1–6", display: `${shortcutLabel("Mod+Alt+1")} – ${shortcutLabel("Mod+Alt+6")}`, combos: [] },
  { group: "Editor", label: "Plain text", display: shortcutLabel("Mod+Alt+0"), combos: [] },
  { group: "Editor", label: "Bulleted list", display: shortcutLabel("Mod+Alt+8"), combos: [] },
  { group: "Editor", label: "Numbered list", display: shortcutLabel("Mod+Alt+7"), combos: [] },
  { group: "Editor", label: "Quote", display: shortcutLabel("Mod+Shift+B"), combos: [] },
  { group: "Editor", label: "Code block", display: shortcutLabel("Mod+Alt+C"), combos: [] },
  { group: "Editor", label: "Indent / outdent a list item", display: `${shortcutLabel("Tab")} ${shortcutLabel("Shift+Tab")}`, combos: [] },
  { group: "Editor", label: "Line break in a paragraph", display: shortcutLabel("Shift+Enter"), combos: [] },
  { group: "General", label: "Close the panel on the right", display: shortcutLabel("Escape"), combos: ["Escape"] },
  {
    group: "General",
    label: "Zoom in / out / reset",
    display: [shortcutLabel("Mod+="), shortcutLabel("Mod+-"), shortcutLabel("Mod+0")].join(" "),
    combos: ["Mod+=", "Mod+-", "Mod+0", "Mod+Shift+="],
  },
];

/** Tab n of the active split view (1–9); 0: its last one. */
export function goToTabNumber(n: number) {
  const { activateTab } = ui();
  const tabs = activeGroupTabs();
  const tab = n === 0 ? tabs[tabs.length - 1] : tabs[n - 1];
  if (tab) activateTab(tab.id);
}

/** The fixed shortcuts the listener runs itself (the rest are handled elsewhere). */
export const FIXED_ACTIONS: { combo: string; run: () => void }[] = [
  ...TAB_COMBOS.map((combo, n) => ({ combo, run: () => goToTabNumber(n) })),
  ...SPLIT_COMBOS.map((combo, i) => ({ combo, run: () => focusSplit(i + 1) })),
];

/**
 * Runs a shortcut by id: an app shortcut, or "tab-<0–9>" (T3's page sends
 * these: it can't run Forgor's code itself).
 */
export function runShortcutById(id: string) {
  const tab = /^tab-([0-9])$/.exec(id);
  if (tab) return goToTabNumber(Number(tab[1]));
  return APP_SHORTCUTS.find((s) => s.id === id)?.run();
}

/** The combos a shortcut has now: the user's choice, else its defaults. */
export function keysOf(shortcut: Pick<Shortcut, "id" | "keys">, overrides: Record<string, string[]>): string[] {
  return overrides[shortcut.id] ?? shortcut.keys;
}

/** The first combo of an app shortcut as a label ("⌘N"), or "" when it has none. For hints and tooltips. */
export function useShortcutLabel(id: string): string {
  const overrides = useUI((s) => s.settings.shortcuts);
  const shortcut = APP_SHORTCUTS.find((s) => s.id === id);
  const first = shortcut ? keysOf(shortcut, overrides)[0] : undefined;
  return first ? shortcutLabel(first) : "";
}

/** Who already uses this combo (another shortcut's label), or null. */
export function usedBy(combo: string, shortcuts: Shortcut[], overrides: Record<string, string[]>, except?: string): string | null {
  const c = normalizeCombo(combo);
  for (const s of shortcuts) {
    if (s.id === except) continue;
    if (keysOf(s, overrides).some((k) => normalizeCombo(k) === c)) return s.label;
  }
  for (const f of FIXED_SHORTCUTS) if (f.combos.some((k) => normalizeCombo(k) === c)) return f.label;
  return null;
}
