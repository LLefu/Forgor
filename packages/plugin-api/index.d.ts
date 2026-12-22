/**
 * @forgor/plugin-api: the types of Forgor's plugin API.
 *
 * Self-contained (only needs React's types), so plugin projects outside the
 * Forgor repo can use it. It's the public contract: the app checks during its
 * own type-check that what it gives plugins still matches this file
 * (src/plugins/publicApi.check.ts).
 *
 * A plugin's main.js exports a PluginFactory:
 *
 *   import type { PluginFactory } from "@forgor/plugin-api";
 *   const plugin: PluginFactory = (api) => ({ pages: { … }, start: () => … });
 *   export default plugin;
 */
import type * as React from "react";

// ---------------------------------------------------------------- data

export interface Folder {
  id: string;
  /** Path in the notes folder, e.g. "Clients/Acme" ("" is the top level). */
  path: string;
  /** Color id or "#rrggbb"; null = inherit from the parent folder. */
  color?: string | null;
  /** Uploaded icon (PNG data URL) shown instead of the folder symbol. */
  icon?: string | null;
}

export interface NoteMeta {
  id: string;
  /** Path in the notes folder, e.g. "Clients/Acme/Kickoff.md". */
  path: string;
  title: string;
  folderId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type TodoStatus = "todo" | "in_progress" | "waiting" | "blocked" | "done";
export type Priority = 1 | 2 | 3 | 4;

export interface Todo {
  id: string;
  title: string;
  description: string;
  status: TodoStatus;
  /** 1 = highest, 4 = none. */
  priority: Priority;
  /** YYYY-MM-DD. */
  dueDate: string | null;
  /** HH:mm. */
  dueTime: string | null;
  startDate: string | null;
  estimateMin: number | null;
  rrule: string | null;
  recurFromCompletion: boolean;
  parentId: string | null;
  folderId: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  deletedAt: string | null;
  sourceNoteId: string | null;
  noteCount: number;
  subtaskCount: number;
  /** How many of its subtasks are done. Since 2.1.0 (was there before, untyped). */
  subtaskDone: number;
  /** Where the todo came from, when a plugin made it (a Slack message, a mail, a ticket…). Since 2.1.0. */
  source: TodoSource | null;
}

/**
 * Where a todo came from. Forgor shows it as a tag (the plugin's icon and `label`) on the todo's row and in
 * its panel, with an Open button for `url`. `plugin` is always the id of the plugin that set it: Forgor
 * fills it in, so a plugin can only mark todos as its own. Since 2.1.0.
 */
export interface TodoSource {
  plugin: string;
  /** The plugin's own id for the thing (a message ts, a thread id, an issue key), ≤ 500 characters. */
  id: string;
  /** Opened by the todo panel's Open button (Slack and Gmail links open in Forgor's tabs). ≤ 2000 characters. */
  url: string | null;
  /** Short text on the tag ("Slack", "Mail", "PROJ-12"), ≤ 40 characters; null shows the plugin's name. */
  label: string | null;
}

export type TodoInput = Partial<
  Pick<Todo, "title" | "description" | "status" | "priority" | "dueDate" | "dueTime" | "startDate" | "estimateMin" | "rrule" | "recurFromCompletion" | "parentId" | "folderId">
> & {
  /** Since 2.1.0: mark the todo as made from something of yours (`plugin` is set by Forgor); null removes the mark. */
  source?: { id: string; url?: string | null; label?: string | null } | null;
};

/** Notes and folders. Every change refreshes the app by itself. */
export interface NotesApi {
  listFolders(): Promise<Folder[]>;
  /** Every note, folder notes included (see `useNotes`). */
  listNotes(): Promise<NoteMeta[]>;
  getNoteMeta(id: string): Promise<NoteMeta | null>;
  /** The note's markdown body and front matter. */
  readNote(id: string): Promise<{ meta: NoteMeta; data: Record<string, unknown>; body: string } | null>;
  /** `folderPath` "" is the top level. */
  createNote(folderPath: string, title?: string, body?: string): Promise<NoteMeta>;
  writeNoteBody(id: string, body: string): Promise<NoteMeta | null>;
  /**
   * Change the note's front matter, leaving the body alone. Like JSON Merge
   * Patch: keys in `patch` are set, `null` removes one, the rest stay. `id`
   * and `created` belong to Forgor and are refused. Values are written as
   * YAML (strings, numbers, booleans, lists, objects). Returns the front
   * matter as written. Since 1.3.0.
   */
  writeNoteData(id: string, patch: Record<string, unknown>): Promise<Record<string, unknown>>;
  /**
   * Save a file in the `_attachments` folder next to the note (a free name is
   * picked when it's taken). `rel` is the link target relative to the note
   * (for markdown, or `cover:` in the front matter), `path` the path in the
   * notes folder. Since 1.3.0 (it already worked in 1.2).
   */
  saveAttachment(noteId: string, fileName: string, data: Uint8Array): Promise<{ rel: string; path: string }>;
  /**
   * An address to show an image at (`<img src>`), for a link relative to the note: `_attachments/cover.jpg`, a
   * markdown image's target, the note's `cover:`. Null when it isn't a png/jpg/gif/webp/avif file in the notes folder
   * (web addresses, absolute paths, paths leaving the notes folder or into dot-folders, SVG/HTML) or the file is
   * missing. Since 1.3.2.
   */
  attachmentUrl(noteId: string, rel: string): Promise<string | null>;
  renameNote(id: string, newTitle: string): Promise<NoteMeta | null>;
  moveNote(id: string, folderPath: string): Promise<NoteMeta | null>;
  trashNote(id: string): Promise<void>;
  createFolder(parentPath: string, name?: string): Promise<Folder>;
  /**
   * Rename or move: `newPath` is the full new path. While folder notes are in use, the folder note goes along and is
   * renamed with it (`Acme/Acme.md` → `Acme Corp/Acme Corp.md`), keeping its id.
   */
  relocateFolder(id: string, newPath: string): Promise<Folder | null>;
  trashFolder(id: string): Promise<void>;
  setFolderColor(id: string, color: string | null): Promise<void>;
  /**
   * Set the folder's icon from any image (a Blob/File or an image data URL);
   * it's scaled to a 128px PNG like an icon picked in the app. `null` removes
   * it. Since 1.3.0.
   */
  setFolderIcon(id: string, icon: Blob | string | null): Promise<void>;
  /** Notes that link to this one. */
  backlinks(noteId: string): Promise<NoteMeta[]>;
  /** The folder's own note (`Acme/Acme.md`), or null. Since 1.3.0. */
  getFolderNote(folderId: string): Promise<NoteMeta | null>;
  /** The folder's own note, made (empty) when it isn't there yet. Not for the top level. Since 1.3.0. */
  ensureFolderNote(folderId: string): Promise<NoteMeta>;
}

export interface TodosApi {
  listTodos(): Promise<Todo[]>;
  getTodo(id: string): Promise<Todo | null>;
  listSubtasks(parentId: string): Promise<Todo[]>;
  createTodo(input: TodoInput): Promise<Todo>;
  updateTodo(id: string, patch: TodoInput & { sortOrder?: number }): Promise<Todo | null>;
  setDone(id: string, done: boolean): Promise<Todo | null>;
  deleteTodo(id: string): Promise<void>;
  /**
   * The todo this plugin made from `sourceId` (its `source.id`), not in the Trash; the newest when there are
   * several; null when there's none. Use it before creating one, so a sync doesn't make doubles. Since 2.1.0.
   */
  findBySource(sourceId: string): Promise<Todo | null>;
  linkNote(todoId: string, noteId: string): Promise<void>;
  unlinkNote(todoId: string, noteId: string): Promise<void>;
  notesForTodo(todoId: string): Promise<NoteMeta[]>;
  todosForNote(noteId: string): Promise<Todo[]>;
}

// ---------------------------------------------------------------- app

/** What the main area shows. A plugin's pages are `{ kind: "plugin", plugin: <its id>, page, param }`. "overview" (the Overview page, with the work log on it) since 2.0.0; "today" is gone since 2.0.0 (opening it shows the Overview), and so is "search" (opening it shows the search popup). */
export type View =
  | { kind: "all" | "trash" | "settings" | "plugins" | "overview" }
  | { kind: "note"; id: string }
  | { kind: "plugin"; plugin: string; page: string; param?: string };

/** Part of the app's UI state (read it with `api.app.useUI(s => …)`). */
export interface AppState {
  /** What the focused split view shows (the user can split the main area, each part with its own tabs); null when nothing is open. */
  view: View | null;
  /** Every open tab, in all split views. A page or note is open in at most one tab. */
  tabs: { id: string; view: View }[];
  selectedFolderId: string | null;
  selectedTodoId: string | null;
  settings: { theme: "system" | "light" | "dark"; accent: string; plugins: Record<string, boolean> };
  setView(view: View): void;
  openFolder(id: string | null, opts?: { panel?: boolean }): void;
  openTodo(id: string | null): void;
  closePanel(): void;
}

/** A store hook: `useUI(selector)` in components, `useUI.getState()` anywhere. */
export interface AppStore {
  <T>(selector: (state: AppState) => T): T;
  getState(): AppState;
  subscribe(listener: (state: AppState, previous: AppState) => void): () => void;
}

export interface AppEvents {
  /** A folder was opened (explorer, breadcrumb, link…): its id. */
  "folder-open": string;
  /**
   * A todo was ticked off (also by recurring todos moving on), from anywhere: the list, a note's checkbox,
   * a plugin. `by` is the id of the plugin that did it through `api.data.todos`, null for the user/Forgor,
   * so a two-way sync can skip its own changes. Since 2.1.0.
   */
  "todo-completed": TodoEvent;
  /** A done todo was unticked. Since 2.1.0. */
  "todo-reopened": TodoEvent;
  /** A todo went to the Trash. Since 2.1.0. */
  "todo-deleted": TodoEvent;
}

/** Since 2.1.0. */
export interface TodoEvent {
  todo: Todo;
  /** The plugin that made the change through `api.data.todos`, or null. */
  by: string | null;
}

/** What a data hook returns (TanStack Query). */
export interface QueryResult<T> {
  data: T | undefined;
  isLoading: boolean;
  isFetched: boolean;
  error: unknown;
}

/** A query on the app's own TanStack Query client (api.app.useQuery / queryClient.fetchQuery). */
export interface QueryOptions<T> {
  /** Start it with your plugin id, and list that in `remoteQueries` when it fetches from the internet. */
  queryKey: readonly unknown[];
  queryFn: () => Promise<T>;
  enabled?: boolean;
  /** How long a result counts as fresh (ms). */
  staleTime?: number;
  /** Refetch on a timer (ms), e.g. 5 * 60_000. Paused while no Forgor window is focused (Forgor behind other apps or in the tray); background checks (notifications) belong in `start` with `fetchQuery`. */
  refetchInterval?: number;
  /** Refetch a stale result when a Forgor window is focused again. */
  refetchOnWindowFocus?: boolean;
}

export interface LiveQueryResult<T> extends QueryResult<T> {
  isFetching: boolean;
  refetch(): Promise<unknown>;
}

export type ModelId = "speech" | "speakers" | "language" | "search";

export interface WriteRequest {
  instruction: string;
  /** Selected markdown; empty = write at the cursor. */
  selection: string;
  /** The whole note. */
  document: string;
}

/** Streams the reply in pieces; aborting the signal stops it. */
export type WriteFn = (request: WriteRequest, signal: AbortSignal, onWarnings?: (warnings: string[]) => void) => AsyncIterable<string>;

// ---------------------------------------------------------------- components (the app's own)

type Icon = React.ComponentType<{ className?: string }>;

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "secondary" | "outline" | "ghost" | "destructive";
  size?: "default" | "sm" | "icon" | "icon-sm";
}

