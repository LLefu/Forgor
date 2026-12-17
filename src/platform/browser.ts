import { isTauri } from "./env";
import { onTauriEvent } from "./events";
import { fakeAppLinks } from "./appLinks";
import type { WebviewLabel } from "./snapshot";

/**
 * Browser plugin: every browser tab is a child webview of its own
 * (src-tauri/src/browser_view.rs), made when the tab is first shown. The
 * browser build has no pages: `fakeBrowser` plays their part (e2e:
 * `__wn.fakeBrowser`).
 */

export type BrowserEvent =
  /** What a tab shows now (sent when something changed). `progress` 0–1. */
  | { kind: "state"; tab: string; url: string; title: string; loading: boolean; progress: number; canBack: boolean; canForward: boolean; blocked?: number; audible?: boolean; muted?: boolean }
  /** One of Forgor's shortcuts, pressed in the page. */
  | { kind: "shortcut"; tab: string; id: string }
  /** One of the browser's own keys, pressed in the page. */
  | { kind: "command"; tab: string; id: BrowserCommand }
  | { kind: "found"; tab: string; count: number; index: number }
  /** A link asking for a tab of its own (target=_blank, ⌘-click, middle-click). */
  /** `background`: a middle- or ⌘-click (opened behind); else the page's own new window (shown). */
  | { kind: "newTab"; tab: string; url: string; background?: boolean }
  /** The page didn't load (null: a new load started, the error is gone). macOS only. */
  | { kind: "error"; tab: string; error: PageError | null }
  /** The page asks the person something; answer with `answerBrowserAsk`. macOS only. */
  | { kind: "ask"; ask: BrowserAsk }
  /** The page agreed to close (after `tryCloseBrowserView`). */
  | { kind: "closed"; tab: string }
  /** A site the person allowed shows a notification (`host`: its site, with the port when it has one; `silent`: the site asked for no sound). macOS only. */
  | { kind: "notify"; tab: string; host: string; title: string; body: string; silent?: boolean }
  /** A pop-up the page opened without a click was blocked (`url` "" when it had no web address). macOS only. */
  | { kind: "popupBlocked"; tab: string; host: string; url: string };

/** Why a page didn't load. */
export interface PageError {
  url: string;
  host: string;
  code: number;
  domain: string;
  message: string;
  /** The site's certificate isn't trusted: it can be opened anyway (`trustBrowserCertificate`). */
  certificate: boolean;
}

export type AskKind = "alert" | "confirm" | "prompt" | "leave" | "auth" | "camera" | "microphone" | "camera-microphone" | "notifications" | "location";

/** A question a page asks (a dialog, a sign-in, the camera…). WebKit waits until it's answered. */
export interface BrowserAsk {
  id: number;
  tab: string;
  kind: AskKind;
  host: string;
  message: string;
  /** prompt: its default text; auth: the realm. */
  text: string;
  /** auth: the previous user name and password were refused. */
  failed: boolean;
}

export interface HistoryEntry {
  url: string;
  title: string;
}

export type BrowserCommand = "find" | "find-next" | "find-previous" | "new-tab" | "address" | "reload" | "zoom-in" | "zoom-out" | "zoom-reset" | "star" | "favourites-bar" | "history" | "private-tab" | "clear-data";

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
  /** Plays sound (`fakeBrowser.sound`), muted (`muteBrowserView`). */
  audible?: boolean;
  muted?: boolean;
}

