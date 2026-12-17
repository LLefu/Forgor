import { create } from "zustand";
import { readResponsiveSize, type ResponsiveSize } from "@/components/ResponsiveFrame";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { confirmDialog } from "@/components/ConfirmDialog";
import { showError, showNotice } from "@/components/Toasts";
import type { PageLoadError } from "@/components/PageLoadFailed";
import {
  accountInfo,
  globalAccounts,
  hubspotPageDetails,
  hubspotPageInfo,
  hubspotProjects,
  hubspotRoots,
  focusHubspotView,
  hubspotViewFind,
  hubspotViewGo,
  hubspotViewUrl,
  localServerUp,
  onHubspotViewEvent,
  onTermEvent,
  openInHubspotView,
  pickHubspotRoot,
  removeHubspotRoot,
  runScript,
  termForget,
  termSessions,
  termStop,
  switchHubspotAccount,
  type AccountInfo,
  type HubAccount,
  type HubProject,
  type PageDetails,
  type TermSession,
} from "@/platform/hubspot";
import { useUI } from "@/app/store";
import { beginWork, type WorkHandle } from "@/app/workLog";
import { pluginView } from "../host";
import { DEFAULT_PLACES, LOCAL, appBase, appPortal, devServerReady, editorAddress, modeOf, parseEditorUrl, previewOf, withParam } from "./links";
import { ENVS, guessEnvs, pickDomain, scriptFor, type Env } from "./envs";
import { accountLabel, findAccount, prettyName, type Action, type Group } from "./scripts";

export const PLUGIN = "hubspot";

/** What Forgor keeps per project (the rest is read from its folder). */
export interface ProjectSettings {
  name?: string;
  /** The Accept and Prod accounts (undefined: guessed from the names; null: none). */
  accept?: number | null;
  prod?: number | null;
  /** The environment the bar is on. */
  env?: Env;
}

interface HubspotState {
  loaded: boolean;
  roots: string[];
  projects: HubProject[];
  /** The global CLI's accounts (the Sandbox setting picks from them). */
  globalAccounts: HubAccount[];
  /** The Sandbox account, one for every project. */
  sandbox: number | null;
  selected: string | null;
  settings: Record<string, ProjectSettings>;
  /** Per account id: its app domain and site domains (from HubSpot, kept). */
  accounts: Record<number, AccountInfo>;
  /** Accounts being looked up, and ones that failed (id → why). */
  lookingUp: Record<number, true>;
  lookupErrors: Record<number, string>;
  sessions: TermSession[];
  /** Terminals closed while still running: hidden at once, forgotten once the script has stopped. */
  closing: number[];
  /** Per project: the terminal shown. */
  shown: Record<string, number>;
  /** Projects whose dev server said it's ready. */
  devReady: Record<string, true>;
  /** The tab's address, and whether a page is loading. */
  url: string | null;
  loading: boolean;
  /** The last page didn't load (macOS): the tab shows an error page until a page loads. */
  error: PageLoadError | null;
  /** The HubSpot page the tab shows, once worked out. */
  page: ShownPage | null;
  /** A project picked while the CLI is on another project's account: asks before switching. */
  askSwitch: string | null;
  /** The project whose environment is being switched. */
  switching: string | null;
  /** The find bar (⌘F): open, its text, and what it found. */
  find: { open: boolean; text: string; count: number; index: number; focus: number };
  /** Forgor folder id → the projects linked to it (the page lists only these). */
  links: Record<string, string[]>;
  /** HubSpot places in the bar, in order (`APP_PLACES` ids). */
  places: string[];
  /** Per account: the HubDB tables picked for the HubDB menu (none until picked). */
  hubdb: Record<number, { id: string; label: string }[]>;
}

export const useHubspot = create<HubspotState>(() => ({
  loaded: false,
  roots: [],
  projects: [],
  globalAccounts: [],
  sandbox: null,
  selected: null,
  settings: {},
  accounts: {},
  lookingUp: {},
  lookupErrors: {},
  sessions: [],
  closing: [],
  shown: {},
  devReady: {},
  url: null,
  loading: false,
  error: null,
  page: null,
  askSwitch: null,
  switching: null,
  find: { open: false, text: "", count: 0, index: 0, focus: 0 },
  links: {},
  places: DEFAULT_PLACES,
  hubdb: {},
}));

const set = useHubspot.setState;
const get = useHubspot.getState;

export const projectName = (p: HubProject, settings = get().settings) => settings[p.path]?.name?.trim() || prettyName(p.folder);