export interface UiApi {
  /** A sidebar entry; `target` is the view it opens. */
  NavItem: React.ComponentType<{ icon: Icon; label: string; target: View; count?: number; alert?: boolean; hint?: string; badge?: React.ReactNode; testId?: string }>;
  /**
   * True inside the collapsed sidebar (⌘B keeps a column of icons). Since 2.0.0.
   * NavItem handles it by itself (icon only, the label as a tooltip, `count`
   * as a dot, `badge` as an amber dot); a `sidebar` component that draws
   * something else should draw a 36px icon button while this is true.
   */
  useSidebarCollapsed(): boolean;
  /**
   * The window this component is drawn in. Forgor's extra windows (tabs moved
   * to a window of their own) are drawn by the main page into their own
   * document, so the global `window` and `document` are always the main
   * window's: in a second window, a listener on `window` (dragging, a
   * click outside a popup, keys) never hears anything. Use this one instead:
   * `const { window: win } = api.ui.useWindow(); useEffect(() => { win.addEventListener(…) }, [win])`.
   * `id` is "main" or the window's id. Since 2.1.0.
   */
  useWindow(): { id: string; isMain: boolean; window: Window; document: Document };
  /**
   * This plugin's icon as Forgor draws it in the sidebar, tabs and cards: its
   * Forgor-style icon (`icon.svg` / `icon.png`, or the `icon` component), or
   * its `favicon.png` / `favicon.svg` when the user chose "Original logos"
   * (Settings → Appearance → Plugin icons). Use it as `NavItem`'s `icon` so
   * your sidebar entry follows that choice. Since 1.6.0.
   */
  PluginIcon: Icon;
  /** One setting in a plugin's panel: label and hint above the control. */
  Setting: React.ComponentType<{ label: string; hint?: string; children?: React.ReactNode }>;
  Button: React.ComponentType<ButtonProps>;
  Input: React.ComponentType<React.InputHTMLAttributes<HTMLInputElement>>;
  Textarea: React.ComponentType<React.TextareaHTMLAttributes<HTMLTextAreaElement>>;
  Switch: React.ComponentType<{ checked?: boolean; onCheckedChange?(checked: boolean): void; disabled?: boolean; id?: string; className?: string; "aria-label"?: string }>;
  Select<T extends string>(props: { value: T; onChange(value: T): void; options: { value: T; label: string }[]; className?: string; "aria-label"?: string }): React.ReactElement;
  /** A modal: `<Dialog open onOpenChange={…}><DialogContent title="…">…</DialogContent></Dialog>`. */
  Dialog: React.ComponentType<{ open?: boolean; onOpenChange?(open: boolean): void; children?: React.ReactNode }>;
  DialogContent: React.ComponentType<{ title: string; className?: string; children?: React.ReactNode }>;
  Tooltip: React.ComponentType<{ content: React.ReactNode; children: React.ReactNode }>;
  /** Plain text with its web addresses (http(s)://, www.) as links that open in the browser. Since 1.3.2. */
  LinkText: React.ComponentType<{ text: string }>;
  /** One line, cut off with "…" where it doesn't fit; hovering then shows the whole text. Since 1.3.2. */
  TruncatedText: React.ComponentType<{ text: string; className?: string; testId?: string }>;
  /** A page's title row (use at the top of a page). */
  PageHeader: React.ComponentType<{ title: string; subtitle?: string; icon?: React.ReactNode; children?: React.ReactNode }>;
  /** A titled list section (as in a folder's panel). */
  Section: React.ComponentType<{ title: string; count?: number; tone?: "danger"; collapsible?: boolean; heading?: React.ReactNode; children: React.ReactNode }>;
  /** A folder's symbol (its icon, or the folder glyph in its color). */
  FolderGlyph: React.ComponentType<{ icon?: string | null; color: string | null; open?: boolean; className?: string }>;
  /** A folder's name with its color. */
  FolderLabel: React.ComponentType<{ folderId: string | null; fallback?: string | null; full?: boolean; className?: string }>;
  /** A folder's color (own or inherited) as a CSS color, or null. */
  useFolderColor(folderId: string | null | undefined): string | null;
  /** Ask for confirmation (never use window.confirm: it doesn't work in the macOS app). */
  confirmDialog(options: { title: string; message?: string; confirmLabel?: string; cancelLabel?: string; destructive?: boolean }): Promise<boolean>;
  /** An error toast. */
  showError(error: unknown, context?: string): void;
  /**
   * A note's editor, without the title and toolbar of a note tab: todos, "@" links, writing tools and plugins' editor
   * items all work, and it saves by itself. Since 1.3.0.
   */
  NoteEditor: React.ComponentType<{
    noteId: string;
    className?: string;
    /** Put the cursor in the note once it's shown (at its start). Since 1.3.2. */
    autoFocus?: boolean;
  }>;
  /** Props for anything that opens a note: a click opens it in a preview tab (the next one-click open replaces it; double-click keeps it), middle-click in a tab of its own. */
  noteLinkProps(noteId: string, after?: () => void): { onClick(): void; onMouseDown(e: React.MouseEvent): void; onAuxClick(e: React.MouseEvent): void };
  /** Join class names (falsy ones are skipped; later Tailwind classes win). */
  cn(...classes: (string | false | null | undefined)[]): string;
}