const listeners = new Set<(e: BrowserEvent) => void>();
let nextAsk = 1;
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
  /** As if the page in `tab` asked to open another app's link (`zoommtg://…`): the tab's bar asks (platform/appLinks.ts). */
  appLink(tab: string, url: string): number | null {
    return fakeAppLinks.ask(`browser-${tab}`, url, { tab, site: siteOf(fakeBrowser.pages[tab]?.url ?? "") });
  },
  /** As if a link in `tab` asked for a new tab (`background`: middle-clicked). */
  link(tab: string, url: string, background = false) {
    emit({ kind: "newTab", tab, url, background });
  },
  /** Browsers "on this computer" for the import, and what each one has. */
  importSources: [
    { id: "chrome:Default", browser: "Chrome", profile: "", needsAccess: false },
    { id: "safari", browser: "Safari", profile: "", needsAccess: true },
    { id: "zen:Profiles/test.default", browser: "Zen", profile: "", needsAccess: false },
  ] as ImportSource[],
  importData: {
    "chrome:Default": {
      favourites: {
        bar: [
          { title: "Chrome bar page", url: "https://chrome-bar.example/" },
          { title: "Dev", children: [{ title: "MDN", url: "https://developer.mozilla.org/" }] },
        ],
        other: [{ title: "Other page", url: "https://other.example/" }],
      },
      visits: [
        { url: "https://imported.example/page", title: "Imported page", at: Date.UTC(2026, 10, 30, 10) },
        { url: "https://imported.example/page", title: "Imported page", at: Date.UTC(2026, 10, 29, 10) },
      ],
      problems: [],
    },
  } as Record<string, ImportedBrowser>,
  /** As if the page in `tab` failed to load `url` (`certificate`: a bad certificate). */
  fail(tab: string, url: string, certificate = false) {
    const host = (() => {
      try {
        return new URL(url).hostname;
      } catch {
        return "";
      }
    })();
    const error: PageError = certificate
      ? { url, host, code: -1202, domain: "NSURLErrorDomain", message: `The certificate for this server is invalid. You might be connecting to a server that is pretending to be “${host}”.`, certificate: true }
      : { url, host, code: -1003, domain: "NSURLErrorDomain", message: "A server with the specified hostname could not be found.", certificate: false };
    if (certificate) fakeBrowser.certFailed.push(`${tab} ${host}`);
    emit({ kind: "error", tab, error });
  },
  certFailed: [] as string[],
  /** Tabs whose page asks "Leave this page?" when closed (a beforeunload handler after interaction). */
  leaveAsks: {} as Record<string, boolean>,
  closing: [] as string[],
  trusted: [] as string[],
  /** As if the page in `tab` asked something; the answer lands in `answers`. */
  ask(tab: string, kind: AskKind, opts: Partial<Omit<BrowserAsk, "id" | "tab" | "kind">> = {}): number {
    const ask: BrowserAsk = { id: nextAsk++, tab, kind, host: opts.host ?? "example.com", message: opts.message ?? "", text: opts.text ?? "", failed: opts.failed ?? false };
    fakeBrowser.asks.push(ask);
    emit({ kind: "ask", ask });
    return ask.id;
  },
  asks: [] as BrowserAsk[],
  answers: [] as { ask: number; ok: boolean; text?: string; user?: string; password?: string; mute?: boolean }[],
  /** Clear browsing data calls. */
  cleared: [] as { since: number; cookies: boolean; cache: boolean }[],
  clearedSites: [] as string[],
  ownStore: true,
  /** Private tabs' ids (made with a store of their own). */
  privateTabs: [] as string[],
  /** The import dialog's answer (the desktop app asks in a native dialog). */
  importAllowed: true,
  accessOpened: 0,
  /** The ad blocker: the settings Forgor sent last, "Update now" presses, and its status. */
  adblock: {
    settings: null as AdblockSettings | null,
    updates: 0,
    status: { supported: true, state: "off", updatedAt: null, rules: 0, advanced: 0, error: null } as AdblockStatus,
  },
  /** The sites' notification choices Forgor sent last (site → allow / block). */
  notifyChoices: {} as Record<string, "allow" | "block">,
  /** What `setBrowserPopupChoices` sent last. */
  popupChoices: { allowed: [] as string[], privateAllowed: [] as string[], privateBlocked: [] as string[] },
  /** As if the page in `tab` opened a pop-up without a click: blocked unless its site is allowed (true = blocked). */
  popup(tab: string, url: string): boolean {
    const host = siteOf(fakeBrowser.pages[tab]?.url ?? "");
    const c = fakeBrowser.popupChoices;
    const priv = fakeBrowser.privateTabs.includes(tab);
    const allowed = priv && c.privateBlocked.includes(host) ? false : (priv && c.privateAllowed.includes(host)) || c.allowed.includes(host);
    if (!host || allowed) return false;
    emit({ kind: "popupBlocked", tab, host, url });
    return true;
  },
  /** When each tab's latest notifications came (a few at a time, like the desktop app). */
  notified: {} as Record<string, number[]>,
  /**
   * As if the page in `tab` called `Notification.requestPermission()`: a site with a choice
   * hears it right away ("granted" / "denied", also a private tab's "denied"), else the
   * person is asked ("asked").
   */
  askNotifications(tab: string): "granted" | "denied" | "asked" {
    const host = siteOf(fakeBrowser.pages[tab]?.url ?? "");
    if (fakeBrowser.privateTabs.includes(tab)) return "denied";
    const choice = fakeBrowser.notifyChoices[host];
    if (choice) return choice === "allow" ? "granted" : "denied";
    if (!fakeBrowser.asks.some((a) => a.tab === tab && a.kind === "notifications" && a.host === host)) fakeBrowser.ask(tab, "notifications", { host });
    return "asked";
  },
  /** As if the page in `tab` showed a notification: true when it got through (an allowed site, not a private tab, a few per tab at a time). `silent`: the site asked for no sound. */
  notify(tab: string, title: string, body = "", silent = false): boolean {
    const host = siteOf(fakeBrowser.pages[tab]?.url ?? "");
    if (!host || fakeBrowser.privateTabs.includes(tab) || fakeBrowser.notifyChoices[host] !== "allow") return false;
    const now = Date.now();
    const times = (fakeBrowser.notified[tab] ??= []).filter((at) => now - at < 10_000);
    fakeBrowser.notified[tab] = times;
    if (times.length >= 3) return false;
    times.push(now);
    emit({ kind: "notify", tab, host, title, body, silent });
    return true;
  },
  /** As if the page in `tab` started or stopped playing sound. */
  sound(tab: string, on: boolean) {
    const p = fakeBrowser.pages[tab];
    if (!p) return;
    p.audible = on;
    tell(tab);
  },
  /** As if the page in `tab` had `n` requests blocked. */
  block(tab: string, n: number) {
    const p = fakeBrowser.pages[tab];
    if (!p) return;
    emit({ kind: "state", tab, url: p.url, title: titleOf(p.url), loading: false, progress: 1, canBack: p.at > 0, canForward: p.at < p.history.length - 1, blocked: n });
  },
};

