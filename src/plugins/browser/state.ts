import { create } from "zustand";
import { readResponsiveSize, type ResponsiveSize } from "@/components/ResponsiveFrame";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { addCloseGuard, useUI, type PluginView, type Tab, type View } from "@/app/store";
import { openLinkInNewTab, registerLinkOpener } from "@/app/links";
import { runShortcutById } from "@/app/shortcuts";
import { notify } from "@/app/notifications";
import { showError } from "@/components/Toasts";
import { fetchFavicon } from "@/platform/favicon";
import {
  answerBrowserAsk,
  browserAsks,
  browserViewFind,
  browserViewGo,
  clearBrowserData,
  clearBrowserSite,
  trustBrowserCertificate,
  tryCloseBrowserView,
  closeBrowserView,
  closeOtherBrowserViews,
  focusBrowserView,
  onBrowserEvent,
  openInBrowserView,
  muteBrowserView,
  setBrowserNotifyChoices, setBrowserPopupChoices,
  closeProtonView,
  closeKeeperViews,
  zoomBrowserView,
  type BrowserAsk,
  type BrowserCommand,
  type BrowserEvent,
  type PageError,
} from "@/platform/browser";
import { placeTabAfter, tabOpenedBy } from "@/app/tabPlace";
import { APP_LINK_EXPIRE_MS, answerAppLink, onAppLinkEvent, pendingAppLinks, type AppLinkAsk, type AppLinkEvent } from "@/platform/appLinks";
import { addVisit, clearVisits, importVisits, pruneVisits, setVisitTitle, visitedPages } from "@/data/browserHistory";
import { queryClient } from "@/app/queries";
import { browserImport, type ImportSource } from "@/platform/browser";
import { pluginView } from "../host";
import type { WorkSubjectInfo } from "../types";
import { fallbackTitle, hostOf, isEngine, shownAddress, siteName, stepZoom, toAddress, type Device, type EngineId } from "./address";
import { BAR, addImported, findByUrl, insert, linksIn, move, readFavourites, remove, update, type Favourite } from "./favourites";
import { suggest, type Suggestion } from "./suggest";
import { startAdblock } from "./adblock";
import { notifyChoicesOf, siteNotification } from "./siteNotifications";

export const PLUGIN = "browser";
export const PAGE = "tab";
/** The plugin's one kind of notification: what sites the person allowed show. */
export const SITE_NOTIFICATION = "site";
/** History, downloads and import: one page, the section as its param. */
export const LIBRARY = "library";
export type LibrarySection = "history" | "downloads" | "import";

/** One browser tab: a Forgor tab whose view is `{ plugin: "browser", page: "tab", param: <id> }`. */
export interface BrowserTab {
  /** The address it shows ("" = the new tab page, no page of its own yet). */
  url: string;
  title: string;
  loading: boolean;
  /** 0–1 while loading. */
  progress: number;
  canBack: boolean;
  canForward: boolean;
  /** Its page (webview) exists: set once it was shown, cleared when the tab closes. */
  started: boolean;
  /** When its Forgor tab was closed (kept a while so "Reopen closed tab" finds its address). */
  closedAt?: number;
  /** A private tab: cookies and site data in a store never written to disk, no history, not saved. */
  private?: boolean;
  /** Why the page didn't load (Forgor's error page shows instead of the webview). */
  error?: PageError | null;
  /** Requests the ad blocker stopped on the page it shows. */
  blocked?: number;
  /** Its page plays sound now (the tab's speaker icon). */
  audible?: boolean;
  /** Muted by the person (kept across restarts; the page is muted whenever it reports otherwise). */
  muted?: boolean;
}

/** What a site may use: camera, microphone, location, showing notifications and opening pop-ups (remembered per site). */
export type Permission = "camera" | "microphone" | "location" | "notifications" | "popups";
export const PERMISSIONS: Permission[] = ["camera", "microphone", "location", "notifications", "popups"];

/** Pop-ups blocked in a tab since its page went to that site (the address bar's icon). */
export interface BlockedPopups {
  host: string;
  /** Their addresses, newest last ("" for one without). */
  urls: string[];
}
const BLOCKED_KEEP = 10;
export type PermissionChoice = "allow" | "block";
/** A site's choices: the permissions, and the apps it may open without asking (scheme → the app's name, "Always allow"). */
export type SitePermissions = Partial<Record<Permission, PermissionChoice>> & { apps?: Record<string, string> };
/** A private tab's own choices over the kept ones ("ask" / an app "" = ask again there). */
export type PrivateSitePermissions = Partial<Record<Permission, PermissionChoice | "ask">> & { apps?: Record<string, string> };

export interface BrowserSettings {
  engine: EngineId;
  /** Web links clicked in Forgor (notes, todos…) open in a browser tab instead of the default browser. */
  openLinks: boolean;
  /** The favourites bar under the address bar (⇧⌘B). */
  favouritesBar: boolean;
}

interface Find {
  /** The tab the bar is open in. */
  tab: string | null;
  text: string;
  count: number;
  index: number;
  /** Raised to focus the bar's input again. */
  focus: number;
}

interface State {
  /** Pop-ups blocked per tab (tab id →). */
  popups: Record<string, BlockedPopups>;
  /** Read from storage (tabs restored from before aren't known until then). */
  loaded: boolean;
  tabs: Record<string, BrowserTab>;
  settings: BrowserSettings;
  /** Zoom per site (host → factor; 1 isn't kept). */
  zoom: Record<string, number>;
  /** Site icons (host → small PNG data URL; "" = it has none). */
  icons: Record<string, string>;
  find: Find;
  /** Raised (with the tab) to focus the address bar. */
  address: { tab: string | null; n: number };
  device: Device;
  /** Responsive's size (the page's own px). */
  size: ResponsiveSize;
  /** The browser tab shown last (the sidebar's Browser goes back to it). */
  lastTab: string | null;
  favourites: Favourite[];
  /** The tab whose star popover is open (⌘D or the star). */
  starTab: string | null;
  /** The favourites manager (a dialog: the toolbar menu's Favourites). */
  favouritesOpen: boolean;
  /** The favourite whose "Choose another folder…" dialog is open. */
  folderDialog: string | null;
  /** Folders a favourite was put in lately, newest first (offered first in the star popover, like Chrome). */
  recentFolders: string[];
  /** Questions pages are waiting on (dialogs, sign-ins, camera…), oldest first. */
  asks: BrowserAsk[];
  /** Camera / microphone / notification / app choices per site (its host, with the port when it has one). */
  permissions: Record<string, SitePermissions>;
  /** Choices made in private tabs: never saved, gone when Forgor quits ("ask" there goes over a kept choice). */
  privatePermissions: Record<string, PrivateSitePermissions>;
  /** A page asks to open another app's link (Zoom, Teams…; app_links.rs): one per tab, the bar under the toolbar. */
  appAsks: AppLinkAsk[];
  /** Sites removed from the new tab page's tiles. */
  hiddenTiles: string[];
  /** The Clear browsing data dialog. */
  clearOpen: boolean;
}