export const useSelectedProject = () => useHubspot((s) => s.projects.find((p) => p.path === s.selected) ?? null);

// ------------------------------------------------------------------ environments

/** The account an environment uses for a project (null: not set up). */
export function envAccount(p: HubProject, env: Env, s: Pick<HubspotState, "settings" | "sandbox"> = get()): number | null {
  if (env === "sandbox") return s.sandbox;
  const chosen = s.settings[p.path]?.[env];
  return chosen !== undefined ? chosen : guessEnvs(p, s.sandbox)[env];
}

/** The environment the HubSpot CLI is on for this project (its default account), if it's one of them. */
export function cliEnv(p: HubProject, s: Pick<HubspotState, "settings" | "sandbox"> = get()): Env | null {
  const current = findAccount(p, null)?.id;
  if (current === undefined) return null;
  return ENVS.map((e) => e.env).find((env) => envAccount(p, env, s) === current) ?? null;
}

/** The environment the buttons and links use: the CLI's, else the one last picked. */
export const projectEnv = (p: HubProject, settings = get().settings): Env => cliEnv(p, { settings, sandbox: get().sandbox }) ?? settings[p.path]?.env ?? "sandbox";

/** Why an environment can't be switched to (null: it can). */
export function envBlocked(p: HubProject, env: Env): string | null {
  const id = envAccount(p, env);
  if (id === null) return `${ENVS.find((e) => e.env === env)!.label} isn't set up: pick its account in the project's settings (right-click it in the projects bar)`;
  if (!p.accounts.some((a) => a.id === id)) return `Account ${id} isn't in ${p.accountsFrom === "project" ? "this project's hubspot.config.yml" : "the HubSpot CLI's config"}: add it with hs account auth`;
  return null;
}

/** "Prod · lucanet (26940024)". */
export function envTitle(p: HubProject, env: Env): string {
  const id = envAccount(p, env);
  const label = ENVS.find((e) => e.env === env)!.label;
  if (id === null) return `${label} (not set up)`;
  const account = [...p.accounts, ...get().globalAccounts].find((a) => a.id === id);
  return `${label} · ${account ? accountLabel(account) : id}`;
}

/**
 * Switches the environment: the HubSpot CLI's default account (HubL: the
 * project's own CLI and config; React: the global CLI), then the tab goes to
 * that account.
 */
export async function setEnv(p: HubProject, env: Env) {
  const blocked = envBlocked(p, env);
  const id = envAccount(p, env);
  if (blocked || id === null) return showNotice("Hubspot", blocked ?? "Not set up.");
  set({ switching: p.path });
  try {
    await switchHubspotAccount(p.path, id);
    await saveProjectSettings(p.path, { env });
    // The global CLI's default is every React project's: read them all again.
    await loadProjects();
    if (!get().accounts[id]) await lookUpAccount(p, id);
    goToAccount(p, id);
  } catch (e) {
    showError(e, "Couldn't switch the environment");
  } finally {
    set({ switching: null });
  }
}

/** The tab to the same place in another account (on the site: its site), else that account's HubSpot home. */
function goToAccount(p: HubProject, id: number) {
  const url = get().url;
  const here = appPortal(url);
  if (here && url && !parseEditorUrl(url)) {
    const u = new URL(url);
    u.pathname = u.pathname.replace(/^(\/[^/]+\/)\d+/, `$1${id}`);
    const base = appBases.get(id) ?? (get().accounts[id] ? appFor(id) : here.base);
    return openUrl(base + u.pathname + u.search + u.hash);
  }
  if (modeOf(url) === "live") return void goSite(p);
  openUrl(`${appBases.get(id) ?? appFor(id)}/global-home/${id}`);
}

/**
 * Picking a project: when the HubSpot CLI isn't on one of its environments
 * (another project's account), ask first and switch it (`askSwitch`).
 */
export function pickProject(path: string) {
  const p = get().projects.find((x) => x.path === path);
  if (!p || path === get().selected) return;
  if (cliEnv(p) === null && ENVS.some(({ env }) => !envBlocked(p, env))) return set({ askSwitch: path });
  selectProject(path);
  followProject(p);
}

/** The account the tab shows (HubSpot's app, a site page we know, or an `<id>.hs-sites…` address), if known. */
function tabAccount(): number | null {
  const { url, page } = get();
  if (!url) return null;
  return appPortal(url)?.portal ?? (page?.url === url ? page.ref?.portal : null) ?? portalFromHost(url);
}

/** After picking a project: the tab goes to its environment's account, unless it's already there (another project's site or account otherwise stays on screen). */
function followProject(p: HubProject) {
  const id = envAccount(p, projectEnv(p));
  if (id === null || tabAccount() === id) return;
  goToAccount(p, id);
}

