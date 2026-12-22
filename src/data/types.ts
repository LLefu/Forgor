import type { BitbucketRepoRef } from "@/lib/bitbucket";
import type { JiraBoardRef } from "@/lib/jira";
import type { BitbucketAccount } from "@/platform/bitbucket";
import type { JiraAccount } from "@/platform/jira";
export type TodoStatus = "todo" | "in_progress" | "waiting" | "blocked" | "done";
export type Priority = 1 | 2 | 3 | 4;

export const STATUS_LABELS: Record<TodoStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  waiting: "Waiting",
  blocked: "Blocked",
  done: "Done",
};

export const PRIORITY_LABELS: Record<Priority, string> = {
  1: "P1 · Urgent",
  2: "P2 · High",
  3: "P3 · Medium",
  4: "P4 · None",
};

export interface Todo {
  id: string;
  title: string;
  description: string;
  status: TodoStatus;
  priority: Priority;
  /** Local calendar date, YYYY-MM-DD. */
  dueDate: string | null;
  /** Local time, HH:mm. Only meaningful with dueDate. */
  dueTime: string | null;
  /** "Do on / start" date, YYYY-MM-DD. The todo shows up in Today from this date. */
  startDate: string | null;
  estimateMin: number | null;
  rrule: string | null;
  /** Repeat relative to completion date instead of the due date. */
  recurFromCompletion: boolean;
  parentId: string | null;
  folderId: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  deletedAt: string | null;
  /** Set when the todo was created from a `- [ ]` line inside a note. */
  sourceNoteId: string | null;
  /** Set when a plugin made it from something of its own (a Slack message, a mail thread). */
  source: TodoSource | null;
  /** Computed: number of linked notes. */
  noteCount: number;
  /** Computed: subtasks total / done. */
  subtaskCount: number;
  subtaskDone: number;
}

/** Where a plugin's todo came from. One todo per `plugin` + `id`. */
export interface TodoSource {
  /** The plugin's id. */
  plugin: string;
  /** The plugin's own id for the thing (a thread, a message). */
  id: string;
  /** Where it lives on the web ("Open in …" in the todo's panel). */
  url: string | null;
  /** The tag shown on the todo ("Slack", "Gmail"); else the plugin's name. */
  label: string | null;
}

export interface Folder {
  id: string;
  /** Vault-relative path, e.g. "Clients/Acme". */
  path: string;
  /** Color id (lib/folderColors.ts); null = inherit from parent folder. */
  color?: string | null;
  /** The Jira boards linked to this folder (a project can have several). */
  jiraBoards?: JiraBoardRef[];
  /** The Bitbucket repositories linked to this folder (the Bitbucket plugin). */
  bitbucketRepos?: BitbucketRepoRef[];
  /** Uploaded icon (PNG data URL) shown instead of the folder symbol; not inherited by subfolders. */
  icon?: string | null;
}