const DEVICE_KEY = "forgor.browser.device";
const SIZE_KEY = "forgor.browser.responsive";
/** Closed tabs' addresses kept for "Reopen closed tab". */
const KEEP_CLOSED = 50;
const KEEP_ICONS = 300;

function readDevice(): Device {
  try {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved === "tablet" || saved === "phone" || saved === "responsive") return saved;
  } catch {
    /* the whole width */
  }
  return "desktop";
}

function readSize(): ResponsiveSize {
  try {
    return readResponsiveSize(localStorage.getItem(SIZE_KEY));
  } catch {
    return readResponsiveSize(null);
  }
}

export const useBrowser = create<State>(() => ({
  loaded: false,
  tabs: {},
  settings: { engine: "google", openLinks: false, favouritesBar: true },
  zoom: {},
  icons: {},
  find: { tab: null, text: "", count: 0, index: 0, focus: 0 },
  address: { tab: null, n: 0 },
  device: readDevice(),
  size: readSize(),
  lastTab: null,
  favourites: [],
  starTab: null,
  favouritesOpen: false,
  folderDialog: null,
  recentFolders: [],
  asks: [],
  appAsks: [],
  permissions: {},
  privatePermissions: {},
  popups: {},
  hiddenTiles: [],
  clearOpen: false,
}));

const get = useBrowser.getState;
const set = useBrowser.setState;

const blankTab = (url = ""): BrowserTab => ({ url, title: "", loading: !!url, progress: 0, canBack: false, canForward: false, started: false });

export const tabView = (id: string): PluginView => ({ kind: "plugin", plugin: PLUGIN, page: PAGE, param: id });
export const isBrowserView = (v: View | null | undefined): v is PluginView & { param: string } => !!v && v.kind === "plugin" && v.plugin === PLUGIN && v.page === PAGE && !!v.param;

function patch(id: string, change: Partial<BrowserTab>) {
  const tab = get().tabs[id];
  if (!tab) return;
  set({ tabs: { ...get().tabs, [id]: { ...tab, ...change } } });
}

// ------------------------------------------------------------------ saving

type SavedTab = Pick<BrowserTab, "url" | "title" | "closedAt" | "private" | "muted">;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let savedTabs = "";

/** Tabs' addresses and titles (not while loading: only what a restart needs). */
function saveTabsSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const out: Record<string, SavedTab> = {};
    for (const [id, t] of Object.entries(get().tabs)) {
      // A private tab is only named (so a restart closes its Forgor tab), never its address.
      if (t.private) {
        if (!t.closedAt) out[id] = { url: "", title: "", private: true };
        continue;
      }
      out[id] = { url: t.url, title: t.title, ...(t.closedAt ? { closedAt: t.closedAt } : {}), ...(t.muted ? { muted: true } : {}) };
    }
    const json = JSON.stringify(out);
    if (json === savedTabs) return;
    savedTabs = json;
    void setPluginValue(PLUGIN, "tabs", out).catch((e) => console.warn("Browser: couldn't save the tabs", e));
  }, 800);
}

const save = (key: string, value: unknown) => void setPluginValue(PLUGIN, key, value).catch((e) => showError(e, "Couldn't save the browser's settings"));

export function setBrowserSetting<K extends keyof BrowserSettings>(key: K, value: BrowserSettings[K]) {
  const settings = { ...get().settings, [key]: value };
  set({ settings });
  save("settings", settings);
}

export function setDevice(device: Device) {
  set({ device });
  try {
    localStorage.setItem(DEVICE_KEY, device);
  } catch {
    /* fine: it starts at the whole width */
  }
}

/** Responsive's size (`save`: remember it, at the end of a drag). */
export function setResponsiveSize(size: ResponsiveSize, save = true) {
  set({ size });
  if (!save) return;
  try {
    localStorage.setItem(SIZE_KEY, JSON.stringify(size));
  } catch {
    /* fine: it starts at the default size */
  }
}

async function load() {
  const [tabs, settings, zoom, icons, favourites, recentFolders, permissions, hiddenTiles] = await Promise.all([
    getPluginValue<Record<string, SavedTab>>(PLUGIN, "tabs", {}),
    getPluginValue<Partial<BrowserSettings>>(PLUGIN, "settings", {}),
    getPluginValue<Record<string, number>>(PLUGIN, "zoom", {}),
    getPluginValue<Record<string, string>>(PLUGIN, "icons", {}),
    getPluginValue<unknown>(PLUGIN, "favourites", []),
    getPluginValue<unknown>(PLUGIN, "recentFolders", []),
    getPluginValue<unknown>(PLUGIN, "permissions", {}),
    getPluginValue<unknown>(PLUGIN, "hiddenTiles", []),
  ]);
  const saved = readFavourites(favourites);
  const restored: Record<string, BrowserTab> = {};
  for (const [id, t] of Object.entries(tabs ?? {})) {
    if (!/^[a-z0-9]{1,32}$/.test(id) || typeof t?.url !== "string") continue;
    if (t.private) {
      privateLeft.push(id);
      continue;
    }
    restored[id] = { ...blankTab(), url: t.url, title: typeof t.title === "string" ? t.title : "", ...(typeof t.closedAt === "number" ? { closedAt: t.closedAt } : {}), ...(t.muted === true ? { muted: true } : {}) };
  }
  // Tabs made before storage was read (a link opened right at start) win.
  set({
    loaded: true,
    tabs: { ...restored, ...get().tabs },
    settings: { engine: isEngine(settings?.engine) ? settings.engine : "google", openLinks: settings?.openLinks === true, favouritesBar: settings?.favouritesBar !== false },
    recentFolders: Array.isArray(recentFolders) ? recentFolders.filter((f): f is string => typeof f === "string").slice(0, RECENT_FOLDERS) : [],
    // Stars made before storage was read (a ⌘D right at start) are kept.
    favourites: [...saved, ...get().favourites.filter((f) => !saved.some((x) => x.id === f.id))],
    zoom: zoom && typeof zoom === "object" ? zoom : {},
    icons: icons && typeof icons === "object" ? icons : {},
    permissions: readPermissions(permissions),
    hiddenTiles: Array.isArray(hiddenTiles) ? hiddenTiles.filter((h): h is string => typeof h === "string").slice(0, 200) : [],
  });
  sendNotifyChoices();
  sendPopupChoices();
}

