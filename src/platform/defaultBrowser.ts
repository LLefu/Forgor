import { isTauri } from "./env";
import { onTauriEvent } from "./events";

/** Forgor as the system's default web browser (Rust `default_browser.rs`). */
export interface DefaultBrowserStatus {
  /** This system can make Forgor the default (an installed app on macOS 12+). */
  supported: boolean;
  isDefault: boolean;
  /** Where links Forgor has no tab for go while it's the default (the browser before it, else Safari). */
  previous: string | null;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** Browser build/e2e: a pretend system. */
export const fakeDefaultBrowser = {
  supported: true,
  isDefault: false,
  previous: "Safari" as string | null,
  waiting: [] as string[],
  /** Links opened in the "other browser". */
  elsewhere: [] as string[],
  listeners: new Set<() => void>(),
  /** As if another app opened these links with Forgor (only web addresses get through, like Rust's `web_address`). */
  receive(urls: string[]) {
    this.waiting.push(...urls.filter((u) => /^https?:\/\/[^/@]+/i.test(u)));
    this.listeners.forEach((cb) => cb());
  },
};

export const defaultBrowserStatus = (): Promise<DefaultBrowserStatus> =>
  isTauri() ? call("default_browser_status") : Promise.resolve({ supported: fakeDefaultBrowser.supported, isDefault: fakeDefaultBrowser.isDefault, previous: fakeDefaultBrowser.previous });

/** Asks the system to make Forgor the default browser (it asks the user to confirm); whether it is now. */
export async function makeDefaultBrowser(): Promise<boolean> {
  if (isTauri()) return call("default_browser_set");
  fakeDefaultBrowser.isDefault = true;
  return true;
}

/** The links other apps opened with Forgor that are still waiting. */
export async function takeIncomingLinks(): Promise<string[]> {
  if (isTauri()) return call("default_browser_take");
  return fakeDefaultBrowser.waiting.splice(0);
}

/** Tells when links from other apps arrive (take them with `takeIncomingLinks`). */
export function onIncomingLinks(cb: () => void): () => void {
  if (isTauri()) return onTauriEvent<null>("default-browser://incoming", () => cb());
  fakeDefaultBrowser.listeners.add(cb);
  return () => fakeDefaultBrowser.listeners.delete(cb);
}

/** Opens a web link in the other browser: never "the default", which may be Forgor itself. */
export async function openLinkElsewhere(url: string): Promise<void> {
  if (isTauri()) return call("default_browser_open_elsewhere", { url });
  fakeDefaultBrowser.elsewhere.push(url);
}