// ---------------------------------------------------------------- the API

/** A web service to sign in to (api.auth). Tokens are kept per plugin and per provider (client id, token address, scopes). */
export interface OAuthProvider {
  clientId: string;
  /** Only where the provider wants one for desktop apps (Google's "Desktop app" clients); it isn't secret there. */
  clientSecret?: string;
  /** The sign-in page: "https://accounts.google.com/o/oauth2/v2/auth". https only. */
  authUrl: string;
  /** Where codes become tokens: "https://oauth2.googleapis.com/token". https only. */
  tokenUrl: string;
  scopes: string[];
  /** Extra parameters for the sign-in page. Google only gives a refresh token with { access_type: "offline", prompt: "consent" }. */
  authParams?: Record<string, string>;
  /**
   * The tokens are in this object of the token answer instead of at its top: Slack's user tokens are in
   * "authed_user". One key, no dots. Where the answer has no such object (Slack's refresh answer), the top is read.
   * Since 1.3.2.
   */
  tokenPath?: string;
}

export interface AccessToken {
  accessToken: string;
  /** Milliseconds since the epoch. */
  expiresAt: number;
  /** What was granted (may be less than asked). */
  scope: string | null;
}

export interface CompleteOptions {
  /** How long the answer may get, in tokens (about ¾ of a word). Default 256, at most 1024. */
  maxTokens?: number;
  /** 0–1.5, default 0.2 (low: the same question gets the same answer). */
  temperature?: number;
  /** Your own system instruction instead of Forgor's "answer briefly". */
  system?: string;
  /**
   * The answer is exactly one of these (2–50 options; case doesn't matter in the model's answer, you get your own
   * spelling back): `["yes", "no"]`, a list of folder names. Name them in the prompt too.
   */
  choices?: string[];
  /** Stops it (the promise rejects). */
  signal?: AbortSignal;
  /** What the AI activity list shows, e.g. "Sorting thoughts" (default: the prompt's first line). */
  label?: string;
  /**
   * "interactive" for a call the user is waiting on (after a click): it goes ahead of waiting "background" calls
   * (never ahead of the one running). Default "background". Since 1.3.2.
   */
  priority?: "interactive" | "background";
}