/** The apps a site may open (scheme → app name); undefined when none. */
function readApps(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Record<string, string> = {};
  for (const [scheme, app] of Object.entries(raw as Record<string, unknown>)) {
    if (/^[a-z][a-z0-9+.-]{0,63}$/.test(scheme) && typeof app === "string" && app) out[scheme] = app.slice(0, 100);
  }
  return Object.keys(out).length ? out : undefined;
}

/** Private tabs open when Forgor quit: their pages are gone, so their Forgor tabs close. */
const privateLeft: string[] = [];

function readPermissions(raw: unknown): State["permissions"] {
  const out: State["permissions"] = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [host, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const entry: SitePermissions = {};
    for (const p of PERMISSIONS) {
      const c = (v as Record<string, unknown>)[p];
      if (c === "allow" || c === "block") entry[p] = c;
    }
    const apps = readApps((v as Record<string, unknown>).apps);
    if (apps) entry.apps = apps;
    if (Object.keys(entry).length) out[host] = entry;
  }
  return out;
}

// ------------------------------------------------------------------ tabs

function newTabId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
}

/** A new browser tab, at `url` or on the new tab page; its id. `private`: a private tab. */
export function newTab(url?: string, opts: { private?: boolean } = {}): string {
  const id = newTabId();
  set({ tabs: { ...get().tabs, [id]: { ...blankTab(url ?? ""), ...(opts.private ? { private: true } : {}) } } });
  saveTabsSoon();
  useUI.getState().setView(tabView(id));
  if (!url) focusAddress(id);
  return id;
}

/** The Forgor tab showing browser tab `id`. */
const forgorTabOf = (id: string) => useUI.getState().tabs.find((t) => isBrowserView(t.view) && t.view.param === id)?.id ?? null;

const openTabIds = () => useUI.getState().tabs.flatMap((t) => (isBrowserView(t.view) ? [t.view.param] : []));

/**
 * The tab the sidebar's Browser (or anything opening the page without a tab)
 * shows: the one used last when it's still open, else a new one.
 */
export function tabToShow(): string {
  const { lastTab } = get();
  const open = openTabIds();
  if (lastTab && open.includes(lastTab)) return lastTab;
  if (open.length) return open[open.length - 1];
  const id = newTabId();
  set({ tabs: { ...get().tabs, [id]: blankTab() } });
  saveTabsSoon();
  return id;
}

/** Loads an address in a tab (what the address bar, a link or the new tab page asks). */
export function openUrl(id: string, url: string) {
  const tab = get().tabs[id] ?? blankTab();
  set({ tabs: { ...get().tabs, [id]: { ...tab, url, title: "", loading: true, progress: 0.1, error: null } } });
  saveTabsSoon();
  // A tab without a page gets it (at this address) when its area is placed.
  if (tab.started) void openInBrowserView(id, url).catch((e) => showError(e, "Couldn't open that address"));
}

/** Back to the new tab page (a failed first page with nowhere to go back to). */
export function toNewTabPage(id: string) {
  patch(id, { url: "", title: "", loading: false, progress: 0, error: null });
  saveTabsSoon();
}

/** What was typed in the address bar: an address, or a search. */
export function submitAddress(id: string, text: string) {
  const url = toAddress(text, get().settings.engine);
  if (url) openUrl(id, url);
}

/** Back, forward, reload, stop: nothing on the new tab page (no page of its own yet, ⌘R there said "That tab isn't open"). */
export const go = (id: string, to: "back" | "forward" | "reload" | "stop") => {
  const tab = get().tabs[id];
  if (!tab?.started || !tab.url) return;
  // On the error page, Reload tries the address that failed (the webview still has the page before it).
  if (to === "reload" && tab.error) return openUrl(id, tab.error.url || tab.url);
  if (tab.error && (to === "back" || to === "forward")) patch(id, { error: null });
  void browserViewGo(id, to).catch((e) => showError(e, "Browser"));
};

/**
 * The tab's page was placed for the first time (it exists now). A tab closed while that first place was still
 * making its webview was passed by `followTabs` (not started yet): its webview is closed now, or it stayed parked
 * with its page's process until the plugin next started.
 */
export function markStarted(id: string) {
  const tab = get().tabs[id];
  if (!tab || tab.closedAt) return void closeBrowserView(id).catch(() => {});
  if (!tab.started) patch(id, { started: true });
}

export function focusAddress(id: string) {
  set({ address: { tab: id, n: get().address.n + 1 } });
}

// ------------------------------------------------------------------ zoom (per site)

const zoomOf = (url: string) => get().zoom[hostOf(url)] ?? 1;

/** The site each tab's page was last zoomed for (the webview keeps its zoom from page to page). */
const zoomedFor = new Map<string, string>();

function applyZoom(id: string, url: string) {
  zoomedFor.set(id, hostOf(url));
  void zoomBrowserView(id, zoomOf(url)).catch(() => {});
}

/** Mutes or unmutes a tab (its speaker icon, "Mute tab" in its menu). */
export function setTabMuted(id: string, muted: boolean) {
  const tab = get().tabs[id];
  if (!tab) return;
  patch(id, { muted });
  saveTabsSoon();
  if (tab.started) void muteBrowserView(id, muted).catch(showError);
}

/** A second tab at the same address, right after this one (a private tab's copy is private too). */
export function duplicateTab(id: string) {
  const tab = get().tabs[id];
  if (!tab) return;
  const near = forgorTabOf(id);
  const made = tabOpenedBy(() => newTab(tab.url, { private: tab.private }));
  if (made && near) placeTabAfter(made, near, { background: false });
}

/** ⌘+ / ⌘− / ⌘0 in a page: the zoom of its site, remembered. */
export function changeZoom(id: string, dir: 1 | -1 | 0) {
  const url = get().tabs[id]?.url;
  const host = url ? hostOf(url) : "";
  if (!url || !host) return;
  const next = dir === 0 ? 1 : stepZoom(zoomOf(url), dir);
  const zoom = { ...get().zoom };
  if (next === 1) delete zoom[host];
  else zoom[host] = next;
  set({ zoom });
  if (!get().tabs[id]?.private) save("zoom", zoom);
  // Every open tab on that site.
  for (const [tabId, t] of Object.entries(get().tabs)) if (t.started && hostOf(t.url) === host) applyZoom(tabId, t.url);
}

export const useZoomOf = (url: string) => useBrowser((s) => s.zoom[hostOf(url)] ?? 1);

// ------------------------------------------------------------------ site icons

const asking = new Set<string>();

/** Scaled to 32 px (crisp at 2× in a tab), so hundreds fit in storage. */
async function smallIcon(dataUrl: string): Promise<string> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const size = 32;
  const w = img.naturalWidth || size;
  const h = img.naturalHeight || size;
  const scale = Math.min(size / w, size / h);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d");
  if (!g) return "";
  g.imageSmoothingQuality = "high";
  g.drawImage(img, (size - w * scale) / 2, (size - h * scale) / 2, w * scale, h * scale);
  return canvas.toDataURL("image/png");
}

