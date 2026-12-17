import { withReadableErrors } from "@/lib/serviceError";
import { onTauriEvent } from "./events";
import { viewLife } from "./viewLife";
import { isTauri } from "./env";
import type { PageLoadError } from "@/components/PageLoadFailed";

/**
 * Hubspot plugin: HubSpot projects on this computer and their npm scripts in a
 * real terminal (src-tauri/src/hubspot.rs, a pty), and a browser tab for
 * HubSpot work (src-tauri/src/hubspot_view.rs, a child webview). The browser
 * build has fakes (`fakeHubspot`, e2e: `__wn.fakeHubspot`).
 */

export interface HubAccount {
  name: string | null;
  id: number;
}

export interface HubProject {
  /** Its folder's full path (also its id). */
  path: string;
  folder: string;
  /** "react": a developer project (hsproject.json, `hs project upload`); "hubl": a theme uploaded with `hs watch`/`hs upload`. */
  kind: "react" | "hubl";
  /** package.json's scripts: [name, command]. */
  scripts: [string, string][];
  /** The accounts its HubSpot CLI knows (names and ids only). */
  accounts: HubAccount[];
  /** The account the CLI uses when a script doesn't name one (a name or an id, as written). */
  defaultAccount: string | null;
  /** "project": its own hubspot.config.yml; "global": ~/.hscli/config.yml. */
  accountsFrom: "project" | "global";
  branch: string | null;
  /** React: the theme's folder, relative to the project. */
  themeDir: string | null;
}

export interface TermSession {
  id: number;
  path: string;
  script: string;
  running: boolean;
  code: number | null;
  started: number;
}

/** `data`: base64 of what the script printed. */
export type TermEvent = { kind: "output"; id: number; data: string } | { kind: "exit"; id: number; code: number | null };

export type ViewEvent =
  | { kind: "shortcut"; id: string }
  | { kind: "page"; url: string; loading: boolean }
  /** ⌘F / ⌘G / ⇧⌘G pressed in the page. */
  | { kind: "find"; to: "open" | "next" | "previous" }
  /** The find bar's result: `index` of `count`. */
  | { kind: "found"; count: number; index: number }
  /** A page didn't load (macOS): the tab shows an error page until a page loads. */
  | { kind: "error"; error: PageLoadError };

/**
 * A native sheet the desktop app shows over the HubSpot tab ("Leave this page?", a password-protected
 * site's sign-in): the browser build only records it, and e2e answers it (`fakeHubspot.answer`).
 */
export interface FakeSheet {
  kind: "leave" | "sign-in";
  host: string;
  /** sign-in: what the site calls itself. */
  realm?: string;
  /** sign-in: the last user name or password was wrong. */
  failed?: boolean;
}

export interface HubDomain {
  domain: string;
  primary: boolean;
}

export interface AccountInfo {
  /** app.hubspot.com, app-eu1.hubspot.com… */
  uiDomain: string | null;
  /** The domains its site pages may use (the Site button picks one). */
  domains: HubDomain[];
}

/** A page as HubSpot keeps it (`hubspot_page_details`). */
export interface PageDetails {
  name: string | null;
  /** The published address (also set while it isn't published yet). */
  url: string | null;
  /** The draft's preview (`?hs_preview=<key>-<id>`). */
  previewUrl: string | null;
  published: boolean;
  /** A blog's listing page: its address is the blog's, and HubSpot gives no preview key for it. */
  listing?: boolean;
}

export interface PageInfo {
  portalId: number | null;
  contentId: number | null;
  /** SITE_PAGE, LANDING_PAGE, BLOG_POST… */
  contentType: string | null;
}

async function call<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  // `hs api` failures made readable (an HTML error page becomes a sentence, the page goes to the console).
  return withReadableErrors(() => invoke<T>(cmd, args), "HubSpot");
}

async function listen<T>(event: string, fn: (payload: T) => void): Promise<() => void> {
  return onTauriEvent<T>(event, fn);
}

const encode = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

// ------------------------------------------------------------------ fake

const termListeners = new Set<(e: TermEvent) => void>();

/** The browser build's projects and terminals (and e2e's: `__wn.fakeHubspot`). */
export interface HubdbTable {
  id: string;
  label: string;
  name: string;
}