/** A browser (one profile) Forgor can import from. */
export interface ImportSource {
  id: string;
  browser: "Chrome" | "Safari" | "Zen";
  profile: string;
  /** macOS keeps its files from Forgor until it has Full Disk Access (Safari). */
  needsAccess: boolean;
}

export interface ImportedNode {
  title: string;
  url?: string;
  children?: ImportedNode[];
}

export interface ImportedBrowser {
  favourites: { bar: ImportedNode[]; other: ImportedNode[] } | null;
  visits: { url: string; title: string; at: number }[];
  problems: string[];
}

export async function browserImportSources(): Promise<ImportSource[]> {
  if (isTauri()) return call("browser_import_sources");
  return fakeBrowser.importSources;
}

/** Reads a browser's favourites and/or history (the desktop app asks in a native dialog first; "cancelled" when the user said no). */
export async function browserImport(id: string, favourites: boolean, history: boolean): Promise<ImportedBrowser> {
  if (isTauri()) return call("browser_import", { id, favourites, history });
  if (!fakeBrowser.importAllowed) throw new Error("cancelled");
  const source = fakeBrowser.importSources.find((s) => s.id === id);
  if (!source) throw new Error("That browser isn't on this computer (anymore).");
  if (source.needsAccess) return { favourites: null, visits: [], problems: ["Favourites: macOS didn't allow reading it (Full Disk Access)."] };
  const data = fakeBrowser.importData[id] ?? { favourites: { bar: [], other: [] }, visits: [], problems: [] };
  return { favourites: favourites ? data.favourites : null, visits: history ? data.visits : [], problems: data.problems };
}

