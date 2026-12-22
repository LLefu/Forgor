import { openExternal, openLinksWindow } from "@/platform/os";
import { defaultBrowserStatus, openLinkElsewhere } from "@/platform/defaultBrowser";
import { confirmDialog } from "@/components/ConfirmDialog";
import { linkify } from "@/components/LinkText";
import type { Todo } from "@/data/types";
import { useUI } from "./store";
import { placeTabAfter, tabOpenedBy } from "./tabPlace";

/**
 * Opening a web link. Built-in plugins with a tab for a site (Slack Forgor,
 * Gmail Forgor) register an opener in their `start` (so only while on): its
 * links open in that tab instead of the browser, unless
 * `settings.linksInForgor` is off. The Browser plugin takes every other web
 * link when its own setting is on. Everything else goes to the default browser.
 */
export interface LinkOpener {
  matches(url: URL, how?: LinkHow): boolean;
  open(url: string, how?: LinkHow): Promise<void>;
}

export interface LinkHow {
  /** Asked for a new tab (a middle click): the Browser plugin takes it even with its own setting off. */
  newTab?: boolean;
}

const openers = new Map<string, LinkOpener>();
/** Openers asked after all others (the Browser plugin takes any web link, so Slack's and Gmail's tabs go first). */
const lastOpeners = new Set<string>();

export function registerLinkOpener(id: string, opener: LinkOpener, opts?: { last?: boolean }): () => void {
  openers.set(id, opener);
  if (opts?.last) lastOpeners.add(id);
  else lastOpeners.delete(id);
  return () => {
    if (openers.get(id) !== opener) return;
    openers.delete(id);
    lastOpeners.delete(id);
  };
}

/** The opener that would take `url` (null: the browser). */
export function linkOpenerFor(href: string, how?: LinkHow): LinkOpener | null {
  if (!useUI.getState().settings.linksInForgor) return null;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol === "https:") for (const [id, o] of openers) if (!lastOpeners.has(id) && o.matches(url, how)) return o;
  // A browser tab also takes plain http (a local dev server).
  if (url.protocol === "https:" || url.protocol === "http:") for (const [id, o] of openers) if (lastOpeners.has(id) && o.matches(url, how)) return o;
  return null;
}

export async function openLink(href: string): Promise<void> {
  const opener = linkOpenerFor(href);
  if (opener) return opener.open(href);
  return openExternal(href);
}

/**
 * "Open in Jira": the web page itself, never a plugin's own page for it. With
 * Forgor as the default browser `openExternal` comes back as a link from
 * another app, which the Jira plugin then opened as the ticket already on
 * screen. So then: a browser tab (the Browser plugin), else the browser that
 * was the default before Forgor.
 */
export async function openWebPage(href: string): Promise<void> {
  const isDefault = await defaultBrowserStatus().then((s) => s.isDefault, () => false);
  if (!isDefault) return openExternal(href);
  const how = { newTab: true };
  const url = new URL(href);
  const browser = useUI.getState().settings.linksInForgor ? [...lastOpeners].map((id) => openers.get(id)).find((o) => o?.matches(url, how)) : undefined;
  return browser ? browser.open(href, how) : openLinkElsewhere(href);
}

/**
 * A link middle-clicked in a page (Forgor's own or a site in a tab): Slack's
 * and Gmail's links in their tabs, anything else in a new browser tab when the
 * Browser plugin is on (else the default browser), right after the tab it was
 * clicked in (`near`, default the tab in front), in its group, opened behind it
 * unless `background` is false (a page's own new window: shown, like a browser).
 */
export async function openLinkInNewTab(href: string, opts?: { near?: string | null; background?: boolean }): Promise<void> {
  const how = { newTab: true };
  const opener = linkOpenerFor(href, how);
  if (!opener) return openExternal(href);
  const anchor = opts?.near ?? useUI.getState().activeTab;
  let opening: Promise<void> = Promise.resolve();
  const made = tabOpenedBy(() => {
    opening = opener.open(href, how);
  });
  if (made && anchor) placeTabAfter(made, anchor, { background: opts?.background ?? true });
  await opening;
}

/** Every web link in a todo (title, description, where it came from), each once. */
export function todoLinks(todo: Pick<Todo, "title" | "description" | "source">): string[] {
  const hrefs = [todo.source?.url ?? null, ...[todo.title, todo.description ?? ""].flatMap((t) => linkify(t).map((p) => p.href ?? null))];
  return [...new Set(hrefs.filter((h): h is string => !!h && /^https?:\/\//i.test(h)))];
}

/** Over this many, "Open N links" asks first. */
const ASK_ABOVE = 10;

/**
 * "Open N links": Slack and Gmail links in Forgor's tabs (when they'd go
 * there one by one too), the rest together in one new browser window.
 */
export async function openLinks(hrefs: string[]): Promise<void> {
  const links = [...new Set(hrefs)];
  if (!links.length) return;
  if (links.length > ASK_ABOVE && !(await confirmDialog({ title: `Open ${links.length} links?`, message: "They open together in a new browser window (Slack and Gmail links in Forgor).", confirmLabel: "Open all" })))
    return;
  const outside: string[] = [];
  for (const href of links) {
    const opener = linkOpenerFor(href);
    if (opener) await opener.open(href);
    else outside.push(href);
  }
  if (outside.length === 1) await openExternal(outside[0]);
  else if (outside.length) await openLinksWindow(outside);
}
