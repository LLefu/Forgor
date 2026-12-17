import type { ComponentType } from "react";
import type { Folder, Todo } from "@/data/types";
import type { ModelId } from "@/platform/models";
import type { WriteFn } from "@/platform/writing";

/**
 * A plugin: what it is (the manifest fields) and what it adds to the app
 * (the contribution points). The app only shows a contribution while its
 * plugin is enabled. Turning a plugin off never deletes its data.
 *
 * The built-in plugins live in src/plugins/<id>/ and are always installed;
 * the same shape is meant for community plugins later.
 */
export interface Plugin {
  id: string;
  name: string;
  /** One or two sentences: what it does. */
  description: string;
  version: string;
  author: string;
  icon: ComponentType<{ className?: string }>;
  /** The service's own logo (URL; a community plugin's `favicon.png` / `favicon.svg`), shown instead of `icon` when Settings → Appearance → Plugin icons is "Original". */
  favicon?: string;
  /** Shipped with the app (can be disabled, not removed). */
  builtIn?: boolean;
  /** Built-in only: left out of the plugins page's Disabled list until this time (ms); once on, it's always listed. */
  listedFrom?: number;
  /** Set on community plugins (installed in app data). */
  source?: "installed";
  /** Why it couldn't be loaded (it then contributes nothing). */
  error?: string;
  /** Parts of its definition that were ignored because they had the wrong shape (plugins/validate.ts). */
  warnings?: string[];
  /** The Forgor version it was made for (its manifest's `minAppVersion`). */
  minAppVersion?: string;
  /** Switched off after an error and not loaded: only its manifest is known until the user switches it on again. */
  deferred?: boolean;
  /** Its own CSS (styles.css), applied while it is enabled. */
  styles?: string;
  /** Other plugins that must be enabled for this one to work (by id). */
  requires?: string[];
  /** Apps it needs on this computer (built-in plugins only, not in the public API): shown under "Needs" like the models, offered when the plugin is switched on. */
  apps?: PluginAppNeed[];
  /** AI models it uses (Settings → AI models). Optional ones add something but aren't needed. */
  models?: { id: ModelId; optional?: boolean; for: string }[];

  // ---------------------------------------------------------------- contributions