export const fakeHubspot = {
  /** Something outside Forgor serves hslocal.net:3000. */
  localUp: false,
  /** HubDB tables per account. */
  hubdb: new Map<number, HubdbTable[]>([
    [
      145818607,
      [
        { id: "5001", label: "FAQ", name: "faq" },
        { id: "5002", label: "Team members", name: "team" },
        { id: "5003", label: "Vacancies", name: "vacancies" },
      ],
    ],
  ]),
  roots: ["/Users/you/Projects"] as string[],
  /** The folder the next "Add folder" picks. */
  nextRoot: "/Users/you/Clients" as string | null,
  projects: [
    {
      path: "/Users/you/Projects/acme-website",
      folder: "acme-website",
      kind: "react",
      scripts: [
        ["start", "cd src/theme/acme && npm start"],
        ["deploy", "./scripts/deploy.sh"],
        ["lint", "eslint src/theme/acme"],
      ],
      accounts: [
        { name: "sandbox", id: 145818607 },
        { name: "acme", id: 26940024 },
      ],
      defaultAccount: "145818607",
      accountsFrom: "global",
      branch: "feat/ACME-12-hero",
      themeDir: "src/theme/acme",
    },
    {
      path: "/Users/you/Projects/globex-website",
      folder: "globex-website",
      kind: "hubl",
      scripts: [
        ["start", "webpack serve --mode=development --open"],
        ["watch-sandbox", 'concurrently "webpack --watch" "hs watch --account=sandbox src globex"'],
        ["watch-live", 'concurrently "webpack --watch" "hs watch --account=live src globex"'],
        ["upload-sandbox", "webpack && hs upload --account=sandbox src globex"],
        ["upload-live", "webpack && hs upload --account=live src globex"],
        ["fetch-live-overwrite", "hs fetch --account=live --overwrite globex src"],
        ["watch-windows", "set NODE_ENV=production && webpack --watch"],
      ],
      accounts: [
        { name: "sandbox", id: 145818607 },
        { name: "live", id: 25187927 },
      ],
      defaultAccount: "live",
      accountsFrom: "project",
      branch: "develop",
      themeDir: null,
    },
  ] as HubProject[],
  sessions: [] as (TermSession & { output: string })[],
  /** The global CLI's accounts. */
  globalAccounts: [
    { name: "sandbox", id: 145818607 },
    { name: "acme", id: 26940024 },
  ] as HubAccount[],
  accountInfo: new Map<number, AccountInfo>([
    [145818607, { uiDomain: "app-eu1.hubspot.com", domains: [] }],
    [26940024, { uiDomain: "app-eu1.hubspot.com", domains: [{ domain: "26940024.hs-sites-eu1.com", primary: false }, { domain: "www.acme.com", primary: true }] }],
    [25187927, { uiDomain: "app.hubspot.com", domains: [{ domain: "www.brand.com", primary: true }, { domain: "www.globex.com", primary: false }] }],
  ]),
  /** Environment switches (`hs account use`). */
  switched: [] as { path: string; account: number }[],
  /** The account each run was given (React deploys). */
  runAccounts: [] as (number | null)[],
  /** The fake page's text (find). */
  text: "Acme website: welcome to Acme. Acme makes things.",
  findIndex: 0,
  /** The inspector button (the desktop app opens the Web Inspector). */
  devtools: false,
  /** The system scrollbar width the browser build reports. */
  scrollbar: 0,
  /** Where the fake tab is. */
  url: "https://app.hubspot.com/",
  opened: [] as string[],
  pages: new Map<string, PageInfo>(),
  /** The page in the tab has unsaved changes (it set `beforeunload`): leaving it asks first. */
  unsaved: false,
  /** Password-protected sites (HTTP Basic): host → the right user name and password, and the realm. */
  protectedSites: new Map<string, { user: string; password: string; realm: string }>(),
  /** Sites signed in to (WebKit keeps the sign-in until Forgor quits). */
  signedIn: new Set<string>(),
  /** Addresses that don't load: address prefix → the error WebKit gives. */
  failing: new Map<string, { code: number; domain: string; message: string }>(),
  /** The native sheet over the tab, if any. */
  sheet: null as FakeSheet | null,
  /** Answers the sheet: Leave / Sign in (`ok`, with the user name and password) or Stay / Cancel. */
  answer(ok: boolean, user = "", password = "") {
    const answer = sheetAnswer;
    this.sheet = null;
    sheetAnswer = null;
    answer?.(ok, user, password);
  },
  /** Page id → what HubSpot says about it. */
  pageDetails: new Map<number, PageDetails>(),
  nextId: 1,
  emit(e: TermEvent) {
    const s = this.sessions.find((x) => x.id === e.id);
    if (s && e.kind === "output") s.output += atob(e.data);
    if (s && e.kind === "exit") Object.assign(s, { running: false, code: e.code });
    for (const fn of termListeners) fn(e);
  },
  /** As if ⌘F (or ⌘G / ⇧⌘G) was pressed in the tab. */
  pressFind(to: "open" | "next" | "previous" = "open") {
    for (const fn of viewListeners) fn({ kind: "find", to });
  },
  /** The running script prints this. */
  print(id: number, text: string) {
    this.emit({ kind: "output", id, data: encode(text) });
  },
  /** The running script ends. */
  exit(id: number, code = 0) {
    this.emit({ kind: "exit", id, code });
  },
};

