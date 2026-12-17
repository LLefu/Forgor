import { onTauriEvent } from "./events";
import { isTauri } from "./env";

/**
 * The Code page: T3 Code's local web UI in a child webview inside the main
 * window (src-tauri/src/code_view.rs). Desktop only.
 */

export interface CodeStatus {
  /** T3 Code is installed (its launcher exists). */
  installed: boolean;
  /** A T3 server answers. */
  running: boolean;
  /** That server is the one Forgor started (stopped when Forgor quits). */
  managed: boolean;
  /** T3's own app runs a server too (also in the background after its window closed). */
  external: boolean;
}

/**
 * The browser build's T3 Code (and e2e's: `__wn.fakeCode`): off until `installed` is set, then the page
 * shows an empty area where the webview would be. `footprint` is what `codeMemory` answers (bytes),
 * `reloads` counts reloads of T3's page, `agents` is what `codeAgents` lists.
 */
export const fakeCode = {
  installed: false,
  footprint: null as number | null,
  reloads: 0,
  agents: [] as CodeAgent[],
};

async function call<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** `light`: skips the `external` lookup while a server runs (it's false then); for checks every few seconds. */
export async function codeStatus(opts: { light?: boolean } = {}): Promise<CodeStatus> {
  if (!isTauri()) return { installed: fakeCode.installed, running: fakeCode.installed, managed: fakeCode.installed, external: false };
  return call<CodeStatus>("code_status", { light: opts.light === true });
}

/** Starts T3's server when none runs; resolves once it answers. */
export async function startCode() {
  if (isTauri()) await call("code_start");
}

/** Shows the webview over this rectangle (CSS pixels of this page; `zoom` is the page zoom). */
export async function placeCodeView(rect: { x: number; y: number; width: number; height: number; viewport: number; window: string }, zoom: number) {
  if (!isTauri()) return;
  await call("code_view_place", { x: rect.x * zoom, y: rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom, viewport: rect.viewport * zoom, window: rect.window });
}

export async function hideCodeView() {
  if (isTauri()) await call("code_view_hide");
}

/** Loads T3's page again (staying on the thread it shows; pairs when needed). */
export async function reloadCodeView() {
  if (isTauri()) await call("code_view_reload");
  else fakeCode.reloads++;
}

/** The footprint of T3's page process in bytes (Activity Monitor's "Memory"); null: no page yet, or not macOS. */
export async function codeMemory(): Promise<number | null> {
  if (!isTauri()) return fakeCode.installed ? fakeCode.footprint : null;
  return call<number | null>("code_view_memory");
}

/** Pairs the webview with T3 again (the token stays in Rust). */
export async function pairCodeView() {
  if (isTauri()) await call("code_view_pair");
}

/** The installed T3 Code version ("0.1.13"). */
export async function codeVersion(): Promise<string> {
  if (!isTauri()) return "0.1.16";
  return call<string>("code_version");
}

export interface CodeUpdateResult {
  /** What T3's updater said. */
  message: string;
  /** The server Forgor started was restarted on the new version. */
  restarted: boolean;
  /** T3's own app runs the server; it uses the new version after that app restarts. */
  external: boolean;
}

/** Updates T3 Code (its stable channel) and restarts the server Forgor started. */
export async function updateCode(): Promise<CodeUpdateResult> {
  return call<CodeUpdateResult>("code_update");
}

/** The newest stable T3 Code release ("0.1.14"), from its GitHub releases. */
export async function latestCodeVersion(): Promise<string | null> {
  if (!isTauri()) return null;
  const res = await fetch("https://api.github.com/repos/pingdotgg/t3code/releases/latest", { headers: { Accept: "application/vnd.github+json" } });
  if (!res.ok) return null;
  const tag = ((await res.json()) as { tag_name?: unknown }).tag_name;
  return typeof tag === "string" ? tag.replace(/^v/, "") : null;
}

/** What a coding agent in T3 Code is doing (src-tauri/src/code_view.rs `code_agents`). */
export interface CodeAgent {
  /** T3's thread id. */
  id: string;
  title: string;
  /** The project's name. */
  project: string;
  /** The project's folder on disk (null when T3 doesn't say). */
  projectPath: string | null;
  state: "working" | "needsYou" | "done" | "failed" | "stopped" | "idle";
  /** When its current (or last) run started (ISO). */
  startedAt: string | null;
  /** Changes with every run and every question (for "already notified"). */
  run: string;
  error: string | null;
}

/** Every T3 agent; empty when T3 isn't running. Uses T3's internal API, so callers fail soft. */
export async function codeAgents(): Promise<CodeAgent[]> {
  if (!isTauri()) return fakeCode.agents;
  return call<CodeAgent[]>("code_agents");
}

/** Shows one thread in the Code webview. */
export async function openCodeThread(thread: string) {
  if (isTauri()) await call("code_view_open_thread", { thread });
}

/** The thread open in the Code webview (null: none, or not the desktop app). */
export async function codeViewThread(): Promise<string | null> {
  if (!isTauri()) return null;
  return call<string | null>("code_view_thread");
}

/** A Forgor shortcut pressed inside T3's page (only the few T3 doesn't use; code_view.rs SHORTCUT_SCRIPT). */
export async function onCodeShortcut(handler: (id: string) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  return onTauriEvent<string>("code://shortcut", handler);
}

/** Loading T3's page (and pairing with its server) failed; placing the webview doesn't wait for it (code_view.rs `load_soon`). */
export function onCodeLoadFailed(handler: (message: string) => void): () => void {
  if (!isTauri()) return () => {};
  return onTauriEvent<string>("code://load-failed", handler);
}

/** Forgor's theme for T3's page (T3's color slots as `#rrggbb`), or null to give T3 its own theme back. */
export async function setCodeTheme(theme: { appearance: "light" | "dark"; colors: Record<string, string> } | null) {
  if (isTauri()) await call("code_view_theme", theme ? { appearance: theme.appearance, colors: theme.colors } : {});
}

/** Quits T3's own app and its background server, then starts Forgor's. Agents working in it stop. */
export async function takeOverCode() {
  if (isTauri()) await call("code_take_over");
}