export async function switchToProject(path: string, env: Env) {
  const p = get().projects.find((x) => x.path === path);
  set({ askSwitch: null });
  if (!p) return;
  selectProject(path);
  await setEnv(p, env);
}

export const cancelSwitch = () => set({ askSwitch: null });

/** Reads an account's app domain from HubSpot (once; `again` to refresh). */
export async function lookUpAccount(p: HubProject, id: number, again = false) {
  const s = get();
  if ((!again && s.accounts[id]) || s.lookingUp[id]) return;
  set({ lookingUp: { ...s.lookingUp, [id]: true } });
  try {
    const info = await accountInfo(p.path, id);
    const accounts = { ...get().accounts, [id]: info };
    const { [id]: _done, ...lookupErrors } = get().lookupErrors;
    set({ accounts, lookupErrors });
    await setPluginValue(PLUGIN, "accounts", accounts);
  } catch (e) {
    set({ lookupErrors: { ...get().lookupErrors, [id]: e instanceof Error ? e.message : String(e) } });
  } finally {
    const { [id]: _gone, ...lookingUp } = get().lookingUp;
    set({ lookingUp });
  }
}

export async function setSandbox(id: number) {
  set({ sandbox: id });
  await setPluginValue(PLUGIN, "sandbox", id);
}

/** HubSpot's app for an account (app-eu1 for EU accounts, once known). */
export const appFor = (id: number | null) => appBase(id !== null ? get().accounts[id]?.uiDomain : null);

// ------------------------------------------------------------------ projects

export async function loadProjects() {
  try {
    const [roots, projects, global] = await Promise.all([hubspotRoots(), hubspotProjects(), globalAccounts()]);
    const selected = get().selected;
    const sandbox = get().sandbox ?? global.find((a) => a.name === "sandbox")?.id ?? null;
    set({ roots, projects, globalAccounts: global, sandbox, loaded: true, selected: pickSelected(projects, selected) });
    lookUpSelected();
  } catch (e) {
    set({ loaded: true });
    showError(e, "Couldn't read your HubSpot projects");
  }
}

/** Paths of the projects linked to a folder. */
export const linkedPaths = (links = get().links) => new Set(Object.values(links).flat());

/** The selection when it's still a linked project, else the first linked one. */
function pickSelected(projects: HubProject[], selected: string | null, links = get().links): string | null {
  const linked = linkedPaths(links);
  const shown = projects.filter((p) => linked.has(p.path));
  return shown.some((p) => p.path === selected) ? selected : (shown[0]?.path ?? null);
}

async function saveLinks(links: Record<string, string[]>) {
  set({ links, selected: pickSelected(get().projects, get().selected, links) });
  await setPluginValue(PLUGIN, "links", links);
}

/** Links a project to a Forgor folder (it then shows on the Hubspot page). */
export async function linkProject(folderId: string, path: string) {
  const links = get().links;
  await saveLinks({ ...links, [folderId]: [...(links[folderId] ?? []).filter((x) => x !== path), path] });
  if (!get().selected) selectProject(path);
}

export async function unlinkProject(folderId: string, path: string) {
  const { [folderId]: current = [], ...rest } = get().links;
  const left = current.filter((x) => x !== path);
  await saveLinks(left.length ? { ...rest, [folderId]: left } : rest);
}

/** Opens the Hubspot page on a project. */
export function openProject(path: string) {
  pickProject(path);
  useUI.getState().setView(pluginView(PLUGIN, "main"));
}

export async function setPlaces(places: string[]) {
  set({ places });
  await setPluginValue(PLUGIN, "places", places);
}

/** The HubDB tables an account's HubDB menu lists, in this order. */
export async function setHubdbTables(portal: number, tables: { id: string; label: string }[]) {
  const hubdb = { ...get().hubdb, [portal]: tables };
  set({ hubdb });
  await setPluginValue(PLUGIN, "hubdb", hubdb);
}

/** The selected project's environment's account, so its site and app domain are there. */
function lookUpSelected() {
  const p = get().projects.find((x) => x.path === get().selected);
  if (!p) return;
  const id = envAccount(p, projectEnv(p));
  if (id !== null) void lookUpAccount(p, id);
}

export async function addRoot() {
  try {
    if (await pickHubspotRoot()) await loadProjects();
  } catch (e) {
    showError(e, "Couldn't add the folder");
  }
}

export async function removeRoot(path: string) {
  await removeHubspotRoot(path);
  await loadProjects();
}

