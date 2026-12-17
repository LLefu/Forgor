import { onTauriEvent } from "./events";
import { isTauri } from "./env";

/**
 * Links a page in a child webview hands to another app (Zoom's "Launch meeting",
 * Teams, Spotify, an editor's `vscode:`…): src-tauri/src/app_links.rs keeps each
 * one under an id and asks Forgor's page first. The page never sees the address,
 * only the site that asked, the scheme and the app's name, and answers with the id.
 */
export interface AppLinkAsk {
  id: number;
  /** The webview that asked (`slack`, `gmail`, `browser-<tab>`, a pop-up's label…). */
  from: string;
  /** A browser tab's id: the Browser plugin asks in that tab's bar; else Forgor's page asks. */
  tab: string | null;
  /** The page's site (host, with the port when it has one; "" for a page without one). */
  site: string;
  scheme: string;
  /** The app's name (the scheme when it isn't known). */
  app: string;
}

export type AppLinkEvent =
  | { kind: "ask"; ask: AppLinkAsk }
  /** No app on this computer opens `scheme` links. */
  | { kind: "missing"; from: string; tab: string | null; site: string; scheme: string };

/** How long Rust keeps a request (app_links.rs `EXPIRE`). */
export const APP_LINK_EXPIRE_MS = 120_000;

async function call<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

// ------------------------------------------------------------------ browser build

const NEVER = new Set(["file", "javascript", "data", "about", "blob", "vbscript", "filesystem", "view-source", "tauri", "asset", "ipc", "http", "https", "mailto"]);
const listeners = new Set<(e: AppLinkEvent) => void>();

/**
 * Browser build/e2e: pretend pages asking to open apps. `ask(from, url, …)` is a
 * page's link (Rust's checks, simplified: one request per webview, the app must be
 * in `apps`); `opened` = the addresses "opened" after Open, `cancelled` = ids answered Cancel.
 */
export const fakeAppLinks = {
  /** Scheme → the app that opens it "on this computer". */
  apps: { zoommtg: "zoom.us", msteams: "Microsoft Teams", spotify: "Spotify", figma: "Figma", vscode: "Visual Studio Code" } as Record<string, string>,
  pending: new Map<number, { ask: AppLinkAsk; url: string }>(),
  opened: [] as string[],
  cancelled: [] as number[],
  next: 1,
  /** As if the page in webview `from` (`tab`: a browser tab's id) at `site` asked to open `url`; the request's id, or null. */
  ask(from: string, url: string, opts: { tab?: string | null; site?: string } = {}): number | null {
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase();
    if (!scheme || NEVER.has(scheme) || scheme.startsWith("forgor")) return null;
    const tab = opts.tab ?? null;
    const site = opts.site ?? "";
    const app = fakeAppLinks.apps[scheme];
    if (!app) {
      emitFake({ kind: "missing", from, tab, site, scheme });
      return null;
    }
    for (const [id, p] of fakeAppLinks.pending) if (p.ask.from === from && p.ask.tab === tab) fakeAppLinks.pending.delete(id);
    const ask: AppLinkAsk = { id: fakeAppLinks.next++, from, tab, site, scheme, app };
    fakeAppLinks.pending.set(ask.id, { ask, url });
    emitFake({ kind: "ask", ask });
    return ask.id;
  },
};

function emitFake(e: AppLinkEvent) {
  for (const fn of listeners) fn(e);
}

// ------------------------------------------------------------------ calls

export function onAppLinkEvent(fn: (e: AppLinkEvent) => void): () => void {
  if (isTauri()) return onTauriEvent<AppLinkEvent>("app-link://event", fn);
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The person's answer to request `id`: Open (the app opens) or Cancel. */
export async function answerAppLink(id: number, open: boolean): Promise<void> {
  if (isTauri()) return call("app_link_answer", { id, open });
  const p = fakeAppLinks.pending.get(id);
  if (!p) throw new Error("That request is no longer waiting.");
  fakeAppLinks.pending.delete(id);
  if (open) fakeAppLinks.opened.push(p.url);
  else fakeAppLinks.cancelled.push(id);
}

/** Requests still waiting (Forgor's page loaded again meanwhile). */
export async function pendingAppLinks(): Promise<AppLinkAsk[]> {
  if (isTauri()) return call<AppLinkAsk[]>("app_link_pending");
  return [...fakeAppLinks.pending.values()].map((p) => p.ask);
}