export interface ModelsApi {
  /** Whether the model is downloaded (a boolean right away, not a Promise). Forgor never downloads one for a plugin: the user does, in your panel. */
  available(model: ModelId): boolean;
  /** The same as React state (changes when it's downloaded or deleted). */
  useAvailable(model: ModelId): boolean;
  language: {
    /**
     * A short answer from the local language model (Gemma 4 E4B: small, quick, good at short judgements and
     * suggestions, not at long reasoning). Needs `{ "id": "language", "for": "…", "optional": true }` in your
     * manifest's `models`, and the model downloaded (`available("language")`). It takes turns with Forgor's own AI
     * work (one at a time, first come first served; `priority: "interactive"` goes ahead of waiting background calls)
     * and is listed in the AI activity list, where the user can stop it. Stopped (by your `signal` or the user), it
     * rejects with an error named "AbortError": treat that as "no answer", not as a failure. Other failures (model not
     * listed or not downloaded, prompt too long) are ordinary errors. With `choices` it resolves to exactly one of
     * your strings. Fine to call from a background check (`api.notifications.poll`), also while Forgor is in the
     * tray. The prompt may be up to 48,000 characters.
     */
    complete(prompt: string, options?: CompleteOptions): Promise<string>;
  };
}

/** Small extra facts on a work log entry: text (≤ 500 characters), numbers, true/false, null; at most 20 keys. */
export type WorkDetail = Record<string, string | number | boolean | null>;

/** One entry of the work log. Since 2.0.0. */
export interface WorkEntry {
  id: string;
  /** "forgor" (the tab in front, recorded meetings) or the id of the plugin that added it. */
  source: string;
  /** What sort of work: "note", "page", "meeting", a plugin page's name ("issue", "pr"…), or a plugin's own kind ("agent", "script"…). */
  kind: string;
  title: string;
  /** What it was about, the same in every entry about it ("note:<id>", "jira:NZP-41"); null when there's nothing to point at. */
  ref: string | null;
  /** The folder (client, project) it belongs to; null when unknown. */
  folderId: string | null;
  /** ISO. */
  start: string;
  /** ISO. For work still going on: the last time it was seen (moves on about every minute). */
  end: string;
  /** The user's own attention (true), or work that ran by itself while they did something else (false: an agent run, a script). */
  attended: boolean;
  detail: WorkDetail | null;
}

/** What you pass to `record` / `begin`. Wrong values throw an error saying what's wrong. Since 2.0.0. */
export interface WorkInput {
  /** Up to 40 characters. */
  kind: string;
  /** Up to 200 characters. */
  title: string;
  /** Up to 200 characters; use the same ref for everything about one thing. */
  ref?: string | null;
  folderId?: string | null;
  /** ISO or milliseconds; default now. */
  start?: string | number;
  /** ISO or milliseconds, not in the future, at most 24 hours after `start`; default `start` (a moment). */
  end?: string | number;
  /** Default true. Pass false for work that ran by itself: it's listed apart and not counted as the user's time. */
  attended?: boolean;
  detail?: WorkDetail | null;
}

/** An entry for work that goes on (see `api.workLog.begin`). Since 2.0.0. */
export interface WorkHandle {
  /** Change what it's about while it goes on. */
  update(patch: { title?: string; ref?: string | null; folderId?: string | null; detail?: WorkDetail | null }): void;
  /** It's over (at `at`, default now). Calling it again does nothing. */
  end(at?: string | number): void;
}

/** What the tab in front is about, as your page tells the work log (`PluginPage.useWorkSubject`). Since 2.0.0. */
/** A row of the Overview as `overviewPriority.useRanks` sees it. Since 2.1.0. */
export interface OverviewRow {
  /** "todos:<todo id>" or "<plugin id>:<item id>": the key for your ranks. */
  uid: string;
  /** "todos" or the plugin the item is from. */
  source: string;
  /** The todo's or the item's own id. */
  id: string;
  /** The todo itself (todos only). */
  todo: Todo | null;
  title: string;
  key: string | null;
  needsMe: boolean;
  done: boolean;
  dueDate: string | null;
  priority: 1 | 2 | 3 | 4 | null;
  folderId: string | null;
}

/** Your priority for one Overview row: lower `rank` = more important. Since 2.1.0. */
export interface OverviewRank {
  rank: number;
  /** Shown on the row ("Now", "#2"), ≤ 20 characters. */
  label?: string | null;
  /** On hover: why. */
  tooltip?: string | null;
}

/** A button on the Overview page for a client (`useOverviewActions`). Since 2.0.0. */
export interface OverviewAction {
  label: string;
  /** Tooltip. */
  title?: string;
  /** Default: your plugin's icon. */
  icon?: Icon;
  run(): void | Promise<void>;
}

export interface WorkSubjectInfo {
  /** Default: the tab's label. */
  title?: string;
  /** Default: the page's name. */
  kind?: string;
  /** Stable id of what it's about ("jira:NZP-41"). */
  ref?: string | null;
  folderId?: string | null;
}

