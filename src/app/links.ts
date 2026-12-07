import { openExternal, openLinksWindow } from "@/platform/os";
import { confirmDialog } from "@/components/ConfirmDialog";
import { linkify } from "@/components/LinkText";
import type { Todo } from "@/data/types";
import { useUI } from "./store";

/**
 * Opening a web link. Built-in plugins with a tab for a site (Slack Forgor,
 * Gmail Forgor) register an opener in their `start` (so only while on): its
 * links open in that tab instead of the browser, unless
 * `settings.linksInForgor` is off. Everything else goes to the browser.
 */
export interface LinkOpener {
  matches(url: URL): boolean;
  open(url: string): Promise<void>;
}

const openers = new Map<string, LinkOpener>();

export function registerLinkOpener(id: string, opener: LinkOpener): () => void {
  openers.set(id, opener);
  return () => {
    if (openers.get(id) === opener) openers.delete(id);
  };
}

/** The opener that would take `url` (null: the browser). */
export function linkOpenerFor(href: string): LinkOpener | null {
  if (!useUI.getState().settings.linksInForgor) return null;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  for (const o of openers.values()) if (o.matches(url)) return o;
  return null;
}

export async function openLink(href: string): Promise<void> {
  const opener = linkOpenerFor(href);
  if (opener) return opener.open(href);
  return openExternal(href);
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