/** Reads a site's icon once (Rust fetches it: public sites only) and keeps it. */
export function wantIcon(url: string) {
  const host = hostOf(url);
  if (!host || host in get().icons || asking.has(host)) return;
  asking.add(host);
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return;
  }
  void fetchFavicon(origin)
    .then(smallIcon)
    .catch(() => "")
    .then((icon) => {
      const icons = { ...get().icons, [host]: icon };
      const hosts = Object.keys(icons);
      for (const old of hosts.slice(0, Math.max(0, hosts.length - KEEP_ICONS))) delete icons[old];
      set({ icons });
      // Sites without an icon are asked again next time Forgor starts.
      void setPluginValue(PLUGIN, "icons", Object.fromEntries(Object.entries(icons).filter(([, v]) => v))).catch(() => {});
    })
    .finally(() => asking.delete(host));
}

// ------------------------------------------------------------------ find (⌘F)

export function openFind(tab: string) {
  const find = get().find;
  set({ find: { ...find, tab, focus: find.focus + 1, ...(find.tab === tab ? {} : { count: 0, index: 0 }) } });
}

export function closeFind() {
  const { tab } = get().find;
  set({ find: { ...get().find, tab: null, count: 0, index: 0 } });
  if (!tab) return;
  void browserViewFind(tab, "", false, true).catch(() => {});
  void focusBrowserView(tab).catch(() => {});
}

export function setFindText(text: string) {
  const { tab } = get().find;
  set({ find: { ...get().find, text } });
  if (tab) void browserViewFind(tab, text, false, true).catch(() => {});
}

export function findAgain(tab: string, backwards: boolean) {
  const find = get().find;
  if (find.tab !== tab) return openFind(tab);
  if (find.text) void browserViewFind(tab, find.text, backwards, false).catch(() => {});
}

// ------------------------------------------------------------------ what the pages say

function runCommand(tab: string, id: BrowserCommand) {
  if (id === "find") openFind(tab);
  else if (id === "find-next" || id === "find-previous") findAgain(tab, id === "find-previous");
  else if (id === "new-tab") newTab();
  else if (id === "address") focusAddress(tab);
  else if (id === "reload") go(tab, "reload");
  else if (id === "zoom-in") changeZoom(tab, 1);
  else if (id === "zoom-out") changeZoom(tab, -1);
  else if (id === "zoom-reset") changeZoom(tab, 0);
  else if (id === "star") openStar(tab);
  else if (id === "favourites-bar") toggleFavouritesBar();
  else if (id === "history") openLibrary("history");
  else if (id === "private-tab") newPrivateTab();
  else if (id === "clear-data") openClearData();
}

function onEvent(e: BrowserEvent) {
  if (e.kind === "shortcut") return void runShortcutById(e.id);
  if (e.kind === "command") return runCommand(e.tab, e.id);
  if (e.kind === "newTab") {
    // From a private tab, the link stays private.
    if (get().tabs[e.tab]?.private) return openPrivateNear(e.url, forgorTabOf(e.tab), e.background === true);
    return void openLinkInNewTab(e.url, { near: forgorTabOf(e.tab), background: e.background === true }).catch(showError);
  }
  if (e.kind === "error") {
    if (get().tabs[e.tab]) patch(e.tab, { error: e.error, ...(e.error ? { loading: false } : {}) });
    return;
  }
  if (e.kind === "ask") return onAsk(e.ask);
  if (e.kind === "closed") return closeNow(e.tab);
  if (e.kind === "notify") return siteNotifies(e.tab, e.host, e.title, e.body, e.silent === true);
  if (e.kind === "popupBlocked") return popupBlocked(e.tab, e.host, e.url);
  if (e.kind === "found") {
    if (get().find.tab === e.tab) set({ find: { ...get().find, count: e.count, index: e.index } });
    return;
  }
  const tab = get().tabs[e.tab];
  if (!tab) return;
  // A page still on its way keeps the address asked for (the webview says "" until it has one).
  const url = e.url || tab.url;
  patch(e.tab, { url, title: e.title, loading: e.loading, progress: e.progress, canBack: e.canBack, canForward: e.canForward, blocked: e.blocked ?? 0, audible: e.audible === true });
  // The person's mute holds (a page made again after a restart starts unmuted).
  if (e.muted !== undefined && e.muted !== !!tab.muted) void muteBrowserView(e.tab, !!tab.muted).catch(() => {});
  if (url !== tab.url || e.title !== tab.title) saveTabsSoon();
  if (url !== tab.url) {
    dropNotifyAsks(e.tab, url);
    dropAppAsks(e.tab, url);
  }
  // Another site: the pop-ups blocked on the one before go.
  const popups = get().popups[e.tab];
  if (popups && popups.host !== hostOf(url)) dismissPopups(e.tab);
  // Another site (or a page just made): its own zoom.
  if (url && zoomedFor.get(e.tab) !== hostOf(url)) applyZoom(e.tab, url);
  if (url && !e.loading && !tab.private && !tab.error) {
    wantIcon(url);
    recordVisit(e.tab, url, e.title);
  }
}

function openPrivateNear(url: string, near: string | null, background: boolean) {
  const made = tabOpenedBy(() => newTab(url, { private: true }));
  if (made && near) placeTabAfter(made, near, { background });
}

// ------------------------------------------------------------------ start

/** Tabs that were closed: their pages go, their addresses stay a while for "Reopen closed tab". */
function followTabs() {
  const open = new Set(openTabIds());
  const tabs = { ...get().tabs };
  let changed = false;
  for (const [id, t] of Object.entries(tabs)) {
    if (open.has(id)) {
      if (t.closedAt) {
        const { closedAt: _closedAt, ...rest } = t;
        tabs[id] = rest;
        changed = true;
      }
      continue;
    }
    if (t.closedAt) continue;
    if (t.started) void closeBrowserView(id).catch(() => {});
    zoomedFor.delete(id);
    recorded.delete(id);
    // A private tab leaves nothing behind (not even for "Reopen closed tab").
    if (t.private) delete tabs[id];
    else tabs[id] = { ...t, started: false, loading: false, error: null, closedAt: Date.now() };
    changed = true;
  }
  const asks = get().asks.filter((a) => open.has(a.tab));
  if (asks.length !== get().asks.length) set({ asks });
  const appAsks = get().appAsks.filter((a) => a.tab && open.has(a.tab));
  if (appAsks.length !== get().appAsks.length) set({ appAsks });
  const closed = Object.entries(tabs)
    .filter(([, t]) => t.closedAt)
    .sort((a, b) => (b[1].closedAt ?? 0) - (a[1].closedAt ?? 0));
  for (const [id] of closed.slice(KEEP_CLOSED)) {
    delete tabs[id];
    changed = true;
  }
  if (get().find.tab && !open.has(get().find.tab!)) set({ find: { ...get().find, tab: null } });
  if (!changed) return;
  set({ tabs });
  saveTabsSoon();
}