/** Since 2.0.0. */
export interface WorkLogApi {
  /** Entries in a period, oldest first: "YYYY-MM-DD" (local days, both included) or ISO times. Meetings included. */
  list(from: string, to?: string): Promise<WorkEntry[]>;
  /** The same as React state, refreshed as entries come in (undefined while loading). */
  useEntries(from: string, to?: string): WorkEntry[] | undefined;
  /** What Forgor is logging right now (null: the user is away, in another app, or nothing is open). */
  useNow(): { source: string; kind: string; title: string; ref?: string | null; folderId?: string | null } | null;
  /** Adds a finished entry (or a moment, without `end`); resolves with its id. */
  record(entry: WorkInput): Promise<string>;
  /**
   * Starts an entry for work that goes on (a run, a sync, a call): saved at once, its end moves along about every
   * minute until you call `end()` (if Forgor quits first, it ends where it was last seen). Pass `attended: false` for
   * work that runs by itself. Begun again with the same `ref` and `start` (after a reload), it continues that entry.
   */
  begin(entry: Omit<WorkInput, "end">): WorkHandle;
}

export interface PluginApi {
  /** This plugin's id (from its manifest). */
  id: string;
  /** The local AI models, since 1.3.2. */
  models: ModelsApi;
  /** The app's React (the one `require("react")` gives). */
  React: typeof React;
  app: {
    useUI: AppStore;
    /** Show one of this plugin's pages (`pages[page]`): where it's already open, else in a new tab of the focused split view. */
    openPage(page: string, param?: string): void;
    /** Show one of this plugin's panels (`panels[name]`) on the right, with `param`; null closes yours. Since 1.3.2. */
    openPanel(name: string | null, param?: string): void;
    /**
     * Forgor's own cover picker for a note (pick an image from its `_attachments` or upload one), as behind "Add cover"
     * above a note's title. Resolves when the cover is set or the user cancelled. Setting or removing a cover also
     * removes the old cover's `cover_…` keys (e.g. a `cover_url`/`cover_credit` your plugin wrote). Since 1.3.2.
     */
    chooseCover(noteId: string): Promise<void>;
    openNote(noteId: string): void;
    /**
     * Opens the folder's page (a plugin's `folderView`), else its panel on the right; null closes the panel.
     * `{ panel: true }` (since 1.3.0) always opens the panel.
     */
    openFolder(folderId: string | null, opts?: { panel?: boolean }): void;
    openTodo(todoId: string | null): void;
    /** The Plugins page with this plugin's panel (its settings). */
    openSettings(): void;
    /** Follow an app event; returns how to stop. */
    on<K extends keyof AppEvents>(event: K, cb: (payload: AppEvents[K]) => void): () => void;
    useEnabled(): boolean;
    queryClient: {
      invalidateQueries(filters?: { queryKey?: readonly unknown[] }): Promise<void>;
      /** The query's data: cached while fresh (`staleTime`), else fetched. For checks outside React (e.g. notifications). */
      fetchQuery<T>(options: QueryOptions<T>): Promise<T>;
    };
    /** A query on the app's client: shares its cache, refreshing and error handling with everything else using the same key. */
    useQuery<T>(options: QueryOptions<T>): LiveQueryResult<T>;
    useFolders(): QueryResult<Folder[]>;
    /**
     * Every note, folder notes (`Acme/Acme.md`) included: while a plugin uses `folderNotes` the app hides them from its
     * own lists, but this list doesn't. Leave them out yourself where they'd be in the way (a note whose folder has
     * the same name as the note, with `folderNotes` on).
     */
    useNotes(): QueryResult<NoteMeta[]>;
    useTodos(): QueryResult<Todo[]>;
    /**
     * Every enabled plugin's `items` (Jira tickets, pull requests, Slack conversations waiting for you, new emails (Gmail Forgor, since 1.8.0), yours…) as one list, refreshed every minute, on
     * focus and when folders change. A source that fails is left out and named in `errors`. Since 1.3.0.
     */
    useItems(): ItemsResult & { isLoading: boolean; refresh(): Promise<unknown> };
    /** The same once, outside React. Since 1.3.0. */
    listItems(): Promise<ItemsResult>;
    /**
     * Opens web links the way a todo's "Open N links" does: Slack and Gmail links in Forgor's own tabs (when the user
     * has those plugins on and "Open links in Forgor" set), all the others together in **one new window** of the default
     * browser. Duplicates are opened once; anything that isn't http(s) is skipped; above 10 links the user is asked
     * first (resolves without opening when they cancel). One link opens like any link. Since 2.1.1.
     */
    openLinks(urls: string[]): Promise<void>;
  };
  data: { notes: NotesApi; todos: TodosApi };
  /** This plugin's own small data, on this computer (not in the notes folder). JSON values. */
  storage: {
    get<T>(key: string, fallback: T): Promise<T>;
    set(key: string, value: unknown): Promise<void>;
    /** As React state: [value, set]. */
    useValue<T>(key: string, fallback: T): [T, (value: T) => Promise<void>];
  };
  /**
   * The work log (since 2.0.0): what the user worked on and when, kept on this computer. Forgor logs the tab in front
   * while a Forgor window is focused and the user isn't away (10 minutes without input anywhere on the computer), and
   * recorded meetings; plugins add their own (agent runs, syncs…). Every plugin can read every entry; what you add
   * always has your plugin's id as `source`. Give your pages a `useWorkSubject` so time on them gets a folder.
   */
  workLog: WorkLogApi;
  /**
   * Desktop notifications, for the kinds declared in `notifications` (each gets a
   * switch in the plugin's panel; Settings turns all of them off). Checks run in
   * the main window, also while Forgor is in the tray.
   */
  /**
   * Signing in to a web service for your plugin (Gmail, Outlook, GitHub…): OAuth 2 with PKCE in the system browser,
   * the flow for installed apps. Register a "desktop app" / "native app" client with the provider (redirect to
   * `http://127.0.0.1`, any port). The refresh token is kept in the OS keychain and never reaches your code; you get
   * short-lived access tokens, refreshed for you. The browser build signs in at once with fake tokens. Since 1.3.0.
   */
  auth: {
    /** An access token: cached or refreshed, else (unless `interactive: false`) after the user signs in. null: not signed in. */
    getToken(provider: OAuthProvider, opts?: { interactive?: boolean }): Promise<AccessToken | null>;
    /** `fetch` with `Authorization: Bearer …`; signs in first when needed (with `interactive: false` it fails instead). */
    fetch(provider: OAuthProvider, url: string, init?: RequestInit & { interactive?: boolean }): Promise<Response>;
    /** Stop waiting for the browser (for a "Cancel" button while signing in). */
    cancel(): Promise<void>;
    /** Forget the tokens. Access stays granted at the provider until the user removes it there. */
    signOut(provider: OAuthProvider): Promise<void>;
  };
  notifications: {
    /**
     * Notifies about the items not seen before (by id). The first call for a kind
     * only remembers what's there, unless `baseline` is false. Items left out stay
     * remembered. More than three at once become one notification (`summary`).
     * Returns the new ones.
     */
    notifyNew(kind: string, items: NotifyItem[], options?: { baseline?: boolean; summary?: (count: number) => { title: string; body: string } }): Promise<NotifyItem[]>;
    /** One notification now (if its kind is on). */
    notify(kind: string, notification: { title: string; body: string; open?: NotificationTarget }): Promise<void>;
    /** Runs `check` soon and then every `everyMs` (default 5 minutes); returns how to stop. Call it in `start`. */
    poll(check: () => Promise<void>, everyMs?: number): () => void;
  };
  ui: UiApi;
  lib: {
    basename(path: string): string;
    dirname(path: string): string;
    joinPath(...parts: string[]): string;
    effectiveFolderColor(folderId: string | null | undefined, folders: Folder[]): string | null;
    colorHex(id: string | null | undefined): string | null;
  };
  platform: {
    /** True in the desktop app, false in the browser build. */
    isTauri(): boolean;
    /** Open a link in the default browser. */
    openExternal(url: string): Promise<void>;
  };
}