export function selectProject(path: string) {
  set({ selected: path });
  void setPluginValue(PLUGIN, "selected", path);
  lookUpSelected();
}

export async function saveProjectSettings(path: string, patch: Partial<ProjectSettings>) {
  const settings = { ...get().settings, [path]: { ...get().settings[path], ...patch } };
  set({ settings });
  await setPluginValue(PLUGIN, "projects", settings);
}

// ------------------------------------------------------------------ terminals

/** Live output per terminal (xterm writes it as it comes). */
const sinks = new Map<number, (bytes: Uint8Array) => void>();
export function attachOutput(id: number, fn: (bytes: Uint8Array) => void) {
  sinks.set(id, fn);
  return () => {
    if (sinks.get(id) === fn) sinks.delete(id);
  };
}

/** The last few KB each terminal printed, as text (whether the dev server is up is read from it). */
const tails = new Map<number, string>();

export const decodeBase64 = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

/** The size the next terminal starts with (the panel's, once it was drawn). */
export const termSize = { cols: 120, rows: 30 };

export async function refreshSessions() {
  set({ sessions: await termSessions() });
}

export const runningIn = (path: string, sessions = get().sessions) => sessions.filter((s) => s.path === path && s.running);

/**
 * Runs a script. `account`: React projects' deploy goes to it (`-- --account=<id>`).
 * `confirm`: asked first (an upload to Accept/Prod, a script that overwrites files…).
 */
export async function runAction(project: HubProject, action: Action, opts: { account?: number | null; confirm?: string | null } = {}): Promise<TermSession | null> {
  const already = get().sessions.find((s) => s.running && s.path === project.path && s.script === action.script);
  if (already) {
    showTerminal(project.path, already.id);
    return already;
  }
  const confirm = opts.confirm !== undefined ? opts.confirm : action.confirm;
  if (confirm) {
    const ok = await confirmDialog({
      title: `Run “${action.script}” in ${projectName(project)}?`,
      message: `${confirm}\n\n${action.command}${opts.account ? ` --account=${opts.account}` : ""}`,
      confirmLabel: "Run",
      destructive: true,
    });
    if (!ok) return null;
  }
  try {
    const session = await runScript(project.path, action.script, opts.account ?? null, termSize.cols, termSize.rows);
    await refreshSessions();
    showTerminal(project.path, session.id);
    return session;
  } catch (e) {
    showError(e, `Couldn't run ${action.script}`);
    return null;
  }
}

/** The bar's Watch / Upload / Deploy for the environment picked. */
export function envAction(p: HubProject, group: Group, env: Env): { action: Action; account: number | null } | null {
  const id = envAccount(p, env);
  if (id === null) return null;
  const own = scriptFor(p, group, id);
  if (own) return { action: own, account: null };
  // React projects: one deploy script (`hs project upload "$@"`), given the account.
  if (p.kind === "react" && group === "deploy") {
    const deploy = p.scripts.find(([name]) => name === "deploy");
    if (deploy) return { action: { script: "deploy", command: deploy[1], group: "deploy", account: null, label: "deploy", confirm: null }, account: id };
  }
  return null;
}

export async function runEnvAction(p: HubProject, group: Group, env: Env) {
  const found = envAction(p, group, env);
  if (!found) return;
  const what = { watch: "Every save goes", upload: "It uploads", deploy: "It deploys" }[group as "watch" | "upload" | "deploy"] ?? "It goes";
  const branch = group === "deploy" && p.branch ? ` (branch ${p.branch})` : "";
  const confirm = env === "sandbox" ? null : `${what}${branch} to ${envTitle(p, env)}.`;
  await runAction(p, found.action, { account: found.account, confirm });
}

export function showTerminal(path: string, id: number) {
  set({ shown: { ...get().shown, [path]: id } });
  openPanel(true);
}

export const stopSession = (id: number) => termStop(id).catch((e) => showError(e, "Couldn't stop it"));

export async function closeSession(id: number) {
  const s = get().sessions.find((x) => x.id === id);
  if (s?.running) {
    const ok = await confirmDialog({ title: `Stop “${s.script}”?`, message: "It's still running. Closing its terminal stops it.", confirmLabel: "Stop and close", destructive: true });
    if (!ok) return;
    set({ closing: [...get().closing, id] });
    try {
      await termStop(id);
      // Ctrl+C, then SIGTERM/SIGKILL after 3 s each (hubspot.rs): wait until it's really gone, then forget it.
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 250));
        await refreshSessions();
        if (!get().sessions.find((x) => x.id === id)?.running) break;
      }
    } finally {
      set({ closing: get().closing.filter((x) => x !== id) });
    }
  }
  await termForget(id);
  tails.delete(id);
  await refreshSessions();
}