  /** Its settings, shown in its panel on the Plugins page (stacked; use `Setting` from plugins/ui). */
  settings?: ComponentType;
  /** Items in the sidebar, below Todos (use `NavItem`). */
  sidebar?: ComponentType;
  /**
   * Built-in plugins only (sanitizeDefinition drops it; not in the public API): a row at the
   * bottom of the sidebar, above its buttons (Google Calendar's meeting bar). Also drawn in the
   * collapsed sidebar, inside `NavCompactContext`: draw an icon there.
   */
  sidebarBottom?: ComponentType;
  /**
   * Built-in plugins only (sanitizeDefinition drops it; not in the public API): a block at the
   * bottom of the sidebar, above the update notice, AI activity and `sidebarBottom` rows (the
   * Crinkle team). Also drawn in the collapsed sidebar, inside `NavCompactContext`.
   */
  sidebarShelf?: ComponentType;
  /**
   * Built-in plugins only (sanitizeDefinition drops it; not in the public API, 2.1.1): how an Overview row
   * without a client (one of this plugin's items, or a todo it made) gets one. Linking is for everything
   * from the same place (a sender, a channel, a repository), so later ones go there too.
   */
  overviewAssign?: (row: OverviewRow) => OverviewAssign | null;
  /**
   * Built-in plugins only (sanitizeDefinition drops it; not in the public API): results in the
   * search popup (⌘P / ⇧⌘F), in a section with this title, only while no filter is picked
   * (the Browser's favourites, history and open tabs).
   */
  searchResults?: { title: string; find: (text: string) => Promise<PluginSearchResult[]> };
  /** Its pages, by name; opened with `{ kind: "plugin", plugin: id, page, param }`. */
  pages?: Record<string, PluginPage>;
  /** Its right-hand panels, by name; opened with `openPluginPanel({ plugin: id, panel, param })`. */
  panels?: Record<string, ComponentType<{ param: string; fromFolder: string | null }>>;
  /** A section in a folder's panel. */
  folderSection?: ComponentType<{ folder: Folder }>;
  /** A section in a todo's panel, below its description (e.g. the thread a todo was made from: check `todo.source`). Since 2.1.0. */
  todoSection?: ComponentType<{ todo: Todo }>;
  /**
   * Buttons on the Overview page while a client (a top-level folder) is picked, next to the
   * All work | Waiting on you switch: a hook returning what to show (nothing: [] or null).
   * `folderIds` is the client and every folder below it. Since 2.0.0.
   */
  useOverviewActions?: (client: { folder: Folder; folderIds: string[] }) => OverviewAction[] | null;
  /**
   * A section at the top of the Overview's list (All work / Waiting on you), above the switch. Drawn only
   * for plugins that have it. `client` is the picked client (null = All), `folderIds` it and its subfolders.
   * Since 2.1.0.
   */
  overviewTop?: ComponentType<{ client: Folder | null; folderIds: string[] | null }>;
  /**
   * The plugin's own priority for the Overview's rows: a small label on the rows it ranks (with a tooltip)
   * and a sort choice named `label` next to the default one. Neither shows without such a plugin.
   * `useRanks` is a hook (runs in a component of its own) given the rows; it returns uid → rank. Since 2.1.0.
   */
  overviewPriority?: { label: string; useRanks: (rows: OverviewRow[]) => Record<string, OverviewRank> | null | undefined };
  /** Folder notes (`Acme/Acme.md`, lib/folderNote.ts) are the folders' own text while this plugin is on: hidden from the explorer and folder lists, renamed with their folder, opening the folder's page. */
  folderNotes?: boolean;
  /** Clicking a folder opens this page of the plugin (with the folder id as param) instead of the folder panel; null: the panel. */
  folderView?: (folder: Folder) => string | null;
  /** In a note's top bar: before the folder path, and buttons on the right. */
  /** Parts of a note's top: before the folder path, buttons, and (since 1.3.2) full width above the title. */
  noteHeader?: { breadcrumb?: ComponentType<NoteHeaderProps>; actions?: ComponentType<NoteHeaderProps>; top?: ComponentType<NoteHeaderProps> };
  /** Gives the editor its AI writing tools (selection toolbar, "Ask AI"). null while not usable (e.g. no model). */
  useWriter?: () => WriteFn | null;
  /** Always mounted while enabled (dialogs it opens from anywhere). */
  hosts?: ComponentType[];
  /** Runs in the main window while enabled; returns how to stop. */
  start?: () => () => void;
  /** Why it can't be disabled right now (e.g. "Stop the recording first"), or null. */
  disableBlocked?: () => string | null;
  /** First parts of query keys that are remote: not refreshed on every local change, they refresh on their own. */
  remoteQueries?: string[];
  /** The kinds of desktop notifications it sends (app/notifications.ts); its panel shows a switch for each. */
  notifications?: PluginNotificationKind[];
  /** Keyboard shortcuts (main window, while enabled); listed in Settings → Shortcuts under its name, where the user can change them. */
  shortcuts?: PluginShortcut[];
  /** Things the AI chat may search and the user may attach to a question ("@"): tickets, pull requests… */
  chat?: PluginChatSource;
  /** Its things (tickets, pull requests…) as a structured list other plugins can show (plugins/items.ts). */
  items?: PluginItemSource;
  /** Additions to the note editor (plugins/editor.tsx): code block previews, "/" items, drag-handle menu items. */
  editor?: PluginEditor;
  /** Color themes, offered in Settings → Appearance (plugins/themes.ts). */
  themes?: PluginTheme[];
}

/** App color tokens (`background`, `primary`, `p1`… or with "--"), see THEME_TOKENS in plugins/themes.ts. */
export type ThemeTokens = Record<string, string>;

export interface PluginTheme {
  id: string;
  name: string;
  /** A theme with only one mode always uses it (it doesn't follow the system). */
  light?: ThemeTokens;
  dark?: ThemeTokens;
}

export type CodeBlockRenderer = ComponentType<{ code: string; setCode?: (code: string) => void }>;

export interface PluginEditor {
  /** A preview under code blocks of these languages (lowercase): { mermaid: ({ code, setCode }) => <Diagram … /> }. */
  codeBlockRenderers?: Record<string, CodeBlockRenderer | { component: CodeBlockRenderer; collapsed?: boolean }>;
  /** Items in the "/" menu, under the plugin's name. */
  slashItems?: PluginSlashItem[];
  /** Items in a block's menu (click the drag handle). */
  blockMenuItems?: PluginBlockMenuItem[];
}

export interface PluginSlashItem {
  id: string;
  label: string;
  /** SVG markup (24×24, stroke currentColor), like the app's own items. */
  icon?: string;
  /** Extra words the menu matches: "chart diagram". */
  keywords?: string;
  run: (editor: PluginEditorApi) => void | Promise<void>;
}

export interface PluginBlockMenuItem {
  id: string;
  label: string;
  /** Only for some blocks (default: all). */
  show?: (block: PluginBlock) => boolean;
  run: (block: PluginBlock, editor: PluginEditorApi) => void | Promise<void>;
}

/** The note being edited, for a plugin's editor items. */
export interface PluginEditorApi {
  noteId: string;
  /** Path in the notes folder. */
  notePath: string;
  /** Insert markdown where the cursor is (it replaces the selection). */
  insertMarkdown: (markdown: string) => void;
  /** The selected text (plain). */
  selectedText: () => string;
}