export interface NotifyItem {
  /** Stable and unique within its kind (an id from the service). */
  id: string;
  title: string;
  body: string;
  /** What clicking it opens, in the notification history (the bell) and on the macOS notification itself: one of this plugin's pages and/or panels. */
  open?: NotificationTarget;
}

export interface NotificationTarget {
  page?: string;
  pageParam?: string;
  panel?: string;
  panelParam?: string;
}

// ---------------------------------------------------------------- what a plugin returns

export interface PluginNotificationKind {
  /** What you pass to api.notifications (e.g. "mention"). */
  kind: string;
  /** Its switch in the plugin's panel, e.g. "New mentions". */
  label: string;
  /** When it notifies, in one sentence. */
  hint?: string;
  /** Its own options (e.g. which comments), shown under its switch while it's on. Keep them in api.storage. */
  settings?: React.ComponentType;
}

export interface PluginPage {
  /** The tab's label (a hook: may use other hooks). Since 1.6.0 the tab's icon is always the plugin's own (`api.ui.PluginIcon`), so `icon` is no longer drawn; keep returning one for older Forgor versions. */
  useTab(param: string | undefined): { label: string; icon: Icon };
  component: React.ComponentType<{ param: string | undefined }>;
  /**
   * What the page is about while it's the tab in front, for the work log: the folder (client) and a stable `ref`. A
   * hook, like `useTab` (it may change its answer as data loads or the user picks something else on the page).
   * Without it, time on the page is logged by its tab label, without a folder. Since 2.0.0.
   */
  useWorkSubject?(param: string | undefined): WorkSubjectInfo | null;
}

export interface NoteHeaderProps {
  note: { id: string; path: string; folderId: string | null };
  editor: { hasSelection(): boolean; runAI(instruction: string): void };
}