let sheetAnswer: ((ok: boolean, user: string, password: string) => void) | null = null;

/** Like the desktop app's sheets: one at a time, a second question while one shows gets its default answer. */
function askSheet(sheet: FakeSheet, answer: (ok: boolean, user: string, password: string) => void, fallback: () => void) {
  if (fakeHubspot.sheet) return fallback();
  fakeHubspot.sheet = sheet;
  sheetAnswer = answer;
}

const fakeHost = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

/** The fake tab loads `url` the way WebKit would: "Leave this page?" first, then the load fails, asks for a sign-in, or arrives. */
function fakeLoad(url: string) {
  if (!fakeHubspot.unsaved) return fakeArrive(url, false);
  askSheet(
    { kind: "leave", host: fakeHost(fakeHubspot.url) },
    (leave) => {
      if (!leave) return;
      fakeHubspot.unsaved = false;
      fakeArrive(url, false);
    },
    () => {},
  );
}

function fakeArrive(url: string, failed: boolean) {
  const failing = [...fakeHubspot.failing].find(([prefix]) => url.startsWith(prefix))?.[1];
  if (failing) {
    const certificate = failing.domain === "NSURLErrorDomain" && failing.code <= -1201 && failing.code >= -1204;
    const error = { url, host: fakeHost(url).replace(/:\d+$/, ""), certificate, ...failing };
    for (const fn of viewListeners) fn({ kind: "error", error });
    return;
  }
  const host = fakeHost(url);
  const site = fakeHubspot.protectedSites.get(host);
  if (site && !fakeHubspot.signedIn.has(host)) {
    // Cancel (or a second question): the site's own "401" page.
    return askSheet(
      { kind: "sign-in", host, realm: site.realm, failed },
      (ok, user, password) => {
        if (!ok) return fakeShow(url);
        if (user !== site.user || password !== site.password) return fakeArrive(url, true);
        fakeHubspot.signedIn.add(host);
        fakeShow(url);
      },
      () => fakeShow(url),
    );
  }
  fakeShow(url);
}

function fakeShow(url: string) {
  fakeHubspot.url = url;
  for (const fn of viewListeners) fn({ kind: "page", url, loading: false });
}

const fakeInfo = ({ output: _output, ...s }: TermSession & { output: string }): TermSession => s;

// ------------------------------------------------------------------ projects

export const hubspotRoots = (): Promise<string[]> => (isTauri() ? call("hubspot_roots") : Promise.resolve([...fakeHubspot.roots]));

/** Adds a projects folder, picked in the system's dialog. null: cancelled. */
export async function pickHubspotRoot(): Promise<string | null> {
  if (isTauri()) return call("hubspot_pick_root");
  const root = fakeHubspot.nextRoot;
  if (root && !fakeHubspot.roots.includes(root)) fakeHubspot.roots.push(root);
  return root;
}

export async function removeHubspotRoot(path: string): Promise<void> {
  if (isTauri()) return call("hubspot_remove_root", { path });
  fakeHubspot.roots = fakeHubspot.roots.filter((r) => r !== path);
}

export async function hubspotProjects(): Promise<HubProject[]> {
  if (isTauri()) return call("hubspot_projects");
  return fakeHubspot.projects.filter((p) => fakeHubspot.roots.some((r) => p.path.startsWith(r + "/")));
}

export async function globalAccounts(): Promise<HubAccount[]> {
  if (isTauri()) return call("hubspot_global_accounts");
  return [...fakeHubspot.globalAccounts];
}