export function startBrowser(): () => void {
  let stopped = false;
  void pruneVisits(Date.now() - KEEP_HISTORY_DAYS * 86_400_000).catch(() => {});
  const stops: (() => void)[] = [onBrowserEvent(onEvent), onAppLinkEvent(onAppLink), addCloseGuard(guardClose), startAdblock()];
  const noteView = (v: View | null) => isBrowserView(v) && get().lastTab !== v.param && set({ lastTab: v.param });
  noteView(useUI.getState().view);
  void load()
    .catch((e) => showError(e, "Couldn't read the browser's tabs"))
    .then(() => {
      if (stopped) return;
      set({ loaded: true });
      // Private tabs from before Forgor quit: gone with their pages.
      for (const id of privateLeft.splice(0)) {
        const forgorTab = forgorTabOf(id);
        if (forgorTab) useUI.getState().closeTab(forgorTab);
      }
      // Questions pages asked before Forgor's page loaded again.
      void browserAsks()
        .then((asks) => asks.forEach(onAsk))
        .catch(() => {});
      void pendingAppLinks()
        .then((asks) => asks.forEach((ask) => onAppLink({ kind: "ask", ask })))
        .catch(() => {});
      // Pages left from before (the main page loaded again) of tabs that are gone.
      void closeOtherBrowserViews(openTabIds()).catch(() => {});
      followTabs();
      let before = useUI.getState().tabs;
      stops.push(
        useUI.subscribe((s) => {
          noteView(s.view);
          if (s.tabs === before) return;
          before = s.tabs;
          followTabs();
        }),
      );
    });
  // Web links clicked anywhere in Forgor, when the setting is on (after Slack's and Gmail's own tabs).
  stops.push(
    registerLinkOpener(
      PLUGIN,
      {
        matches: (_url, how) => !!how?.newTab || get().settings.openLinks,
        open: async (url) => void newTab(url),
      },
      { last: true },
    ),
  );
  return () => {
    stopped = true;
    for (const stop of stops) stop();
    clearTimeout(saveTimer);
    void closeOtherBrowserViews([]).catch(() => {});
    void closeProtonView().catch(() => {});
    void closeKeeperViews().catch(() => {});
    zoomedFor.clear();
    set({ tabs: Object.fromEntries(Object.entries(get().tabs).map(([id, t]) => [id, { ...t, started: false, loading: false }])) });
  };
}

// ------------------------------------------------------------------ history

/** History older than this is forgotten at start. */
const KEEP_HISTORY_DAYS = 400;
/** The address (and title) each tab's last visit was recorded with. */
const recorded = new Map<string, { url: string; title: string }>();
let historyTimer: ReturnType<typeof setTimeout> | undefined;

/** The history page, suggestions and the search popup read again (a little later: a page load sends several events). */
function historyChanged() {
  clearTimeout(historyTimer);
  historyTimer = setTimeout(() => void queryClient.invalidateQueries({ queryKey: ["browser-history"] }), 500);
}