/** Everything is optional. The app shows a plugin's parts only while it is enabled. */
export interface PluginDefinition {
  /** Shown on its card (else the manifest's icon file, else a puzzle piece). */
  icon?: Icon;
  /** Its settings, in its panel on the Plugins page (use api.ui.Setting). */
  settings?: React.ComponentType;
  /** Items in the sidebar, below Todos (use api.ui.NavItem; in the collapsed sidebar it draws only its icon, see api.ui.useSidebarCollapsed). */
  sidebar?: React.ComponentType;
  /**
   * Its pages by name; open them with api.app.openPage(name, param). On a Mac a two-finger sideways
   * swipe goes back / forward (since 2.0.0) unless something under the pointer scrolls sideways;
   * mark a part that uses sideways wheel itself (a canvas, a timeline) with `data-no-swipe`.
   */
  pages?: Record<string, PluginPage>;
  /** Right-hand panels by name. Since 2.0.0 Forgor puts them in a rounded card: draw an `aside` with your width, no border or background. */
  panels?: Record<string, React.ComponentType<{ param: string; fromFolder: string | null }>>;
  /** A section in a folder's panel. */
  folderSection?: React.ComponentType<{ folder: Folder }>;
  /**
   * A section in a todo's panel (under its details, above the subtasks), for every todo: draw nothing
   * (return null) for todos that aren't yours to add to, e.g. check `todo.source?.plugin`. Since 2.1.0.
   */
  todoSection?: React.ComponentType<{ todo: Todo }>;
  /**
   * Buttons on the Overview page while the user has a client (a top-level folder) picked, next to its
   * "All work | Waiting on you" switch: a hook returning the buttons for that client, [] or null for none.
   * `folderIds` is the client and every folder below it (link your things to any of them). The app draws them
   * (outline buttons with your plugin's icon unless you give one) and catches what `run` throws. Since 2.0.0.
   */
  useOverviewActions?(client: { folder: Folder; folderIds: string[] }): OverviewAction[] | null;
  /**
   * A section at the top of the Overview's list (All work / Waiting on you, not the work log), above its switch.
   * `client` is the picked client (a top-level folder; null = All), `folderIds` it and every folder below it.
   * Nothing is drawn for users without such a plugin; keep it small. Since 2.1.0.
   */
  overviewTop?: React.ComponentType<{ client: Folder | null; folderIds: string[] | null }>;
  /**
   * Your own priority for the Overview's rows. While your plugin is on, the Overview gets a sort choice named
   * `label` next to "Due" (ranked rows first, lowest `rank` first, unranked after in the usual order, done
   * last) and shows each ranked row's `label` (with `tooltip` on hover). `useRanks` is a hook, run in a
   * component of its own with the rows (top-level todos and items, not subtasks); return row uid → rank, or
   * null. Wrongly shaped entries are skipped; labels are cut at 20 characters. Since 2.1.0.
   */
  overviewPriority?: { label: string; useRanks(rows: OverviewRow[]): Record<string, OverviewRank> | null | undefined };
  /**
   * Folder notes: while your plugin is on, `Acme/Acme.md` is the folder "Acme"'s own text. It's hidden from the
   * explorer and the folder's note list, renamed when the folder is, and opening it (search, "@" links) shows the
   * folder's page. With your plugin off it's an ordinary note again. Since 1.3.0.
   */
  folderNotes?: boolean;
  /**
   * Clicking a folder opens this page of yours (the folder id as `param`) instead of the folder panel; null keeps the
   * panel. Give users a way to the panel too: `api.app.openFolder(id, { panel: true })`. Since 1.3.0.
   */
  folderView?(folder: Folder): string | null;
  /** In a note's top bar: before the folder path, and buttons on the right; `top` above the title. */
  noteHeader?: {
    breadcrumb?: React.ComponentType<NoteHeaderProps>;
    actions?: React.ComponentType<NoteHeaderProps>;
    /**
     * Full width above the note's title (under its cover), for a banner or a strip of your own. Several plugins'
     * parts are stacked. Render nothing (null) when you have nothing to show for this note. Since 1.3.2.
     */
    top?: React.ComponentType<NoteHeaderProps>;
  };
  /** Gives the editor AI writing tools (a hook; null while not usable). */
  useWriter?: () => WriteFn | null;
  /** Always mounted while enabled (e.g. dialogs it opens from anywhere). */
  hosts?: React.ComponentType[];
  /** Runs in the main window while enabled; return how to stop (listeners, timers). */
  start?: () => () => void;
  /** Why it can't be disabled right now, or null. */
  disableBlocked?: () => string | null;
  /** First parts of query keys that are remote (not refreshed on every local change). */
  remoteQueries?: string[];
  /** The kinds of desktop notifications it sends (api.notifications); its panel gets a switch for each. */
  notifications?: PluginNotificationKind[];
  /** Keyboard shortcuts (while enabled), listed in Settings → Shortcuts under the plugin's name; the user can change them. */
  shortcuts?: PluginShortcut[];
  /** Things the AI chat plugin may search, and the user may attach to a question with "@" (tickets, pull requests…). */
  chat?: PluginChatSource;
  /**
   * Additions to the note editor: previews under code blocks, items in the "/" menu and in a block's menu (click the
   * drag handle). Since 1.3.0. Plugins don't get Milkdown itself: these are the parts that stay stable.
   */
  editor?: PluginEditor;
  /**
   * Its things (tickets, mails…) as a structured list that other plugins can show (`api.app.useItems`). Since 1.3.0.
   */
  items?: PluginItemSource;
  /**
   * Color themes, offered as cards under Settings → Appearance → Theme while the plugin is on (a theme with only `dark` shows as a dark theme). Since 1.3.0.
   * An older Forgor ignores this.
   */
  themes?: PluginTheme[];
}

export interface CodeBlockRendererProps {
  /** The code inside the fence. */
  code: string;
  /** Replace the code (not the fence or language), as one undo step. Missing where the note can't be edited. Since 1.3.2. */
  setCode?: (code: string) => void;
}

export interface PluginEditor {
  /**
   * A preview under code blocks of a language: `{ mermaid: ({ code, setCode }) => <Diagram source={code} /> }`.
   * Languages are matched without case, and are offered in the code block's language picker (with your plugin's
   * name) while your plugin is on. It renders inside the app (all of `api.ui` works there, since 1.3.2); an error in
   * it is caught. It's drawn again, from scratch, after each change to the code.
   *
   * `setCode(code)` (since 1.3.2) replaces the block's code: the fence and language stay, and it's one undo step.
   * It's synchronous; your component is then drawn again with the new `code` (so `setCode` isn't the same function
   * between renders). It's missing (undefined) where the note can't be edited.
   *
   * `{ component, collapsed: true }` (since 1.3.2) starts the block with its code folded away under your preview;
   * the block's own Edit/Hide button opens it. Whether it's open isn't saved: a note opens folded again.
   */
  codeBlockRenderers?: Record<string, ComponentType<CodeBlockRendererProps> | { component: ComponentType<CodeBlockRendererProps>; collapsed?: boolean }>;
  /** Items in the "/" menu, in a group with your plugin's name. */
  slashItems?: PluginSlashItem[];
  /** Items in a block's menu (click the drag handle left of a block), under "Turn into". */
  blockMenuItems?: PluginBlockMenuItem[];
}

export interface PluginSlashItem {
  /** Unique within your plugin. */
  id: string;
  label: string;
  /** SVG markup (24×24, stroke="currentColor"), like the app's own items. Default: a plain plus. */
  icon?: string;
  /** More words that find it when typed after "/": "chart diagram". */
  keywords?: string;
  /** The "/" and what was typed after it are already gone. */
  run(editor: PluginEditorApi): void | Promise<void>;
}

export interface PluginBlockMenuItem {
  /** Unique within your plugin. */
  id: string;
  label: string;
  /** Show it only for some blocks (default: all). */
  show?(block: PluginBlock): boolean;
  run(block: PluginBlock, editor: PluginEditorApi): void | Promise<void>;
}

/** The open note, for your editor items. */
export interface PluginEditorApi {
  noteId: string;
  /** Path in the notes folder. */
  notePath: string;
  /** Insert markdown at the cursor (it replaces the selection). */
  insertMarkdown(markdown: string): void;
  /** The selected text, plain. */
  selectedText(): string;
}