/** An account's app domain (read with the HubSpot CLI's own login). */
/** The account's HubDB tables, sorted by label (`hs api` with the CLI's login: src-tauri/src/hubspot.rs). */
export async function hubdbTables(path: string, account: number): Promise<HubdbTable[]> {
  if (isTauri()) return call("hubspot_hubdb_tables", { path, account });
  const tables = fakeHubspot.hubdb.get(account);
  if (!tables) throw new Error(`No HubSpot CLI login has account ${account}: add it with \`hs account auth\`.`);
  return tables;
}

export async function accountInfo(path: string, account: number): Promise<AccountInfo> {
  if (isTauri()) return call("hubspot_account_info", { path, account });
  const info = fakeHubspot.accountInfo.get(account);
  if (!info) throw new Error("hs api: account not found");
  return info;
}

/**
 * Makes `account` the HubSpot CLI's default for the project (the environment
 * switch): HubL projects' own CLI and config, else the global CLI. Returns the
 * project read again.
 */
export async function switchHubspotAccount(path: string, account: number): Promise<HubProject> {
  if (isTauri()) return call("hubspot_use_account", { path, account });
  const p = fakeHubspot.projects.find((x) => x.path === path);
  const a = p?.accounts.find((x) => x.id === account);
  if (!p || !a) throw new Error(`Account ${account} isn't in this project's config.`);
  const key = a.name ?? String(account);
  // The global CLI's default is shared by every project that uses it.
  for (const x of fakeHubspot.projects) if (x === p || (p.accountsFrom === "global" && x.accountsFrom === "global")) x.defaultAccount = p.accountsFrom === "global" ? String(account) : key;
  fakeHubspot.switched.push({ path, account });
  return { ...p };
}

// ------------------------------------------------------------------ terminals

/** `account`: passed on as `-- --account=<id>` (React projects' deploy to an environment). */
export async function runScript(path: string, script: string, account: number | null, cols: number, rows: number): Promise<TermSession> {
  if (isTauri()) return call("hubspot_run", { path, script, account, cols, rows });
  fakeHubspot.runAccounts.push(account);
  const running = fakeHubspot.sessions.find((s) => s.running && s.path === path && s.script === script);
  if (running) return fakeInfo(running);
  const s = { id: fakeHubspot.nextId++, path, script, running: true, code: null, started: Date.now(), output: "" };
  fakeHubspot.sessions.push(s);
  setTimeout(() => fakeHubspot.print(s.id, `\r\n> ${script}\r\n\r\n`), 0);
  return fakeInfo(s);
}

export async function termSessions(): Promise<TermSession[]> {
  if (isTauri()) return call("hubspot_sessions");
  return fakeHubspot.sessions.map(fakeInfo);
}

/** What the session printed so far (base64). */
/** Whether something answers on hslocal.net:3000 (a dev server Forgor may not have started). */
export async function localServerUp(): Promise<boolean> {
  if (isTauri()) return call("hubspot_local_up");
  return fakeHubspot.localUp;
}

export async function termOutput(id: number): Promise<string> {
  if (isTauri()) return call("hubspot_output", { id });
  return encode(fakeHubspot.sessions.find((s) => s.id === id)?.output ?? "");
}

export async function termWrite(id: number, data: string): Promise<void> {
  if (isTauri()) return call("hubspot_write", { id, data });
  const s = fakeHubspot.sessions.find((x) => x.id === id);
  if (!s?.running) return;
  if (data === "\x03") return void setTimeout(() => fakeHubspot.exit(id, 130), 0);
  fakeHubspot.print(id, data.replace(/\r/g, "\r\n"));
}

export async function termResize(id: number, cols: number, rows: number): Promise<void> {
  if (isTauri()) return call("hubspot_resize", { id, cols, rows });
}

/** Ctrl+C, then harder if the script doesn't end. */
export async function termStop(id: number): Promise<void> {
  if (isTauri()) return call("hubspot_stop", { id });
  return termWrite(id, "\x03");
}

/** Removes a finished session. */
export async function termForget(id: number): Promise<void> {
  if (isTauri()) return call("hubspot_forget", { id });
  fakeHubspot.sessions = fakeHubspot.sessions.filter((s) => s.id !== id || s.running);
}