export interface NoteMeta {
  id: string;
  path: string;
  title: string;
  folderId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NoteVersion {
  id: string;
  noteId: string;
  content: string;
  createdAt: string;
}

export interface TrashItem {
  id: string;
  kind: "note" | "folder" | "todo" | "file";
  title: string;
  originalPath: string | null;
  trashPath: string | null;
  deletedAt: string;
}

/** Sounds made in src-tauri/src/sound.rs, or none. */
export type NotificationSound = "chime" | "ping" | "pop" | "none";

/**
 * A theme the user made: hex colors per mode for the app's color tokens
 * (lib/themeTokens.ts); tokens left out follow Forgor's rules (accent from
 * primary…). A mode left out = the theme only comes in the other one.
 */
export interface CustomTheme {
  id: string;
  name: string;
  light?: Record<string, string>;
  dark?: Record<string, string>;
}

export interface Settings {
  theme: "system" | "light" | "dark";
  /** The soft variant of the light/dark theme ("Light (soft)", "Dark (soft)"; the `soft` class on <html>). */
  themeSoft: boolean;
  /** A plugin's color theme ("<plugin id>:<theme id>") or one of `customThemes` ("~custom:<id>"), plugins/themes.ts; null for the app's own colors. */
  themePreset: string | null;
  /** Themes the user made in Settings → Appearance (features/themes/ThemeEditor.tsx). */
  customThemes: CustomTheme[];
  /** How plugins are drawn (sidebar, tabs, cards): Forgor-style line icons, or the services' own logos where a plugin has one (`Plugin.favicon`). */
  pluginIcons: "forgor" | "original";
  /** Notion-style typing in notes: `"` + space = quote, `>` + space = toggle (else `>` is a quote, as in markdown). */
  notionTyping: boolean;
  /** Long lists of short items flow into columns in wide notes (features/editor/listColumns.ts). */
  listColumns: boolean;
  /** One click opens a preview tab that the next one-click open replaces (app/store.ts); off: every open gets its own tab. */
  previewTabs: boolean;
  /** Slack and Gmail links open in Forgor's own tabs while that plugin is on (app/links.ts); off: in the browser. */
  linksInForgor: boolean;
  /**
   * Sites in Forgor's own webviews (Slack, Gmail, Calendar, Meet, T3 Code, Hubspot, Proton Pass, Keeper)
   * that may open another app's links without asking (site → schemes, app/appLinks.ts). Browser tabs keep
   * theirs in the Browser plugin's `permissions`.
   */
  appLinksAllowed: Record<string, string[]>;
  archiveAfterDays: number;
  vaultPath: string | null;
  upcomingDays: number;
  allTasksSort: "due" | "priority" | "folder" | "created" | "title";
  allTasksShowDone: boolean;
  /** Highlight color id, see lib/accents.ts. */
  accent: string;
  /** User-added colors ("#rrggbb"), offered in every color picker. */
  customColors: string[];
  /** Widths (px) of the left sidebar and the right-hand detail panel. */
  sidebarWidth: number;
  panelWidth: number;
  /** Window zoom factor (1 = 100%), Ctrl/⌘ +/-. */
  zoom: number;
  /** Which plugins are enabled (plugin id → on). Filled from the flags below the first time (up to 0.5.1). */
  plugins: Record<string, boolean>;
  /** @deprecated Up to 0.5.1: the meetings plugin's on/off. Still written, so going back to 0.5.1 keeps the choice. */
  meetingsEnabled: boolean;
  /** Microphone device name; null = system default. */
  meetingMic: string | null;
  /** Language of the summary; speech in Dutch and English is recognized either way. */
  meetingLanguage: "auto" | "nl" | "en";
  /**
   * The explorer's own order, per folder (folder id; "" = top level): item ids
   * ("f:<id>" / "n:<id>") as dragged. Folders without one are sorted by name.
   */
  explorerOrder: Record<string, string[]>;
  /** T3 Code plugin: T3's page takes Forgor's colors and light/dark (plugins/code/theme.ts). */
  codeMatchTheme: boolean;
  /** Slack Forgor plugin: Slack's page takes Forgor's colors and light/dark, in Forgor only (plugins/slack-forgor/theme.ts). */
  slackMatchTheme: boolean;
  /** Gmail Forgor plugin: Gmail's page takes Forgor's colors and light/dark, in Forgor only (plugins/gmail-forgor/theme.ts). */
  gmailMatchTheme: boolean;
  /** Google Calendar plugin: Calendar's background is Forgor's, in Forgor only (plugins/google-calendar/theme.ts). */
  calendarMatchTheme: boolean;
  /** @deprecated Up to 0.5.1: the writing plugin's on/off (see `plugins`). */
  writingEnabled: boolean;
  /** @deprecated Up to 0.5.1: the Jira plugin's on/off (see `plugins`). */
  jiraEnabled: boolean;
  /** The connected Jira account; the API token itself is in the OS keychain. */
  /** The first of `jiraAccounts`, kept for going back to 1.3.1 (which knew one account). */
  jiraAccount: JiraAccount | null;
  /** Connected Jira accounts (email + token on a site), since 1.3.2. */
  jiraAccounts: JiraAccount[];
  /** Desktop notifications at all (Settings → Notifications). */
  notificationsEnabled: boolean;
  /** Kinds of notifications switched off, as "plugin:kind" (a plugin's panel). */
  notificationsMuted: string[];
  /** macOS: banners also while Forgor is the app in front, instead of the notice inside Forgor. */
  notificationsInFront: boolean;
  /** The sound Forgor plays with a notification (src-tauri/src/sound.rs). */
  notificationSound: NotificationSound;
  /** The connected Bitbucket account; the API token itself is in the OS keychain. */
  bitbucketAccount: BitbucketAccount | null;
  /** Connected Bitbucket accounts, since 1.3.2 (`bitbucketAccount` is the first, for 1.3.1). */
  bitbucketAccounts: BitbucketAccount[];
  /** Keyboard shortcuts the user changed: shortcut id → combos ([] = off). Others use their defaults (app/shortcuts.ts). */
  shortcuts: Record<string, string[]>;
  /** The left sidebar is hidden (Mod+B). */
  sidebarHidden: boolean;
  /** The sidebar's pages in the user's order: "overview", "all", "plugin:<id>"; [] = the default order (old keys like "today", "search", "worklog" are ignored). */
  sidebarOrder: string[];
  /** Sidebar pages the user hid (same keys as sidebarOrder; hold a page for a second to edit). */
  sidebarHiddenItems: string[];
  /** Community plugins switched off because they caused an error: plugin id → why (plugins/faults.ts). Cleared when the user switches the plugin on again. */
  pluginFaults: Record<string, { message: string; where: string; at: string }>;
}