/** One block of the note (a paragraph, list item, code block…). */
export interface PluginBlock {
  /** "paragraph", "heading", "code_block", "list_item", "blockquote", "toggle", "table", "image-block"… */
  type: string;
  /** The block as markdown. */
  markdown: string;
  /** Replace the block with other markdown (one undo step). */
  replaceWith: (markdown: string) => void;
}

export interface PluginItemSource {
  /** What one item is: "Jira ticket". */
  kind: string;
  /** Everything there is now; called often (return cached data: queryClient.fetchQuery with a staleTime), [] while not set up. */
  items: () => Promise<PluginItem[]>;
}

export type ItemRole = "assignee" | "reviewer" | "author";

export interface PluginItem {
  /** Unique within the plugin. */
  id: string;
  title: string;
  /** A short reference: "NZP-41", "web#12". */
  key?: string | null;
  /** As the source names it: "In Progress", "Review requested". */
  status?: string | null;
  /** Finished (resolved, merged…). Sources keep finished items about 7 days, so "done" can be told from "gone". */
  done?: boolean;
  /** When it was finished (ISO), with `done`. */
  doneAt?: string | null;
  /** What I am on it. */
  role?: ItemRole | null;
  /** It waits for me now (a review I'm asked for, a ticket assigned to me, a mail to answer). */
  needsMe?: boolean;
  /** ISO dates. */
  createdAt?: string | null;
  updatedAt?: string | null;
  /** YYYY-MM-DD */
  dueDate?: string | null;
  /** Estimated (remaining) time in minutes. */
  estimateMin?: number | null;
  /** Priority on Forgor's scale (1 urgent, 2 high, 3 medium, 4 none), with the source's own name in `priorityLabel` ("Highest"). Since 2.0.0. */
  priority?: 1 | 2 | 3 | 4 | null;
  priorityLabel?: string | null;
  /** The branch it's about (a pull request's source branch), so it can be tied to a ticket without the key in its title. Since 2.1.0. */
  branch?: string | null;
  /** The folder it belongs to (a client/project). */
  folderId?: string | null;
  /** Where it lives on the web. */
  url?: string | null;
  /** Shows it in the app (a page or panel). */
  open: () => void;
}

export interface PluginChatSource {
  /** What one item is, for the model and the "@" list: "Jira ticket". */
  kind: string;
  /** Everything it may use now (from cached queries: called for every question). Empty while not set up. */
  items: () => Promise<PluginChatItem[]>;
}

export interface PluginChatItem {
  /** Unique within the plugin ("NZP-41"). */
  id: string;
  /** "NZP-41 Dashboard load time" */
  title: string;
  /** What the model reads: status, description, dates… (plain text, keep it short). */
  text: string;
  /** The folder it belongs to (a linked board or repo), so "for project X" finds it. */
  folderId?: string | null;
  /** Shows it (a panel, a page). */
  open: () => void;
  /** More text when the user attaches it ("@"): the description, latest comments… (may fetch). */
  detail?: () => Promise<string>;
}

export interface PluginShortcut {
  /** Unique within the plugin ("start-recording"). */
  id: string;
  /** "Start or stop recording" */
  label: string;
  /** Default combos, e.g. ["Mod+Shift+R"] (Mod = ⌘ on macOS, Ctrl elsewhere). Leave empty to let the user pick. A combo the app already uses is skipped. */
  keys?: string[];
  run: () => void | Promise<void>;
}

/** An app a built-in plugin needs (T3 Code for the T3 Code plugin). */
export interface PluginAppNeed {
  name: string;
  /** What it's for ("the chats with your coding agents"). */
  for?: string;
  /** Where to get it. */
  url: string;
  /** Whether it's installed. */
  check: () => Promise<boolean>;
}

export interface PluginNotificationKind {
  /** Used with notifyNew / notify (e.g. "review"). */
  kind: string;
  /** "New review requests" */
  label: string;
  /** When it notifies, in one sentence. */
  hint?: string;
  /** Its own options (e.g. which comments), shown under its switch while it's on. */
  settings?: ComponentType;
}

