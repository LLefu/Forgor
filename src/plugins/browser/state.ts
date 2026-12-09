import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { useUI, type PluginView, type View } from "@/app/store";
import { openLinkInNewTab, registerLinkOpener } from "@/app/links";
import { runShortcutById } from "@/app/shortcuts";
import { showError } from "@/components/Toasts";
import { fetchFavicon } from "@/platform/favicon";
import {
  browserViewFind,
  browserViewGo,
  closeBrowserView,
  closeOtherBrowserViews,
  focusBrowserView,
  onBrowserEvent,
  openInBrowserView,
  zoomBrowserView,
  type BrowserCommand,
  type BrowserEvent,
} from "@/platform/browser";
import { hostOf, isEngine, stepZoom, toAddress, type Device, type EngineId } from "./address";

export const PLUGIN = "browser";
export const PAGE = "tab";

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
}

export interface BrowserSettings {
  engine: EngineId;
  /** Web links clicked in Forgor (notes, todos…) open in a browser tab instead of the default browser. */
  openLinks: boolean;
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
  /** The browser tab shown last (the sidebar's Browser goes back to it). */
  lastTab: string | null;
}

const DEVICE_KEY = "forgor.browser.device";
/** Closed tabs' addresses kept for "Reopen closed tab". */
const KEEP_CLOSED = 50;
const KEEP_ICONS = 300;

function readDevice(): Device {
  try {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved === "tablet" || saved === "phone") return saved;
  } catch {
    /* the whole width */
  }
  return "desktop";
}

export const useBrowser = create<State>(() => ({
  loaded: false,
  tabs: {},
  settings: { engine: "google", openLinks: false },
  zoom: {},
  icons: {},
  find: { tab: null, text: "", count: 0, index: 0, focus: 0 },
  address: { tab: null, n: 0 },
  device: readDevice(),
  lastTab: null,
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

type SavedTab = Pick<BrowserTab, "url" | "title" | "closedAt">;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let savedTabs = "";

/** Tabs' addresses and titles (not while loading: only what a restart needs). */
function saveTabsSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const out: Record<string, SavedTab> = {};
    for (const [id, t] of Object.entries(get().tabs)) out[id] = { url: t.url, title: t.title, ...(t.closedAt ? { closedAt: t.closedAt } : {}) };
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

async function load() {
  const [tabs, settings, zoom, icons] = await Promise.all([
    getPluginValue<Record<string, SavedTab>>(PLUGIN, "tabs", {}),
    getPluginValue<Partial<BrowserSettings>>(PLUGIN, "settings", {}),
    getPluginValue<Record<string, number>>(PLUGIN, "zoom", {}),
    getPluginValue<Record<string, string>>(PLUGIN, "icons", {}),
  ]);
  const restored: Record<string, BrowserTab> = {};
  for (const [id, t] of Object.entries(tabs ?? {})) {
    if (!/^[a-z0-9]{1,32}$/.test(id) || typeof t?.url !== "string") continue;
    restored[id] = { ...blankTab(), url: t.url, title: typeof t.title === "string" ? t.title : "", ...(typeof t.closedAt === "number" ? { closedAt: t.closedAt } : {}) };
  }
  // Tabs made before storage was read (a link opened right at start) win.
  set({
    loaded: true,
    tabs: { ...restored, ...get().tabs },
    settings: { engine: isEngine(settings?.engine) ? settings.engine : "google", openLinks: settings?.openLinks === true },
    zoom: zoom && typeof zoom === "object" ? zoom : {},
    icons: icons && typeof icons === "object" ? icons : {},
  });
}

// ------------------------------------------------------------------ tabs

function newTabId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
}

/** A new browser tab, at `url` or on the new tab page; its id. */
export function newTab(url?: string): string {
  const id = newTabId();
  set({ tabs: { ...get().tabs, [id]: blankTab(url ?? "") } });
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
  set({ tabs: { ...get().tabs, [id]: { ...tab, url, title: "", loading: true, progress: 0.1 } } });
  saveTabsSoon();
  // A tab without a page gets it (at this address) when its area is placed.
  if (tab.started) void openInBrowserView(id, url).catch((e) => showError(e, "Couldn't open that address"));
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
  void browserViewGo(id, to).catch((e) => showError(e, "Browser"));
};

/** The tab's page was placed for the first time (it exists now). */
export function markStarted(id: string) {
  if (get().tabs[id] && !get().tabs[id].started) patch(id, { started: true });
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
  save("zoom", zoom);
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
function wantIcon(url: string) {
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
}

function onEvent(e: BrowserEvent) {
  if (e.kind === "shortcut") return void runShortcutById(e.id);
  if (e.kind === "command") return runCommand(e.tab, e.id);
  if (e.kind === "newTab") return void openLinkInNewTab(e.url, { near: forgorTabOf(e.tab), background: e.background === true }).catch(showError);
  if (e.kind === "found") {
    if (get().find.tab === e.tab) set({ find: { ...get().find, count: e.count, index: e.index } });
    return;
  }
  const tab = get().tabs[e.tab];
  if (!tab) return;
  // A page still on its way keeps the address asked for (the webview says "" until it has one).
  const url = e.url || tab.url;
  patch(e.tab, { url, title: e.title, loading: e.loading, progress: e.progress, canBack: e.canBack, canForward: e.canForward });
  if (url !== tab.url || e.title !== tab.title) saveTabsSoon();
  // Another site (or a page just made): its own zoom.
  if (url && zoomedFor.get(e.tab) !== hostOf(url)) applyZoom(e.tab, url);
  if (url && !e.loading) wantIcon(url);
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
    tabs[id] = { ...t, started: false, loading: false, closedAt: Date.now() };
    changed = true;
  }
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
  const stops: (() => void)[] = [onBrowserEvent(onEvent)];
  const noteView = (v: View | null) => isBrowserView(v) && get().lastTab !== v.param && set({ lastTab: v.param });
  noteView(useUI.getState().view);
  void load()
    .catch((e) => showError(e, "Couldn't read the browser's tabs"))
    .then(() => {
      if (stopped) return;
      set({ loaded: true });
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
    zoomedFor.clear();
    set({ tabs: Object.fromEntries(Object.entries(get().tabs).map(([id, t]) => [id, { ...t, started: false, loading: false }])) });
  };
}