/** One block of the note. */
export interface PluginBlock {
  /** "paragraph", "heading", "code_block", "list_item", "blockquote", "toggle", "table", "image-block"… */
  type: string;
  /** The block as markdown (a list item as a list of one). */
  markdown: string;
  /** Replace the block with other markdown: one undo step. */
  replaceWith(markdown: string): void;
}

export interface PluginItemSource {
  /** What one item is: "Jira ticket". */
  kind: string;
  /** Everything there is now. Called often: return cached data (api.app.queryClient.fetchQuery with a staleTime), [] while not set up. */
  items(): Promise<PluginItem[]>;
}

/** Leave out (or null) what your source doesn't have. */
export interface PluginItem {
  /** Unique within your plugin. */
  id: string;
  title: string;
  /** A short reference: "NZP-41", "web#12". */
  key?: string | null;
  /** As the source names it: "In Progress", "Review requested". */
  status?: string | null;
  /**
   * Finished (resolved, merged, answered…). Keep finished items about 7 days with `done: true` instead of dropping
   * them, so "done" can be told from "gone" (reassigned, deleted).
   */
  done?: boolean;
  /** When it was finished (ISO), with `done`. Since 1.3.1. */
  doneAt?: string | null;
  /** What I am on it. Since 1.3.1. */
  role?: "assignee" | "reviewer" | "author" | null;
  /** It waits for me now: a review I'm asked for, a ticket assigned to me, a mail to answer. Since 1.3.1. */
  needsMe?: boolean;
  /** ISO date-times. */
  createdAt?: string | null;
  updatedAt?: string | null;
  /** "YYYY-MM-DD" */
  dueDate?: string | null;
  /** Estimated (remaining) time in minutes. */
  estimateMin?: number | null;
  /** Priority on Forgor's scale (1 urgent, 2 high, 3 medium, 4 none), with the source's own name in `priorityLabel` ("Highest"). Since 2.0.0. */
  priority?: 1 | 2 | 3 | 4 | null;
  priorityLabel?: string | null;
  /** The branch it's about (a pull request's source branch), so it can be tied to a ticket without the key in its title. Since 2.1.0. */
  branch?: string | null;
  /** The folder it belongs to (a client or project): its top-level folder is the client. */
  folderId?: string | null;
  /** Where it lives on the web. */
  url?: string | null;
  /** Shows it in Forgor (your page or panel). */
  open(): void;
}

/** An item as `useItems` gives it: with where it comes from. */
export interface Item extends PluginItem {
  /** The plugin's id ("jira", "bitbucket") and name. */
  source: string;
  sourceName: string;
  /** The source's `kind`. */
  kind: string;
}

export interface ItemsResult {
  items: Item[];
  errors: { source: string; sourceName: string; message: string }[];
}

/** Forgor's color tokens (the CSS variables on <html>, also the Tailwind colors of theme.css). */
export type ThemeToken =
  | "background" | "foreground" | "sidebar" | "muted" | "muted-foreground" | "border" | "input" | "ring"
  | "accent" | "accent-foreground" | "primary" | "primary-foreground" | "destructive" | "success" | "warning"
  | "popover" | "p1" | "p2" | "p3" | "p4";

/**
 * Colors for one mode: any CSS color per token, with or without "--" (`background` or `--background`). Tokens left
 * out keep Forgor's own value, and `accent` / `accent-foreground` / `ring` follow `primary` unless set. With
 * `primary`, the user's highlight color is switched off while the theme is used; `primary-foreground` then defaults
 * to black or white, whichever reads best.
 */
export type ThemeTokens = Partial<Record<ThemeToken | `--${ThemeToken}`, string>>;

export interface PluginTheme {
  /** Unique within the plugin. While it's used, <html> has `data-theme-preset="<plugin id>:<id>"` for your styles.css. */
  id: string;
  /** Shown in the picker: "Vampire". */
  name: string;
  /** Give one or both. A theme with only one mode always uses it (it doesn't follow the system). */
  light?: ThemeTokens;
  dark?: ThemeTokens;
}

export interface PluginChatSource {
  /** What one item is, for the model and the "@" list: "Jira ticket". */
  kind: string;
  /** Everything it may use now. Called for every question: return cached data (api.app.queryClient.fetchQuery with a staleTime), [] while not set up. */
  items(): Promise<PluginChatItem[]>;
}

export interface PluginChatItem {
  /** Unique within the plugin. */
  id: string;
  title: string;
  /** What the model reads: status, dates, a short summary (plain text, keep it short). */
  text: string;
  /** The folder it belongs to, so "for project X" finds it. */
  folderId?: string | null;
  /** Shows it (your page or panel). */
  open(): void;
  /** More text when the user attaches it: description, latest comments… (may fetch). */
  detail?(): Promise<string>;
}

export interface PluginShortcut {
  /** Unique within the plugin ("open"). */
  id: string;
  /** What it does: "Open Hello". */
  label: string;
  /**
   * Default combos like ["Mod+Shift+H"]: modifiers Mod (⌘ on macOS, Ctrl elsewhere), Ctrl, Alt, Shift, then one
   * key (A–Z, 0–9, F1–F12, ArrowLeft, Enter, "/"…). Needs Mod, Ctrl or Alt, or an F-key. Leave it out to let the
   * user pick; a combo the app or another plugin already uses is skipped (the user can still give it one).
   */
  keys?: string[];
  run(): void | Promise<void>;
}

export type PluginFactory = (api: PluginApi) => PluginDefinition;

/** manifest.json */
export interface PluginManifest {
  /** Lowercase letters, digits and dashes; unique in the store. */
  id: string;
  name: string;
  /** x.y.z; raise it for every new version you publish. */
  version: string;
  author: string;
  description: string;
  /** The oldest Forgor version it works with. */
  minAppVersion?: string;
  /** Other plugins it needs (enabled along with it). */
  requires?: string[];
  /** AI models it uses. */
  models?: { id: ModelId; optional?: boolean; for: string }[];
}