export interface PluginPage {
  /** The tab's label and icon (may depend on `param`). */
  /** `live` (built-in plugins only, not in the public API): the tab is highlighted, e.g. the Meet tab during a call. */
  /** `image` (built-in plugins only, not in the public API): a picture drawn instead of the plugin's icon (a browser tab's site icon). */
  /** `sound` (built-in plugins only, not in the public API): a speaker on the tab while the page plays sound or is muted; clicking it runs `toggle` (a browser tab's mute). */
  useTab: (param: string | undefined) => { label: string; icon: ComponentType<{ className?: string }>; live?: boolean; image?: string; sound?: TabSound };
  component: ComponentType<{ param: string | undefined }>;
  /**
   * What the page is about while it's the tab in front, for the work log
   * (app/workLog.ts; since 2.0): the folder (client) it belongs to and a
   * stable `ref` (a ticket key…). A hook, like `useTab`. Without it the work log
   * still notes the page by its tab label, without a folder.
   */
  useWorkSubject?: (param: string | undefined) => WorkSubjectInfo | null;
  /**
   * Built-in plugins only (sanitizeDefinition drops it): the page exists once.
   * Opening it with a param hands the param to this and shows the one tab
   * without it (a Slack notification opens its conversation in the Slack tab
   * instead of a second tab steering the same webview).
   */
  routeParam?: (param: string) => void;
  /**
   * Built-in plugins only (sanitizeDefinition drops it): the param the page gets when it's
   * opened without one (the sidebar's Browser → the browser tab used last, or a new one).
   */
  defaultParam?: () => string;
  /**
   * Built-in plugins only (sanitizeDefinition drops it): while this page's tab is the one
   * shown in its split view, a + right after it opens another of these (a new browser tab).
   */
  newTab?: { label: string; run: () => void };
  /** Built-in plugins only (sanitizeDefinition drops it): extra items in the tab's right-click menu (Slack's Reload), or a function of the tab's param giving them (read when the menu opens: a browser tab's Mute / Unmute). */
  tabMenu?: TabMenuItem[] | ((param: string | undefined) => TabMenuItem[]);
}

/** One item of a page's tab menu (`tabMenu`). */
export interface TabMenuItem {
  label: string;
  run: () => void | Promise<void>;
  /** What ⌘R runs on this page (it has no refresh button of its own). */
  reload?: boolean;
}

/** A tab's speaker (`useTab`'s `sound`): shown while `playing` or `muted`. */
export interface TabSound {
  playing: boolean;
  muted: boolean;
  toggle: () => void;
}

/** A page's tab menu items for this param (`tabMenu` is a list or a function of the param). */
export function tabMenuOf(page: Pick<PluginPage, "tabMenu"> | undefined, param: string | undefined): TabMenuItem[] {
  const menu = page?.tabMenu;
  return typeof menu === "function" ? menu(param) : (menu ?? []);
}

/** One result a plugin adds to the search popup (`searchResults`). */
export interface PluginSearchResult {
  id: string;
  title: string;
  /** Grey text on the right (an address, "Open tab"). */
  detail?: string;
  /** A picture instead of the plugin's icon (a site's icon). */
  image?: string;
  open: () => void;
}

/** What `overviewAssign` offers for a row: built-in plugins only. */
export interface OverviewAssign {
  /** What gets linked, for the button and notice: "mail from acme.nl", "#techniek". */
  what: string;
  /** More text naming a client (a sender's address, a channel), for the suggestion. */
  hints?: string[];
  /** Links it to the folder; resolves with how to undo that. */
  assign(folderId: string): Promise<() => Promise<void>>;
}

/** A row of the Overview as `overviewPriority.useRanks` sees it. Since 2.1.0. */
export interface OverviewRow {
  /** "todos:<todo id>" or "<plugin id>:<item id>": the key of the returned ranks. */
  uid: string;
  /** "todos" or the plugin whose item it is. */
  source: string;
  /** The todo's or item's own id. */
  id: string;
  /** The todo (todos only). */
  todo: Todo | null;
  title: string;
  key: string | null;
  needsMe: boolean;
  done: boolean;
  dueDate: string | null;
  priority: 1 | 2 | 3 | 4 | null;
  folderId: string | null;
}

/** A plugin's priority for one row: lower `rank` = more important (sorted first); `label` shows on the row, `tooltip` on hover. Since 2.1.0. */
export interface OverviewRank {
  rank: number;
  label?: string | null;
  tooltip?: string | null;
}

/** A button on the Overview page for a client (see `Plugin.useOverviewActions`). */
export interface OverviewAction {
  label: string;
  /** Tooltip. */
  title?: string;
  /** Default: the plugin's own icon. */
  icon?: ComponentType<{ className?: string }>;
  run: () => void;
}

/** What a plugin page is about, for the work log (see `PluginPage.useWorkSubject`). */
export interface WorkSubjectInfo {
  /** Default: the tab's label. */
  title?: string;
  /** Default: the page's name. */
  kind?: string;
  /** Stable id of what it's about ("jira:NZP-41"), the same in every entry about it. */
  ref?: string | null;
  folderId?: string | null;
  /** Built-in plugins only (not in the public API): nothing is logged while this page is in front (a private browser tab). */
  unlogged?: boolean;
}

export interface NoteHeaderProps {
  note: { id: string; path: string; folderId: string | null };
  /** The note's editor (for writing tools). */
  editor: { hasSelection: () => boolean; runAI: (instruction: string) => void };
}