export async function onTermEvent(fn: (e: TermEvent) => void): Promise<() => void> {
  if (isTauri()) return listen<TermEvent>("hubspot://term", fn);
  termListeners.add(fn);
  return () => termListeners.delete(fn);
}

// ------------------------------------------------------------------ the HubSpot tab

const viewListeners = new Set<(e: ViewEvent) => void>();

const hubspotView = viewLife(
  () => (isTauri() ? call("hubspot_view_start") : Promise.resolve()),
  () => (isTauri() ? call("hubspot_view_stop") : Promise.resolve()),
);
export const startHubspotView = () => hubspotView.start();
export const stopHubspotView = () => hubspotView.stop();

/** `area`: the tab's whole width when the page is narrower (a device width), where a docked Web Inspector goes next to it. */
export function placeHubspotView(rect: { x: number; y: number; width: number; height: number; viewport: number; window: string }, zoom: number, area?: { x: number; width: number }): Promise<void> {
  if (!isTauri()) return Promise.resolve();
  const around = area ? { areaX: area.x * zoom, areaWidth: area.width * zoom } : {};
  return call("hubspot_view_place", { x: rect.x * zoom, y: rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom, viewport: rect.viewport * zoom, window: rect.window, ...around });
}

export const hideHubspotView = () => (isTauri() ? call("hubspot_view_hide") : Promise.resolve());

export async function openInHubspotView(url: string): Promise<void> {
  if (isTauri()) return call("hubspot_view_open", { url });
  fakeHubspot.opened.push(url);
  fakeLoad(url);
}

export async function hubspotViewUrl(): Promise<string | null> {
  if (isTauri()) return call("hubspot_view_url");
  return fakeHubspot.url;
}

/** Opens or closes the Web Inspector for the HubSpot tab (desktop app only). */
/** The system scrollbar's width in px (0 with overlay scrollbars, and in the browser build). */
export async function hubspotScrollbarWidth(): Promise<number> {
  if (!isTauri()) return fakeHubspot.scrollbar;
  return call<number>("hubspot_scrollbar_width");
}

export async function hubspotViewDevtools(): Promise<void> {
  if (isTauri()) return call("hubspot_view_devtools");
  fakeHubspot.devtools = !fakeHubspot.devtools;
}

/** Searches the page (the find bar); the result comes as a `found` event. */
export async function hubspotViewFind(text: string, backwards: boolean, fresh: boolean): Promise<void> {
  if (isTauri()) return call("hubspot_view_find", { text, backwards, fresh });
  const count = text ? fakeHubspot.text.toLowerCase().split(text.toLowerCase()).length - 1 : 0;
  const i = fakeHubspot.findIndex;
  fakeHubspot.findIndex = !count ? 0 : fresh || !i ? 1 : backwards ? (i <= 1 ? count : i - 1) : i >= count ? 1 : i + 1;
  for (const fn of viewListeners) fn({ kind: "found", count, index: fakeHubspot.findIndex });
}

/** Gives the HubSpot tab the keys again. */
export const focusHubspotView = () => (isTauri() ? call("hubspot_view_focus") : Promise.resolve());

export async function hubspotViewGo(to: "back" | "forward" | "reload"): Promise<void> {
  if (isTauri()) return call("hubspot_view_go", { to });
  if (to === "reload") fakeLoad(fakeHubspot.url);
}

export async function onHubspotViewEvent(fn: (e: ViewEvent) => void): Promise<() => void> {
  if (isTauri()) return listen<ViewEvent>("hubspot://event", fn);
  viewListeners.add(fn);
  return () => viewListeners.delete(fn);
}

/** A page's (or blog post's) address, preview and published state, read with the HubSpot CLI's login. */
/** `listing`: the editor's address says it's a blog listing page (Rust also finds that out when a blog post with that id doesn't exist). */
export async function hubspotPageDetails(path: string, account: number, id: number, blog: boolean, listing = false): Promise<PageDetails> {
  if (isTauri()) return call("hubspot_page_details", { path, account, id, blog, listing });
  const d = fakeHubspot.pageDetails.get(id);
  if (!d) throw new Error("hs api: page not found");
  return d;
}

/** Which HubSpot page a public address is (portal, page id, kind). */
export async function hubspotPageInfo(url: string): Promise<PageInfo> {
  if (isTauri()) return call("hubspot_page_info", { url });
  return fakeHubspot.pages.get(url) ?? { portalId: null, contentId: null, contentType: null };
}
