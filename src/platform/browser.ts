import { isTauri } from "./env";
import { onTauriEvent } from "./events";
import type { WebviewLabel } from "./snapshot";

/**
 * Browser plugin: every browser tab is a child webview of its own
 * (src-tauri/src/browser_view.rs), made when the tab is first shown. The
 * browser build has no pages: `fakeBrowser` plays their part (e2e:
 * `__wn.fakeBrowser`).
 */

export type BrowserEvent =
  /** What a tab shows now (sent when something changed). `progress` 0–1. */
  | { kind: "state"; tab: string; url: string; title: string; loading: boolean; progress: number; canBack: boolean; canForward: boolean }
  /** One of Forgor's shortcuts, pressed in the page. */
  | { kind: "shortcut"; tab: string; id: string }
  /** One of the browser's own keys, pressed in the page. */
  | { kind: "command"; tab: string; id: BrowserCommand }
  | { kind: "found"; tab: string; count: number; index: number }
  /** A link asking for a tab of its own (target=_blank, ⌘-click, middle-click). */
  /** `background`: a middle- or ⌘-click (opened behind); else the page's own new window (shown). */
  | { kind: "newTab"; tab: string; url: string; background?: boolean };

export type BrowserCommand = "find" | "find-next" | "find-previous" | "new-tab" | "address" | "reload" | "zoom-in" | "zoom-out" | "zoom-reset";

export type Rect = { x: number; y: number; width: number; height: number; viewport: number; window: string };

/** The webview of a tab (for pictures of it while a menu covers it). */
export const browserLabel = (id: string): WebviewLabel => `browser-${id}`;

async function call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

interface FakePage {
  url: string;
  /** Addresses this tab loaded, oldest first, and where it is among them. */
  history: string[];
  at: number;
  zoom: number;
  shown: boolean;
}

const listeners = new Set<(e: BrowserEvent) => void>();
const emit = (e: BrowserEvent) => {
  for (const fn of listeners) fn(e);
};

/** The browser build's pages: an address and a history per tab, no content. */
export const fakeBrowser = {
  pages: {} as Record<string, FakePage>,
  /** Every address loaded, in order. */
  opened: [] as string[],
  closed: [] as string[],
  /** The text "on" every page, for the find bar. */
  text: "Forgor is a notes app. Forgor has todos. Nothing else about forgor here.",
  findIndex: 0,
  devtools: [] as string[],
  /** Titles by address (default: the host). */
  titles: {} as Record<string, string>,
  emit,
  /** As if the page in `tab` went somewhere by itself (a link clicked there). */
  navigate(tab: string, url: string) {
    load(tab, url);
  },
  /** As if a key of the browser's was pressed in the page. */
  press(tab: string, id: BrowserCommand) {
    emit({ kind: "command", tab, id });
  },
  /** As if a link in `tab` asked for a new tab (`background`: middle-clicked). */
  link(tab: string, url: string, background = false) {
    emit({ kind: "newTab", tab, url, background });
  },
};

function titleOf(url: string): string {
  if (fakeBrowser.titles[url]) return fakeBrowser.titles[url];
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function tell(tab: string) {
  const p = fakeBrowser.pages[tab];
  if (!p) return;
  emit({ kind: "state", tab, url: p.url, title: titleOf(p.url), loading: false, progress: 1, canBack: p.at > 0, canForward: p.at < p.history.length - 1 });
}

function load(tab: string, url: string) {
  const p = (fakeBrowser.pages[tab] ??= { url: "", history: [], at: -1, zoom: 1, shown: false });
  p.history = [...p.history.slice(0, p.at + 1), url];
  p.at = p.history.length - 1;
  p.url = url;
  fakeBrowser.opened.push(url);
  tell(tab);
}

/** Shows the tab's page over `rect`; the first time, the page is made and loads `url`. */
export async function placeBrowserView(id: string, url: string | null, rect: Rect, zoom: number): Promise<void> {
  if (isTauri()) return call("browser_view_place", { id, url, x: rect.x * zoom, y: rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom, viewport: rect.viewport * zoom, window: rect.window });
  if (!fakeBrowser.pages[id] && url) load(id, url);
  if (fakeBrowser.pages[id]) fakeBrowser.pages[id].shown = true;
}

export async function hideBrowserView(id: string): Promise<void> {
  if (isTauri()) return call("browser_view_hide", { id });
  if (fakeBrowser.pages[id]) fakeBrowser.pages[id].shown = false;
}

/** The tab was closed: its page goes. */
export async function closeBrowserView(id: string): Promise<void> {
  if (isTauri()) return call("browser_view_close", { id });
  if (fakeBrowser.pages[id]) fakeBrowser.closed.push(id);
  delete fakeBrowser.pages[id];
}

/** Closes the pages of every tab but these. */
export async function closeOtherBrowserViews(keep: string[]): Promise<void> {
  if (isTauri()) return call("browser_view_close_others", { keep });
  for (const id of Object.keys(fakeBrowser.pages)) if (!keep.includes(id)) await closeBrowserView(id);
}

/** Loads an address in a tab whose page exists (a tab without one gets it when it's shown). */
export async function openInBrowserView(id: string, url: string): Promise<void> {
  if (isTauri()) return call("browser_view_open", { id, url });
  if (fakeBrowser.pages[id]) load(id, url);
}

export async function browserViewGo(id: string, to: "back" | "forward" | "reload" | "stop"): Promise<void> {
  if (isTauri()) return call("browser_view_go", { id, to });
  const p = fakeBrowser.pages[id];
  if (!p) return;
  if (to === "back" && p.at > 0) p.at--;
  else if (to === "forward" && p.at < p.history.length - 1) p.at++;
  else if (to === "reload") fakeBrowser.opened.push(p.url);
  p.url = p.history[p.at];
  tell(id);
}

/** Gives the tab's page the keys. */
export const focusBrowserView = (id: string): Promise<void> => (isTauri() ? call("browser_view_focus", { id }) : Promise.resolve());

export async function zoomBrowserView(id: string, zoom: number): Promise<void> {
  if (isTauri()) return call("browser_view_zoom", { id, zoom });
  if (fakeBrowser.pages[id]) fakeBrowser.pages[id].zoom = zoom;
}

/** Searches the page (the find bar); the result comes as a `found` event. */
export async function browserViewFind(id: string, text: string, backwards: boolean, fresh: boolean): Promise<void> {
  if (isTauri()) return call("browser_view_find", { id, text, backwards, fresh });
  const count = text ? fakeBrowser.text.toLowerCase().split(text.toLowerCase()).length - 1 : 0;
  const i = fakeBrowser.findIndex;
  fakeBrowser.findIndex = !count ? 0 : fresh || !i ? 1 : backwards ? (i <= 1 ? count : i - 1) : i >= count ? 1 : i + 1;
  emit({ kind: "found", tab: id, count, index: fakeBrowser.findIndex });
}

/** Opens or closes the Web Inspector for the tab's page (desktop app only). */
export async function browserViewDevtools(id: string): Promise<void> {
  if (isTauri()) return call("browser_view_devtools", { id });
  fakeBrowser.devtools.push(id);
}

export function onBrowserEvent(fn: (e: BrowserEvent) => void): () => void {
  if (isTauri()) return onTauriEvent<BrowserEvent>("browser://event", fn);
  listeners.add(fn);
  return () => listeners.delete(fn);
}
