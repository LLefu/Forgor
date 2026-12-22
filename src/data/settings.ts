import { DEFAULT_ACCENT } from "@/lib/accents";
import type { SqlDriver } from "@/platform/types";
import type { Settings } from "./types";

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  themeSoft: false,
  themePreset: null,
  customThemes: [],
  pluginIcons: "original",
  notionTyping: false,
  listColumns: true,
  previewTabs: true,
  linksInForgor: true,
  appLinksAllowed: {},
  /** Days a completed todo stays before it goes to the Trash (the name is from when it went to the Archive). */
  archiveAfterDays: 7,
  vaultPath: null,
  upcomingDays: 14,
  allTasksSort: "due",
  allTasksShowDone: false,
  accent: DEFAULT_ACCENT,
  customColors: [],
  sidebarWidth: 260,
  panelWidth: 400,
  zoom: 1,
  plugins: {},
  meetingsEnabled: false,
  meetingMic: null,
  meetingLanguage: "auto",
  codeMatchTheme: true,
  slackMatchTheme: true,
  gmailMatchTheme: true,
  calendarMatchTheme: true,
  explorerOrder: {},
  writingEnabled: false,
  jiraEnabled: false,
  jiraAccount: null,
  jiraAccounts: [],
  bitbucketAccount: null,
  bitbucketAccounts: [],
  notificationsEnabled: true,
  notificationsMuted: [],
  notificationsInFront: false,
  notificationSound: "chime",
  shortcuts: {},
  sidebarHidden: false,
  sidebarOrder: [],
  sidebarHiddenItems: [],
  pluginFaults: {},
};

/** Settings live in SQLite (app data dir), not in the vault. */
export async function loadSettings(sql: SqlDriver): Promise<Settings> {
  const rows = await sql.select<{ key: string; value: string }>(`SELECT key, value FROM settings`);
  const out: Settings = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    if (r.key in out) {
      try {
        (out as unknown as Record<string, unknown>)[r.key] = JSON.parse(r.value);
      } catch {
        // ignore corrupt value, keep default
      }
    }
  }
  // Up to 0.5.1 each feature had its own flag; they are plugins now.
  if (!rows.some((r) => r.key === "plugins")) out.plugins = legacyPlugins(out);
  // Up to 1.3 there was one account of each.
  if (!rows.some((r) => r.key === "jiraAccounts") && out.jiraAccount) out.jiraAccounts = [out.jiraAccount];
  if (!rows.some((r) => r.key === "bitbucketAccounts") && out.bitbucketAccount) out.bitbucketAccounts = [out.bitbucketAccount];
  // Up to 1.9 "Go to Today" (Today became the Overview in 2.0): keep the user's own keys for it.
  if (out.shortcuts && "go-today" in out.shortcuts) {
    const { "go-today": keys, ...rest } = out.shortcuts;
    out.shortcuts = "go-overview" in rest ? rest : { ...rest, "go-overview": keys };
  }
  // Up to 1.9 "Search page" (the page became the search popup in 2.0).
  if (out.shortcuts && "search-page" in out.shortcuts) {
    const { "search-page": keys, ...rest } = out.shortcuts;
    out.shortcuts = "search" in rest ? rest : { ...rest, search: keys };
  }
  return out;
}

/** The pre-plugin on/off flag of each built-in plugin (kept in step, see `plugins` in types.ts). */
export const LEGACY_FLAGS = { meetings: "meetingsEnabled", writing: "writingEnabled", jira: "jiraEnabled" } as const;

function legacyPlugins(s: Settings): Record<string, boolean> {
  return Object.fromEntries(Object.entries(LEGACY_FLAGS).map(([id, key]) => [id, s[key]]));
}

export async function saveSetting<K extends keyof Settings>(sql: SqlDriver, key: K, value: Settings[K]) {
  await sql.execute(
    `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, JSON.stringify(value)],
  );
}