// ------------------------------------------------------------------ panel

const PANEL_KEY = "forgor.hubspot.panel";

function readPanel(): { open: boolean; height: number } {
  try {
    const saved = JSON.parse(localStorage.getItem(PANEL_KEY) ?? "null");
    if (saved && typeof saved.height === "number") return { open: !!saved.open, height: saved.height };
  } catch {
    /* no saved panel */
  }
  return { open: false, height: 260 };
}

export const usePanel = create(readPanel);

export function openPanel(open: boolean) {
  usePanel.setState({ open });
  savePanel();
}

export function setPanelHeight(height: number) {
  usePanel.setState({ height: Math.round(Math.max(120, Math.min(height, window.innerHeight - 160))) });
  savePanel();
}

function savePanel() {
  try {
    localStorage.setItem(PANEL_KEY, JSON.stringify(usePanel.getState()));
  } catch {
    /* fine: it opens at the default size */
  }
}

/**
 * The tab's width: the whole area, Bikkelhart's default mobile (375) and tablet (776, from the
 * `sm` breakpoint) widths, or Responsive (any size, dragged at its edges), in CSS px inside the page.
 */
export type Device = "desktop" | "tablet" | "phone" | "responsive";
export const DEVICE_WIDTH: Record<Device, number | null> = { desktop: null, tablet: 776, phone: 375, responsive: null };
const DEVICE_KEY = "forgor.hubspot.device";
const SIZE_KEY = "forgor.hubspot.responsive";