/** macOS's Full Disk Access settings (for Safari). */
export async function browserImportOpenAccess(): Promise<void> {
  if (isTauri()) return call("browser_import_open_access");
  fakeBrowser.accessOpened++;
}

/** A page's site as it names it (`location.host`). */
function siteOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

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
  emit({ kind: "state", tab, url: p.url, title: titleOf(p.url), loading: false, progress: 1, canBack: p.at > 0, canForward: p.at < p.history.length - 1, audible: !!p.audible, muted: !!p.muted });
}

function load(tab: string, url: string) {
  const p = (fakeBrowser.pages[tab] ??= { url: "", history: [], at: -1, zoom: 1, shown: false });
  p.history = [...p.history.slice(0, p.at + 1), url];
  p.at = p.history.length - 1;
  p.url = url;
  fakeBrowser.opened.push(url);
  tell(tab);
}

/** Shows the tab's page over `rect`; the first time, the page is made and loads `url`. `area`: the tab's whole width when the page is narrower (a device width), where a docked Web Inspector goes next to it. */
export async function placeBrowserView(id: string, url: string | null, rect: Rect, zoom: number, area?: { x: number; width: number }, priv = false): Promise<void> {
  if (isTauri()) {
    const around = area ? { areaX: area.x * zoom, areaWidth: area.width * zoom } : {};
    return call("browser_view_place", { id, url, x: rect.x * zoom, y: rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom, viewport: rect.viewport * zoom, window: rect.window, private: priv, ...around });
  }
  if (!fakeBrowser.pages[id] && url) {
    if (priv) fakeBrowser.privateTabs.push(id);
    load(id, url);
  }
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

/** Mutes or unmutes the tab's sound; its next `state` event says so. */
export async function muteBrowserView(id: string, muted: boolean): Promise<void> {
  if (isTauri()) return call("browser_view_mute", { id, muted });
  const p = fakeBrowser.pages[id];
  if (!p) return;
  p.muted = muted;
  tell(id);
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

/** Answers a page's question (`ok`: OK / Allow / Sign in / Leave; `mute`: no more dialogs from that page). */
export async function answerBrowserAsk(ask: number, ok: boolean, more: { text?: string; user?: string; password?: string; mute?: boolean } = {}): Promise<void> {
  if (isTauri()) return call("browser_view_answer", { ask, ok, ...more });
  const asked = fakeBrowser.asks.find((a) => a.id === ask);
  fakeBrowser.asks = fakeBrowser.asks.filter((a) => a.id !== ask);
  fakeBrowser.answers.push({ ask, ok, ...more });
  if (asked?.kind === "leave" && fakeBrowser.closing.includes(asked.tab)) {
    fakeBrowser.closing = fakeBrowser.closing.filter((t) => t !== asked.tab);
    if (ok) setTimeout(() => emit({ kind: "closed", tab: asked.tab }), 0);
  }
}

/** Closing the tab: true = close it now; false = the page is asked first ("Leave this page?") and a `closed` event follows when it may go. */
export async function tryCloseBrowserView(id: string): Promise<boolean> {
  if (isTauri()) return call("browser_view_try_close", { id });
  if (!fakeBrowser.leaveAsks[id] || !fakeBrowser.pages[id]) return true;
  fakeBrowser.closing.push(id);
  setTimeout(() => fakeBrowser.ask(id, "leave", { host: new URL(fakeBrowser.pages[id].url).hostname }), 0);
  return false;
}

/** The questions still waiting (after the page reloaded). */
export async function browserAsks(): Promise<BrowserAsk[]> {
  if (isTauri()) return call("browser_view_asks");
  return fakeBrowser.asks;
}

/** "Proceed anyway": accepts the certificate that just failed for `url`'s site in this tab (until Forgor quits) and loads it again. */
export async function trustBrowserCertificate(id: string, url: string): Promise<void> {
  if (isTauri()) return call("browser_view_trust", { id, url });
  const host = new URL(url).hostname;
  if (!fakeBrowser.certFailed.includes(`${id} ${host}`)) throw new Error("That site's certificate didn't fail here.");
  fakeBrowser.trusted.push(host);
  if (fakeBrowser.pages[id]) load(id, url);
}

/** The pages before (nearest first) and after the current one. */
export async function browserViewHistory(id: string): Promise<{ back: HistoryEntry[]; forward: HistoryEntry[] }> {
  if (isTauri()) return call("browser_view_history", { id });
  const p = fakeBrowser.pages[id];
  if (!p) return { back: [], forward: [] };
  const entry = (url: string) => ({ url, title: titleOf(url) });
  return { back: p.history.slice(0, p.at).reverse().map(entry), forward: p.history.slice(p.at + 1).map(entry) };
}

/** Goes `offset` pages back (negative) or forward. */
export async function browserViewGoTo(id: string, offset: number): Promise<void> {
  if (isTauri()) return call("browser_view_go_to", { id, offset });
  const p = fakeBrowser.pages[id];
  if (!p) return;
  p.at = Math.max(0, Math.min(p.history.length - 1, p.at + offset));
  p.url = p.history[p.at];
  tell(id);
}

/** Whether browser tabs keep their cookies apart from Slack, Gmail… (macOS 14+): clearing needs it. */
export async function browserOwnStore(): Promise<boolean> {
  if (isTauri()) return call("browser_data_own");
  return fakeBrowser.ownStore;
}

/** Clears the browser tabs' cookies and site data and/or cache changed since `since` (ms; 0 = everything). */
export async function clearBrowserData(since: number, cookies: boolean, cache: boolean): Promise<void> {
  if (isTauri()) return call("browser_data_clear", { since, cookies, cache });
  fakeBrowser.cleared.push({ since, cookies, cache });
}

/** Clears one site's cookies and data. */
export async function clearBrowserSite(host: string): Promise<void> {
  if (isTauri()) return call("browser_data_clear_site", { host });
  fakeBrowser.clearedSites.push(host);
}

/**
 * Which sites may show notifications (site → the person's choice), all of them, at start and
 * on every change: pages hear their site's, and only an allowed site's notifications arrive
 * (as `notify` events).
 */
export async function setBrowserNotifyChoices(choices: Record<string, "allow" | "block">): Promise<void> {
  if (isTauri()) return call("browser_notify_permissions", { choices });
  fakeBrowser.notifyChoices = choices;
}

/** Sites whose pages may open pop-ups without a click, and private tabs' own choices. */
export async function setBrowserPopupChoices(allowed: string[], privateAllowed: string[], privateBlocked: string[]): Promise<void> {
  if (isTauri()) return call("browser_popup_choices", { allowed, privateAllowed, privateBlocked });
  fakeBrowser.popupChoices = { allowed, privateAllowed, privateBlocked };
}

// ------------------------------------------------------------------ Proton Pass (pass.proton.me in a panel; src-tauri/src/proton_view.rs)

/** Shows Proton Pass's web app over `rect` (made the first time). The browser build has none. */
export async function placeProtonView(rect: Rect, zoom: number): Promise<void> {
  if (!isTauri()) return;
  return call("proton_view_place", { x: rect.x * zoom, y: rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom, viewport: rect.viewport * zoom, window: rect.window });
}
/** Pass's search shows `text` (the site's domain). */
export const searchProtonView = (text: string): Promise<void> => (isTauri() ? call("proton_view_search", { text }) : Promise.resolve());
export const hideProtonView = (): Promise<void> => (isTauri() ? call("proton_view_hide") : Promise.resolve());
export const reloadProtonView = (): Promise<void> => (isTauri() ? call("proton_view_reload") : Promise.resolve());
export const closeProtonView = (): Promise<void> => (isTauri() ? call("proton_view_close") : Promise.resolve());

export function onBrowserEvent(fn: (e: BrowserEvent) => void): () => void {
  if (isTauri()) return onTauriEvent<BrowserEvent>("browser://event", fn);
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ------------------------------------------------------------------ ad blocker (src-tauri/src/adblock.rs, macOS)

/** AdGuard's filter lists Forgor offers (ids as AdGuard numbers them). */
export const ADBLOCK_LISTS = [
  { id: 2, name: "AdGuard Base", hint: "Ads on most sites, YouTube's included." },
  { id: 3, name: "AdGuard Tracking Protection", hint: "Trackers and analytics." },
  { id: 8, name: "AdGuard Dutch", hint: "Ads on Dutch sites." },
  { id: 18, name: "AdGuard Cookie Notices", hint: "Hides cookie banners." },
  { id: 14, name: "AdGuard Annoyances", hint: "Pop-ups, newsletter prompts, app banners." },
] as const;

export interface AdblockSettings {
  on: boolean;
  lists: number[];
  /** Sites (host names without "www.") where blocking is off. */
  allowed: string[];
}

export interface AdblockStatus {
  /** Whether this computer can block at all (macOS). */
  supported: boolean;
  state: "off" | "updating" | "ready" | "error";
  /** When the lists were last downloaded (ms). */
  updatedAt: number | null;
  rules: number;
  advanced: number;
  error: string | null;
}

const adblockListeners = new Set<(s: AdblockStatus) => void>();

function fakeAdblockStatus(change: Partial<AdblockStatus>): AdblockStatus {
  fakeBrowser.adblock.status = { ...fakeBrowser.adblock.status, ...change };
  for (const fn of adblockListeners) fn(fakeBrowser.adblock.status);
  return fakeBrowser.adblock.status;
}

/** Hands the settings to Rust (at start and on every change); lists download in the background. */
export async function setAdblock(settings: AdblockSettings): Promise<AdblockStatus> {
  if (isTauri()) return call("browser_adblock_set", { settings });
  fakeBrowser.adblock.settings = settings;
  return fakeAdblockStatus(settings.on ? { state: "ready", updatedAt: fakeBrowser.adblock.status.updatedAt ?? Date.now(), rules: 1000 * settings.lists.length, advanced: 100 } : { state: "off" });
}

/** Downloads the lists again now. */
export async function updateAdblock(): Promise<AdblockStatus> {
  if (isTauri()) return call("browser_adblock_update");
  fakeBrowser.adblock.updates++;
  return fakeAdblockStatus({ state: "ready", updatedAt: Date.now() });
}

export async function adblockStatus(): Promise<AdblockStatus> {
  if (isTauri()) return call("browser_adblock_status");
  return fakeBrowser.adblock.status;
}

export function onAdblockStatus(fn: (s: AdblockStatus) => void): () => void {
  if (isTauri()) return onTauriEvent<AdblockStatus>("browser-adblock://status", fn);
  adblockListeners.add(fn);
  return () => adblockListeners.delete(fn);
}

// ------------------------------------------------------------------ Keeper (its web vault in a panel, one webview per account; src-tauri/src/keeper_view.rs)

export type KeeperRegion = "us" | "eu" | "au" | "ca" | "jp";

/** Shows a Keeper account's web vault over `rect` (made the first time). The browser build has none. */
export async function placeKeeperView(account: string, region: KeeperRegion, rect: Rect, zoom: number): Promise<void> {
  if (!isTauri()) return;
  return call("keeper_view_place", { account, region, x: rect.x * zoom, y: rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom, viewport: rect.viewport * zoom, window: rect.window });
}
/** The vault's search shows `text` (the site's domain). */
export const searchKeeperView = (account: string, region: KeeperRegion, text: string): Promise<void> => (isTauri() ? call("keeper_view_search", { account, region, text }) : Promise.resolve());
export const hideKeeperView = (account: string): Promise<void> => (isTauri() ? call("keeper_view_hide", { account }) : Promise.resolve());
export const reloadKeeperView = (account: string): Promise<void> => (isTauri() ? call("keeper_view_reload", { account }) : Promise.resolve());
/** One account's page goes (`account`), or all of them. */
export const closeKeeperViews = (account?: string): Promise<void> => (isTauri() ? call("keeper_view_close", { account: account ?? null }) : Promise.resolve());
/** A removed account's page and its cookies/site data go. */
export const forgetKeeperAccount = (account: string): Promise<void> => (isTauri() ? call("keeper_view_forget", { account }) : Promise.resolve());