/** A page finished loading: a visit, once per address in a row (a title arriving later goes to that visit). */
function recordVisit(tab: string, url: string, title: string) {
  if (!/^https?:\/\//i.test(url)) return;
  const last = recorded.get(tab);
  if (last?.url === url) {
    if (title && title !== last.title) {
      recorded.set(tab, { url, title });
      void setVisitTitle(url, title).then(historyChanged, () => {});
    }
    return;
  }
  recorded.set(tab, { url, title });
  void addVisit(url, title).then(historyChanged, (e) => console.warn("Browser: couldn't save the visit", e));
}

export const historyQueryKey = (...rest: unknown[]) => ["browser-history", ...rest];
export { historyChanged };

// ------------------------------------------------------------------ favourites

let favouritesTimer: ReturnType<typeof setTimeout> | undefined;

function setFavourites(favourites: Favourite[]) {
  set({ favourites });
  clearTimeout(favouritesTimer);
  favouritesTimer = setTimeout(() => save("favourites", get().favourites), 300);
}

export const newFavouriteId = newTabId;

export const favouriteOf = (url: string) => findByUrl(get().favourites, url);
export const useFavouriteOf = (url: string) => useBrowser((s) => findByUrl(s.favourites, url));

/** Stars a page (at the end of the favourites bar); its id. */
export function addFavourite(url: string, title: string, parent = BAR, index?: number): string {
  const had = favouriteOf(url);
  if (had) return had.id;
  const id = newFavouriteId();
  setFavourites(insert(get().favourites, { id, parent, title: title.trim() || fallbackTitle(url), url }, index));
  return id;
}

export function newFolder(parent: string, title = "New folder", index?: number): string {
  const id = newFavouriteId();
  setFavourites(insert(get().favourites, { id, parent, title }, index));
  return id;
}

export const updateFavourite = (id: string, change: Partial<Omit<Favourite, "id">>) => setFavourites(update(get().favourites, id, change));
export const removeFavourite = (id: string) => setFavourites(remove(get().favourites, id));
export const moveFavourite = (id: string, parent: string, index?: number) => setFavourites(move(get().favourites, id, parent, index));

/** ⌘D or the star: stars the page if it isn't yet, and opens the popover to name it or pick a folder. */
export function openStar(tab: string) {
  const t = get().tabs[tab];
  if (!t?.url) return;
  addFavourite(t.url, t.title);
  set({ starTab: tab });
}

export const closeStar = () => set({ starTab: null });

const RECENT_FOLDERS = 5;

/** A favourite was put in `folder` from the editor: it goes first among the recent folders. */
export function noteRecentFolder(folder: string) {
  if (folder === BAR || folder === "other") return;
  const recentFolders = [folder, ...get().recentFolders.filter((f) => f !== folder)].slice(0, RECENT_FOLDERS);
  set({ recentFolders });
  save("recentFolders", recentFolders);
}

/** Chrome's "Choose another folder…": a dialog with the name, address and the whole folder tree. */
export const openFolderDialog = (id: string) => set({ folderDialog: id, starTab: null });
export const closeFolderDialog = () => set({ folderDialog: null });

export function toggleFavouritesBar() {
  setBrowserSetting("favouritesBar", !get().settings.favouritesBar);
}

/** The browser tab in front (in the active split view), if it's one. */
export function frontTab(): string | null {
  const v = useUI.getState().view;
  return isBrowserView(v) ? v.param : null;
}

/**
 * Opens an address from a favourite, the history or a suggestion: in `tab`
 * (the browser tab it was clicked in), else in a new tab; `newTab` (⌘- or
 * middle-click) in a new tab right after the tab in front, behind it.
 */
export function openAddress(url: string, opts: { tab?: string | null; newTab?: boolean; background?: boolean } = {}) {
  if (opts.newTab || !opts.tab) {
    if (opts.background) return void openLinkInNewTab(url, { background: true }).catch(showError);
    return void newTab(url);
  }
  openUrl(opts.tab, url);
  setTimeout(() => void focusBrowserView(opts.tab!).catch(() => {}), 300);
}

/** A folder's pages, each in a tab of its own behind the one in front, in the folder's order. */
export async function openFolderInTabs(folder: string) {
  const near = useUI.getState().activeTab;
  // Each goes right after the tab in front, so the last one first keeps the folder's order.
  for (const f of [...linksIn(get().favourites, folder)].reverse()) await openLinkInNewTab(f.url, { near, background: true }).catch(showError);
}

/** Managing favourites: a dialog over the page (reorder, folders, rename, delete). */
export const openFavourites = () => set({ favouritesOpen: true, starTab: null });
export const closeFavourites = () => set({ favouritesOpen: false });

export function openLibrary(section: LibrarySection = "history") {
  useUI.getState().setView(pluginView(PLUGIN, LIBRARY, section));
}

// ------------------------------------------------------------------ suggestions and search

/** Address bar suggestions for `text`: open tabs, favourites and history. */
export async function suggestionsFor(text: string, exceptTab?: string): Promise<Suggestion[]> {
  const q = text.trim();
  if (!q) return [];
  const history = await visitedPages(q.split(/\s+/)[0], 300).catch(() => []);
  const open = new Set(openTabIds());
  const tabs = Object.entries(get().tabs)
    .filter(([id, t]) => open.has(id) && id !== exceptTab && t.url && !t.private)
    .map(([id, t]) => ({ id, url: t.url, title: t.title }));
  const favourites = get().favourites.flatMap((f) => (f.url ? [{ url: f.url, title: f.title }] : []));
  return suggest(q, { tabs, favourites, history });
}

/** The search popup's Browser section: open tabs (switch), favourites and pages from the history. */
export async function searchBrowser(text: string) {
  const rows = await suggestionsFor(text);
  const icons = get().icons;
  return rows.slice(0, 6).map((r) => ({
    id: `${r.kind}:${r.tab ?? r.url}`,
    title: r.title || fallbackTitle(r.url),
    detail: r.kind === "tab" ? "Switch to tab" : `${r.kind === "favourite" ? "★ " : ""}${shownAddress(r.url)}`,
    image: icons[hostOf(r.url)] || undefined,
    open: () => (r.tab ? useUI.getState().setView(tabView(r.tab)) : void newTab(r.url)),
  }));
}

// ------------------------------------------------------------------ import

export interface ImportOutcome {
  favourites: number;
  visits: number;
  problems: string[];
}

/** Another browser's favourites and/or history into Forgor's (null: the user said no in the dialog). */
export async function importFrom(source: ImportSource, what: { favourites: boolean; history: boolean }): Promise<ImportOutcome | null> {
  let got;
  try {
    got = await browserImport(source.id, what.favourites, what.history);
  } catch (e) {
    if (String(e).includes("cancelled")) return null;
    throw e;
  }
  let favourites = 0;
  if (got.favourites) {
    const { list, added } = addImported(get().favourites, got.favourites, source.browser, newFavouriteId);
    setFavourites(list);
    favourites = added;
  }
  const visits = got.visits.length ? await importVisits(source.browser.toLowerCase(), got.visits) : 0;
  if (visits) historyChanged();
  return { favourites, visits, problems: got.problems };
}

// ------------------------------------------------------------------ the work log

/**
 * What the work log notes while a browser tab is in front: its site, so
 * browsing adds up per site (no folder: sites aren't tied to clients, the
 * user's rule). A private tab leaves nothing, and the new tab page is just
 * the tab's label.
 */
export function useBrowserWorkSubject(id: string | undefined): WorkSubjectInfo | null {
  const priv = useBrowser((s) => !!(id && s.tabs[id]?.private));
  // The site only: a page loading or moving within its site changes nothing here.
  const site = useBrowser((s) => siteName((id && s.tabs[id]?.url) || ""));
  if (priv) return { unlogged: true };
  return site ? { title: site, kind: "site", ref: `site:${site}` } : null;
}

// ------------------------------------------------------------------ private tabs

/** A new private tab (⇧⌘N): its cookies and site data are forgotten when it closes; no history. */
export const newPrivateTab = () => newTab(undefined, { private: true });

// ------------------------------------------------------------------ what pages ask

/** What a permission question (camera, microphone, location, notifications) asks for; [] for a dialog or sign-in. */
export const permissionsOf = (kind: BrowserAsk["kind"]): Permission[] =>
  kind === "camera" ? ["camera"] : kind === "microphone" ? ["microphone"] : kind === "camera-microphone" ? ["camera", "microphone"] : kind === "notifications" ? ["notifications"] : kind === "location" ? ["location"] : [];

const isPermission = (kind: BrowserAsk["kind"]) => permissionsOf(kind).length > 0;

/** The choice that counts for a site in `tab`: the kept one, or what was chosen in private tabs (for a private tab). */
function choiceFor(tab: string, host: string, p: Permission): PermissionChoice | undefined {
  const kept = get().permissions[host]?.[p];
  if (!get().tabs[tab]?.private) return kept;
  const here = get().privatePermissions[host]?.[p];
  return here ? (here === "ask" ? undefined : here) : kept;
}

function onAsk(ask: BrowserAsk) {
  if (!get().tabs[ask.tab] || get().asks.some((a) => a.id === ask.id)) return;
  if (isPermission(ask.kind)) {
    // A private tab's sites never notify (the desktop app doesn't even ask).
    if (ask.kind === "notifications" && get().tabs[ask.tab]?.private) return void answerBrowserAsk(ask.id, false).catch(() => {});
    const choices = permissionsOf(ask.kind).map((p) => choiceFor(ask.tab, ask.host, p));
    // Remembered: answered without asking (blocked if any part is).
    if (choices.includes("block")) return void answerBrowserAsk(ask.id, false).catch(() => {});
    if (choices.every((c) => c === "allow")) return void answerBrowserAsk(ask.id, true).catch(() => {});
  }
  set({ asks: [...get().asks, ask] });
  if (ask.kind === "leave") holdClose(ask);
}

/** Answers a page's question (`ok`: OK / Allow / Sign in / Leave). */
export function answerAsk(ask: BrowserAsk, ok: boolean, more: { text?: string; user?: string; password?: string; mute?: boolean } = {}) {
  set({ asks: get().asks.filter((a) => a.id !== ask.id) });
  if (ask.kind === "leave" && closing.has(ask.tab)) {
    // Stay: the tab stays; Leave: the page says `closed` (or it closes anyway a moment later).
    closing.delete(ask.tab);
    if (ok) closing.set(ask.tab, setTimeout(() => closeNow(ask.tab), CLOSE_WAIT));
  }
  if (isPermission(ask.kind)) setTabPermission(ask.tab, ask.host, permissionsOf(ask.kind), ok ? "allow" : "block");
  void answerBrowserAsk(ask.id, ok, more).catch((e) => showError(e, "Browser"));
}

/**
 * A site's choice made in `tab` (the bar's answer, the lock's popover): kept
 * for the site, or, made in a private tab, only until Forgor quits and only
 * for private tabs (the site's name isn't saved). null: ask again.
 */
export function setTabPermission(tab: string, host: string, which: Permission[], choice: PermissionChoice | null) {
  if (!host) return;
  if (get().tabs[tab]?.private) {
    const entry = { ...get().privatePermissions[host] };
    for (const p of which) entry[p] = choice ?? "ask";
    set({ privatePermissions: { ...get().privatePermissions, [host]: entry } });
    sendPopupChoices();
    return;
  }
  setSitePermission(host, which, choice);
}

/** A site's camera / microphone / notifications choice (null: ask again next time). */
export function setSitePermission(host: string, which: Permission[], choice: PermissionChoice | null) {
  const permissions = { ...get().permissions };
  const entry = { ...permissions[host] };
  for (const p of which) {
    if (choice) entry[p] = choice;
    else delete entry[p];
  }
  if (Object.keys(entry).length) permissions[host] = entry;
  else delete permissions[host];
  set({ permissions });
  save("permissions", permissions);
  sendNotifyChoices();
  sendPopupChoices();
}

// ------------------------------------------------------------------ other apps' links

/** Whether `host` may open `scheme` links in `tab` without asking ("Always allow"; a private tab's own choice first). */
function appAllowed(tab: string, host: string, scheme: string): boolean {
  if (!host) return false;
  const kept = !!get().permissions[host]?.apps?.[scheme];
  if (!get().tabs[tab]?.private) return kept;
  const here = get().privatePermissions[host]?.apps?.[scheme];
  return here === undefined ? kept : !!here;
}

const appAskTimers = new Map<number, ReturnType<typeof setTimeout>>();

/** A page in a browser tab asks to open another app's link (app_links.rs): its bar, unless the site is allowed. */
function onAppLink(e: AppLinkEvent) {
  if (e.kind !== "ask" || !e.ask.tab) return;
  const ask = e.ask;
  if (get().appAsks.some((a) => a.id === ask.id)) return;
  if (!get().tabs[ask.tab!]) return void answerAppLink(ask.id, false).catch(() => {});
  if (appAllowed(ask.tab!, ask.site, ask.scheme)) return void answerAppLink(ask.id, true).catch((err) => showError(err, "Couldn't open the app"));
  // One per tab: a newer one replaces it (Rust dropped the older too).
  set({ appAsks: [...get().appAsks.filter((a) => a.tab !== ask.tab), ask] });
  appAskTimers.set(
    ask.id,
    setTimeout(() => {
      appAskTimers.delete(ask.id);
      set({ appAsks: get().appAsks.filter((a) => a.id !== ask.id) });
    }, APP_LINK_EXPIRE_MS),
  );
}

/** The bar's answer: Open (and "Always allow <site> to open <app> links") or Cancel. */
export function answerAppAsk(ask: AppLinkAsk, open: boolean, always = false) {
  set({ appAsks: get().appAsks.filter((a) => a.id !== ask.id) });
  clearTimeout(appAskTimers.get(ask.id));
  appAskTimers.delete(ask.id);
  if (open && always && ask.tab) setTabAppLink(ask.tab, ask.site, ask.scheme, ask.app);
  void answerAppLink(ask.id, open).catch((e) => showError(e, "Couldn't open the app"));
}

/** The tab went to another site: the question the site before it asked goes, unanswered. */
function dropAppAsks(tabId: string, url: string) {
  const site = hostOf(url);
  const gone = get().appAsks.filter((a) => a.tab === tabId && a.site !== site);
  if (!gone.length) return;
  set({ appAsks: get().appAsks.filter((a) => !gone.includes(a)) });
  for (const a of gone) void answerAppLink(a.id, false).catch(() => {});
}

/** "Always allow" (`app`: the app's name) or ask again (null), made in `tab`: a private tab's only until Forgor quits. */
export function setTabAppLink(tab: string, host: string, scheme: string, app: string | null) {
  if (!host) return;
  if (get().tabs[tab]?.private) {
    const entry = { ...get().privatePermissions[host] };
    entry.apps = { ...entry.apps, [scheme]: app ?? "" };
    set({ privatePermissions: { ...get().privatePermissions, [host]: entry } });
    return;
  }
  setSiteAppLink(host, scheme, app);
}

/** Whether a site may open an app's links without asking (null: ask again). */
export function setSiteAppLink(host: string, scheme: string, app: string | null) {
  const permissions = { ...get().permissions };
  const entry: SitePermissions = { ...permissions[host] };
  const apps = { ...entry.apps };
  if (app) apps[scheme] = app;
  else delete apps[scheme];
  if (Object.keys(apps).length) entry.apps = apps;
  else delete entry.apps;
  if (Object.keys(entry).length) permissions[host] = entry;
  else delete permissions[host];
  set({ permissions });
  save("permissions", permissions);
}

// ------------------------------------------------------------------ pop-ups

let sentPopups = "";

/** Rust gets the sites allowed to open pop-ups (kept, and private tabs' own); WebKit blocks the rest. */
function sendPopupChoices() {
  const { permissions, privatePermissions } = get();
  const allowed = Object.keys(permissions).filter((h) => permissions[h]?.popups === "allow");
  const privateAllowed = Object.keys(privatePermissions).filter((h) => privatePermissions[h]?.popups === "allow");
  const privateBlocked = Object.keys(privatePermissions).filter((h) => privatePermissions[h]?.popups && privatePermissions[h]?.popups !== "allow");
  const json = JSON.stringify([allowed, privateAllowed, privateBlocked]);
  if (json === sentPopups) return;
  sentPopups = json;
  void setBrowserPopupChoices(allowed, privateAllowed, privateBlocked).catch((e) => console.warn("Browser: couldn't pass on the pop-up choices", e));
}

function popupBlocked(tab: string, host: string, url: string) {
  if (!get().tabs[tab] || host !== hostOf(get().tabs[tab].url)) return;
  const before = get().popups[tab];
  const urls = [...(before?.host === host ? before.urls.filter((u) => u !== url) : []), url].slice(-BLOCKED_KEEP);
  set({ popups: { ...get().popups, [tab]: { host, urls } } });
}

export function dismissPopups(tab: string) {
  if (!get().popups[tab]) return;
  const popups = { ...get().popups };
  delete popups[tab];
  set({ popups });
}

/** A blocked pop-up opened after all: in a tab of its own right after `tab`. */
export function openBlockedPopup(tab: string, url: string) {
  const left = get().popups[tab];
  if (left) set({ popups: { ...get().popups, [tab]: { ...left, urls: left.urls.filter((u) => u !== url) } } });
  newTab(url, { private: get().tabs[tab]?.private });
}

/** "Always allow pop-ups on <site>": from now on its pages open them like any browser's. */
export function allowPopups(tab: string, host: string) {
  setTabPermission(tab, host, ["popups"], "allow");
  dismissPopups(tab);
}

// ------------------------------------------------------------------ site notifications

let sentChoices = "";

/**
 * Rust gets every site's notification choice (at start and when one changes):
 * it tells the pages (`Notification.permission`) and lets only allowed sites'
 * notifications through.
 */
function sendNotifyChoices() {
  const choices = notifyChoicesOf(get().permissions);
  const json = JSON.stringify(choices);
  if (json === sentChoices) return;
  sentChoices = json;
  void setBrowserNotifyChoices(choices).catch((e) => console.warn("Browser: couldn't pass on the notification choices", e));
}

/**
 * An allowed site's page showed a notification: it becomes Forgor's own (with
 * its sound, in the bell's list, where a click opens the tab). Rust only lets
 * allowed sites through, a few per tab at a time; the choice kept here has the
 * last word. `silent`: the site asked for no sound (it may play its own).
 */
function siteNotifies(tabId: string, site: string, title: string, body: string, silent: boolean) {
  const tab = get().tabs[tabId];
  if (!tab || tab.private || get().permissions[site]?.notifications !== "allow") return;
  void notify(PLUGIN, SITE_NOTIFICATION, { ...siteNotification(site, title, body), open: { page: PAGE, pageParam: tabId } }, { silent }).catch((e) => console.warn("Browser: couldn't show a site's notification", e));
}

/**
 * The tab went to another site: the question the site before it asked about
 * notifications goes with it, unanswered (nothing is remembered; without this
 * its bar stayed over the next sites). Only notifications: they're asked by
 * the tab's own page, a camera can be asked for by a frame from elsewhere.
 */
function dropNotifyAsks(tabId: string, url: string) {
  const site = hostOf(url);
  const gone = get().asks.filter((a) => a.tab === tabId && a.kind === "notifications" && a.host !== site);
  if (!gone.length) return;
  set({ asks: get().asks.filter((a) => !gone.includes(a)) });
  for (const a of gone) void answerBrowserAsk(a.id, false).catch(() => {});
}

// ------------------------------------------------------------------ errors

/** "Proceed anyway" on a certificate error: the site is trusted until Forgor quits, then loaded again. */
export function proceedAnyway(id: string) {
  const error = get().tabs[id]?.error;
  if (!error?.certificate) return;
  patch(id, { error: null, loading: true });
  void trustBrowserCertificate(id, error.url).catch((e) => showError(e, "Couldn't open the site"));
}

// ------------------------------------------------------------------ the new tab page's tiles

export function hideTile(host: string) {
  const hiddenTiles = [host, ...get().hiddenTiles.filter((h) => h !== host)].slice(0, 200);
  set({ hiddenTiles });
  save("hiddenTiles", hiddenTiles);
}

export function restoreTiles() {
  set({ hiddenTiles: [] });
  save("hiddenTiles", []);
}

// ------------------------------------------------------------------ clearing browsing data

export const openClearData = () => set({ clearOpen: true });
export const closeClearData = () => set({ clearOpen: false });

/** Clears what's picked since `since` (ms; 0 = all time). */
export async function clearData(since: number, what: { history: boolean; cookies: boolean; cache: boolean }) {
  if (what.history) {
    await clearVisits(since || undefined);
    // `recorded` is kept: the pages still open aren't visited again by the reload below.
    historyChanged();
  }
  if (what.cookies || what.cache) {
    await clearBrowserData(since, what.cookies, what.cache);
    reloadWhere(() => true);
  }
}

/** Reloads the open (non-private) tabs that match, so a page shows its cleared cookies/storage at once. */
function reloadWhere(match: (t: BrowserTab) => boolean) {
  for (const [id, t] of Object.entries(get().tabs)) if (t.started && !t.private && t.url && match(t)) go(id, "reload");
}

/** The site info popover's "Clear site data": its cookies and storage, and its permission choices. */
export async function clearSite(host: string) {
  await clearBrowserSite(host);
  setSitePermission(host, PERMISSIONS, null);
  for (const scheme of Object.keys(get().permissions[host]?.apps ?? {})) setSiteAppLink(host, scheme, null);
  reloadWhere((t) => hostOf(t.url) === host);
  if (get().privatePermissions[host]) set({ privatePermissions: Object.fromEntries(Object.entries(get().privatePermissions).filter(([h]) => h !== host)) });
}

// ------------------------------------------------------------------ closing a tab ("Leave this page?")

/** Tabs whose page is being asked whether it may close, with the fallback timer (null: waiting on the person). */
const closing = new Map<string, ReturnType<typeof setTimeout> | null>();
/** No answer from the page this long (and no question shown): it closes anyway. */
const CLOSE_WAIT = 1500;

/**
 * The Forgor tab of a browser tab is closed: the page is asked first (its
 * beforeunload). It closes when the page agrees (`closed`), stays when the
 * person says Stay.
 */
function guardClose(t: Tab): boolean {
  if (!isBrowserView(t.view)) return false;
  const id = t.view.param;
  const tab = get().tabs[id];
  if (!tab?.started || !tab.url || tab.error) return false;
  if (closing.has(id)) return true;
  closing.set(id, setTimeout(() => closeNow(id), CLOSE_WAIT));
  void tryCloseBrowserView(id).then(
    (now) => now && closeNow(id),
    () => closeNow(id),
  );
  return true;
}

function closeNow(id: string) {
  clearTimeout(closing.get(id) ?? undefined);
  closing.delete(id);
  const forgorTab = forgorTabOf(id);
  if (forgorTab) useUI.getState().closeTab(forgorTab, { force: true });
}

/** The page asks "Leave this page?" while closing: it's shown (its tab in front) and waits for the person. */
function holdClose(ask: BrowserAsk) {
  if (!closing.has(ask.tab)) return;
  clearTimeout(closing.get(ask.tab) ?? undefined);
  // Waiting on the person now; Leave brings `closed`, Stay keeps the tab.
  closing.set(ask.tab, null);
  const forgorTab = forgorTabOf(ask.tab);
  if (forgorTab) useUI.getState().activateTab(forgorTab);
}