function readDevice(): Device {
  try {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved === "tablet" || saved === "phone" || saved === "responsive") return saved;
  } catch {
    /* no saved width */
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

export const useDevice = create<{ device: Device; size: ResponsiveSize }>(() => ({ device: readDevice(), size: readSize() }));

/** Responsive's size (`save`: remember it, at the end of a drag). */
export function setResponsiveSize(size: ResponsiveSize, save = true) {
  useDevice.setState({ size });
  if (!save) return;
  try {
    localStorage.setItem(SIZE_KEY, JSON.stringify(size));
  } catch {
    /* fine: it starts at the default size */
  }
}

export function setDevice(device: Device) {
  useDevice.setState({ device });
  try {
    localStorage.setItem(DEVICE_KEY, device);
  } catch {
    /* fine: it starts at full width */
  }
}

// ------------------------------------------------------------------ the tab

export function openUrl(url: string) {
  set({ url });
  void watchPage(url);
  void openInHubspotView(url).catch((e) => showError(e, "Couldn't open it"));
}

/** Reload (the bar's button, ⌘R in Forgor's page, the tab's menu): after an error, the address that failed. */
export function reloadTab() {
  const failed = get().error;
  if (failed) return openUrl(failed.url);
  void hubspotViewGo("reload").catch((e) => showError(e, "Couldn't reload"));
}

/** Back: after an error, the page before it (still in the webview: a page that didn't load isn't in its history). */
export function goBack() {
  if (get().error) return set({ error: null });
  void hubspotViewGo("back").catch(() => {});
}

/** The environment's site, its home page (the domain picked from HubSpot's list). */
export async function goSite(p: HubProject) {
  const env = projectEnv(p);
  const id = envAccount(p, env);
  if (id === null) return showNotice("Hubspot", `${projectName(p)} has no ${ENVS.find((e) => e.env === env)!.label} account yet: pick one in its settings (right-click it in the projects bar).`);
  if (!get().accounts[id]) await lookUpAccount(p, id);
  const info = get().accounts[id];
  if (!info) return showError(new Error(get().lookupErrors[id] ?? "HubSpot didn't answer."), "Couldn't find the site");
  openUrl(`https://${pickDomain(info.domains ?? [], p.folder, id, info.uiDomain)}/`);
}

/**
 * Local: the CMS dev server's start page (React projects). Opens it when it's
 * already up: this project's dev server in Forgor, or one Forgor didn't start
 * (port 3000 answers). Another project's dev server in Forgor holds the port:
 * asks to stop it first. Otherwise starts this one and opens it once ready.
 */
export async function goLocal(p: HubProject, devServer: Action | null) {
  const running = devServer ? runningIn(p.path).find((s) => s.script === devServer.script) : undefined;
  if (running || get().devReady[p.path]) {
    if (running && !get().devReady[p.path] && !(await waitForDevServer(p.path, running.id))) return showError(new Error("The dev server didn't say it was ready. Check its terminal."), "Hubspot");
    return openUrl(LOCAL);
  }
  const other = get().sessions.find((s) => s.running && s.path !== p.path && get().devReady[s.path]);
  if (other) {
    const owner = get().projects.find((x) => x.path === other.path);
    const name = owner ? projectName(owner) : other.path.split("/").pop();
    if (!devServer) return showNotice("Hubspot", `${name}'s dev server is on hslocal.net:3000; ${projectName(p)} has no dev server script.`);
    const ok = await confirmDialog({
      title: `Stop ${name}'s dev server?`,
      message: `It's using hslocal.net:3000. ${projectName(p)}'s dev server starts once it has stopped.`,
      confirmLabel: "Stop and start",
    });
    if (!ok) return;
    await termStop(other.id);
    for (let i = 0; i < 40 && get().sessions.find((s) => s.id === other.id)?.running; i++) {
      await new Promise((r) => setTimeout(r, 250));
      await refreshSessions();
    }
    if (get().sessions.find((s) => s.id === other.id)?.running) return showError(new Error(`${name}'s dev server didn't stop. Check its terminal.`), "Hubspot");
  } else if (await localServerUp().catch(() => false)) {
    // Running outside Forgor (a terminal): use it.
    return openUrl(LOCAL);
  }
  if (devServer) {
    const started = await runAction(p, devServer);
    if (!started) return;
    showNotice("Hubspot", "Starting the dev server… it opens when it's ready.");
    if (!(await waitForDevServer(p.path, started.id))) return showError(new Error("The dev server didn't say it was ready. Check its terminal."), "Hubspot");
  }
  openUrl(LOCAL);
}

async function waitForDevServer(path: string, id: number): Promise<boolean> {
  for (let i = 0; i < 240; i++) {
    if (get().devReady[path]) return true;
    if (!get().sessions.find((s) => s.id === id)?.running) return false;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

// ------------------------------------------------------------------ the page shown: Edit / Preview / Live

/** Which HubSpot page the tab shows (in the editor, as a preview or live). */
export interface PageRef {
  portal: number;
  id: number;
  blog: boolean;
  /** A blog listing page (its editor's address said so, or the live page did). */
  listing?: boolean;
}

export interface ShownPage {
  url: string;
  ref: PageRef | null;
  details: PageDetails | null;
  busy: boolean;
  error: string | null;
}

/** Per site address (no query): which page it is. Per "portal:id": its details. */
const infoCache = new Map<string, PageRef | null>();
const detailsCache = new Map<string, PageDetails>();
/** Page id → the page, as last worked out (a preview's address only says the id). */
const knownRefs = new Map<number, PageRef>();
/** Page id → its editor's address as last seen in the tab (Edit goes back there: a blog listing page's may differ from a post's). */
const knownEditors = new Map<number, string>();
/** Per account: the app domain last seen in the tab (app-eu1…). */
const appBases = new Map<number, string>();

const siteKey = (url: string) => {
  try {
    const u = new URL(url);
    return u.origin + u.pathname;
  } catch {
    return url;
  }
};

/** HubSpot's own site addresses carry the account: `145818607.hs-sites-eu1.com`. */
function portalFromHost(url: string): number | null {
  try {
    const m = /^(\d{3,})\.(hs-sites(-[a-z0-9]+)?\.com|hubspotpagebuilder\.[a-z]+)$/.exec(new URL(url).hostname);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

/** The project whose HubSpot CLI knows the account (else the one selected), for `hs api`. */
function projectFor(portal: number): HubProject | null {
  const { projects, selected } = get();
  return projects.find((p) => p.accounts.some((a) => a.id === portal)) ?? projects.find((p) => p.path === selected) ?? projects[0] ?? null;
}

/** Works out which HubSpot page `url` is and what HubSpot says about it. */
export async function watchPage(url: string | null) {
  if (!url) return set({ page: null });
  if (get().page?.url === url) return;
  const here = appPortal(url);
  if (here) appBases.set(here.portal, here.base);
  const mode = modeOf(url);
  if (mode !== "editor" && mode !== "live") return set({ page: { url, ref: null, details: null, busy: false, error: null } });
  set({ page: { url, ref: null, details: null, busy: true, error: null } });
  const still = () => get().page?.url === url;
  try {
    let ref: PageRef | null = parseEditorUrl(url);
    if (ref) knownEditors.set(ref.id, withParam(url, "developerMode", false));
    // A preview names its page (`hs_preview=<key>-<id>`): usually the page just open in the editor.
    const previewId = previewOf(url);
    if (!ref && previewId !== null) ref = knownRefs.get(previewId) ?? null;
    if (!ref) {
      const key = siteKey(url) + (previewId ?? "");
      if (!infoCache.has(key)) {
        const info = await hubspotPageInfo(url).catch(() => null);
        const portal = info?.portalId ?? portalFromHost(url);
        const id = info?.contentId ?? previewId;
        const listing = info?.contentType === "BLOG_LISTING";
        infoCache.set(key, portal && id ? { portal, id, blog: info?.contentType === "BLOG_POST" || listing, listing } : null);
      }
      ref = infoCache.get(key) ?? null;
    }
    if (ref) knownRefs.set(ref.id, ref);
    if (!still()) return;
    if (!ref) return set({ page: { url, ref: null, details: null, busy: false, error: null } });
    set({ page: { url, ref, details: null, busy: true, error: null } });
    const dkey = `${ref.portal}:${ref.id}`;
    let details = detailsCache.get(dkey);
    if (!details) {
      const project = projectFor(ref.portal);
      if (!project) throw new Error("Add your projects folder first: Forgor asks HubSpot about pages with a project's CLI login.");
      details = await hubspotPageDetails(project.path, ref.portal, ref.id, ref.blog, !!ref.listing);
      detailsCache.set(dkey, details);
    }
    if (still()) set({ page: { url, ref, details, busy: false, error: null } });
  } catch (e) {
    if (still()) set({ page: { ...get().page!, busy: false, error: e instanceof Error ? e.message : String(e) } });
  }
}

/** Asks HubSpot again (after publishing, say). */
export function refreshPage() {
  const page = get().page;
  if (page?.ref) detailsCache.delete(`${page.ref.portal}:${page.ref.id}`);
  if (page) infoCache.delete(siteKey(page.url) + (previewOf(page.url) ?? ""));
  set({ page: null });
  void watchPage(page?.url ?? null);
}

export type PageView = "edit" | "preview" | "live";

/** What the tab shows of the page: its editor, its preview or the live page. */
export function pageViewOf(page: ShownPage | null): PageView | null {
  if (!page?.ref) return null;
  if (parseEditorUrl(page.url)) return "edit";
  return previewOf(page.url) !== null ? "preview" : "live";
}

export function goPageView(view: PageView) {
  const page = get().page;
  if (!page?.ref) return;
  const { ref, details } = page;
  if (view === "edit") return openUrl(knownEditors.get(ref.id) ?? editorAddress(ref, appBases.get(ref.portal) ?? appFor(ref.portal)));
  if (view === "preview" && details?.previewUrl) return openUrl(details.previewUrl);
  if (view === "live" && details?.published && details.url) return openUrl(details.url);
}

// ------------------------------------------------------------------ find (⌘F)

/** Opens the find bar (again: focuses and selects its text). */
export function openFind() {
  const find = get().find;
  set({ find: { ...find, open: true, focus: find.focus + 1 } });
}

export function closeFind() {
  set({ find: { ...get().find, open: false, count: 0, index: 0 } });
  void hubspotViewFind("", false, true).catch(() => {});
  void focusHubspotView().catch(() => {});
}

export function setFindText(text: string) {
  set({ find: { ...get().find, text } });
  void hubspotViewFind(text, false, true).catch((e) => showError(e, "Couldn't search the page"));
}

export function findAgain(backwards: boolean) {
  const { text, open } = get().find;
  if (!open) return openFind();
  if (text) void hubspotViewFind(text, backwards, false).catch((e) => showError(e, "Couldn't search the page"));
}

// ------------------------------------------------------------------ start

/** The plugin's `start`: saved settings, projects, terminal and tab events. */
export function startHubspot(): () => void {
  let stopped = false;
  const unlisten: (() => void)[] = [];
  const keep = (p: Promise<() => void>) => void p.then((un) => (stopped ? un() : unlisten.push(un)));
  void (async () => {
    const [settings, selected, sandbox, accounts, links, places, hubdb] = await Promise.all([
      getPluginValue<Record<string, ProjectSettings>>(PLUGIN, "projects", {}),
      getPluginValue<string | null>(PLUGIN, "selected", null),
      getPluginValue<number | null>(PLUGIN, "sandbox", null),
      getPluginValue<Record<number, AccountInfo>>(PLUGIN, "accounts", {}),
      getPluginValue<Record<string, string[]>>(PLUGIN, "links", {}),
      getPluginValue<string[]>(PLUGIN, "places", DEFAULT_PLACES),
      getPluginValue<Record<number, { id: string; label: string }[]>>(PLUGIN, "hubdb", {}),
    ]);
    if (stopped) return;
    set({ settings, selected, sandbox, accounts, links, places, hubdb });
    await loadProjects();
    await refreshSessions();
  })().catch((e) => showError(e, "Hubspot"));

  keep(
    onTermEvent((e) => {
      const session = get().sessions.find((s) => s.id === e.id);
      if (e.kind === "output") {
        const bytes = decodeBase64(e.data);
        sinks.get(e.id)?.(bytes);
        const tail = ((tails.get(e.id) ?? "") + new TextDecoder().decode(bytes)).slice(-4000);
        tails.set(e.id, tail);
        if (session && !get().devReady[session.path] && devServerReady(tail)) set({ devReady: { ...get().devReady, [session.path]: true } });
        return;
      }
      set({ sessions: get().sessions.map((s) => (s.id === e.id ? { ...s, running: false, code: e.code } : s)) });
      if (session && get().devReady[session.path] && devServerReady(tails.get(e.id) ?? "")) {
        const devReady = { ...get().devReady };
        delete devReady[session.path];
        set({ devReady });
      }
    }),
  );
  keep(
    onHubspotViewEvent((e) => {
      if (e.kind === "find") return e.to === "open" ? openFind() : findAgain(e.to === "previous");
      if (e.kind === "found") return set({ find: { ...get().find, count: e.count, index: e.index } });
      // The address bar shows the address that failed (the webview still has the page before it).
      if (e.kind === "error") return set({ error: e.error, url: e.error.url, loading: false });
      if (e.kind === "page") {
        set({ url: e.url, loading: e.loading, error: null });
        if (!e.loading) void watchPage(e.url);
      }
    }),
  );
  const stopLogging = logScriptRuns();
  return () => {
    stopped = true;
    unlisten.forEach((un) => un());
    stopLogging();
  };
}

/** The Forgor folder a project is linked to (the first, if several). */
export const folderOfProject = (path: string, links = get().links) => Object.entries(links).find(([, paths]) => paths.includes(path))?.[0] ?? null;

/** For the work log: the project picked on the page and its folder. */
export function useHubspotWorkSubject() {
  const project = useSelectedProject();
  const links = useHubspot((s) => s.links);
  const settings = useHubspot((s) => s.settings);
  if (!project) return null;
  return { kind: "hubspot", ref: `hubspot:${project.path}`, title: `Hubspot · ${projectName(project, settings)}`, folderId: folderOfProject(project.path, links) };
}

/** Every running script is a work log entry that ran by itself (a watch, an upload, a deploy). */
function logScriptRuns(): () => void {
  const runs = new Map<number, WorkHandle>();
  const sync = (sessions: TermSession[]) => {
    for (const s of sessions) {
      if (!s.running || runs.has(s.id)) continue;
      const project = get().projects.find((p) => p.path === s.path);
      const name = project ? projectName(project) : prettyName(s.path.split(/[\\/]/).pop() ?? s.path);
      try {
        runs.set(
          s.id,
          beginWork(PLUGIN, {
            kind: "script",
            title: `${name} · npm run ${s.script}`,
            ref: `hubspot:${s.path}`,
            folderId: folderOfProject(s.path),
            start: Date.now() - s.started < 86_400_000 ? Math.min(s.started, Date.now()) : Date.now(),
            attended: false,
            detail: { script: s.script, project: name },
          }),
        );
      } catch (e) {
        console.warn("Hubspot: couldn't log the script", e);
      }
    }
    for (const [id, run] of runs) {
      const s = sessions.find((x) => x.id === id);
      if (s?.running) continue;
      if (s && s.code !== null) run.update({ detail: { script: s.script, exit: s.code } });
      run.end();
      runs.delete(id);
    }
  };
  const unsubscribe = useHubspot.subscribe((state, prev) => state.sessions !== prev.sessions && sync(state.sessions));
  return () => {
    unsubscribe();
    for (const run of runs.values()) run.end();
    runs.clear();
  };
}

/** HubSpot's app moves without loading pages: the address bar asks now and then. */
export function followAddress(): () => void {
  const tick = () =>
    void hubspotViewUrl()
      .then((url) => {
        // After an error the webview still reports the page before it: the bar keeps the failed address.
        if (get().error) return;
        if (url && url !== get().url) set({ url });
        if (url && !get().loading) void watchPage(url);
      })
      .catch(() => {});
  tick();
  const timer = window.setInterval(tick, 1500);
  return () => window.clearInterval(timer);
}
