/** What the address bar's text means, and the pure parts of the browser's zoom and device widths. */

export type EngineId = "google" | "duckduckgo" | "bing" | "ecosia" | "startpage" | "brave";

export const ENGINES: { id: EngineId; name: string; url: string }[] = [
  { id: "google", name: "Google", url: "https://www.google.com/search?q=" },
  { id: "duckduckgo", name: "DuckDuckGo", url: "https://duckduckgo.com/?q=" },
  { id: "bing", name: "Bing", url: "https://www.bing.com/search?q=" },
  { id: "ecosia", name: "Ecosia", url: "https://www.ecosia.org/search?q=" },
  { id: "startpage", name: "Startpage", url: "https://www.startpage.com/do/search?q=" },
  { id: "brave", name: "Brave Search", url: "https://search.brave.com/search?q=" },
];

export const isEngine = (id: unknown): id is EngineId => ENGINES.some((e) => e.id === id);

export const searchUrl = (text: string, engine: EngineId): string => (ENGINES.find((e) => e.id === engine) ?? ENGINES[0]).url + encodeURIComponent(text.trim());

const LOCAL_HOST = /^(localhost|\[[0-9a-f:]+\]|\d{1,3}(\.\d{1,3}){3})$/i;

/**
 * The address typed text stands for: a web address as it is ("https://…"),
 * something that looks like one with https in front ("forgor.app/docs";
 * localhost and IP addresses with http), anything else as a search. Null: nothing typed.
 */
export function toAddress(text: string, engine: EngineId): string | null {
  const t = text.trim();
  if (!t) return null;
  if (/^https?:\/\//i.test(t)) {
    try {
      return new URL(t).toString();
    } catch {
      return searchUrl(t, engine);
    }
  }
  // Words with spaces, or another scheme ("javascript:…", "file:…"): a search.
  if (/\s/.test(t) || /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t)) return searchUrl(t, engine);
  const host = t.split(/[/?#]/)[0].replace(/:\d+$/, "");
  const local = LOCAL_HOST.test(host);
  // A host has a dot and a top-level domain of letters ("forgor.app"), or is local.
  if (!local && !/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(host)) return searchUrl(t, engine);
  try {
    return new URL(`${local ? "http" : "https"}://${t}`).toString();
  } catch {
    return searchUrl(t, engine);
  }
}

/** The site an address belongs to, for the zoom and icon kept per site ("" for none). */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

/**
 * A web page's site as the work log names it ("github.com", "localhost:3000";
 * no "www."), "" for anything that isn't a web page (the new tab page).
 */
export function siteName(url: string): string {
  if (!/^https?:\/\//i.test(url)) return "";
  return hostOf(url).replace(/^www\./i, "");
}

/** Second-level names under a country's code ("co.uk", "com.au"): the domain is one part longer there. */
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov", "edu", "or", "ne", "go"]);

/**
 * A page's main domain ("start.exactonline.nl" → "exactonline.nl", "www.bbc.co.uk" →
 * "bbc.co.uk"; localhost and IP addresses as they are), what a password manager's
 * logins are named after. "" for anything that isn't a web page.
 */
export function mainDomain(url: string): string {
  if (!/^https?:\/\//i.test(url)) return "";
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
  if (host.startsWith("[") || /^\d+(\.\d+){3}$/.test(host) || !host.includes(".")) return host;
  const parts = host.split(".");
  const keep = parts.length >= 3 && parts[parts.length - 1].length === 2 && SECOND_LEVEL.has(parts[parts.length - 2]) ? 3 : 2;
  return parts.slice(-keep).join(".");
}

/** What the address bar shows: the address without "https://" and a lone "/" at the end. */
export function shownAddress(url: string): string {
  return url.replace(/^https:\/\//i, "").replace(/^([^/?#]+)\/$/, "$1");
}

/** A tab's name before its page has a title. */
export function fallbackTitle(url: string): string {
  // A downloaded file shown in the tab: its name.
  if (/^file:/i.test(url)) {
    try {
      return decodeURIComponent(new URL(url).pathname.split("/").pop() || "") || url;
    } catch {
      return url;
    }
  }
  return url ? hostOf(url).replace(/^www\./, "") || url : "New tab";
}

export const ZOOM_LEVELS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

/** The next zoom level up or down from `zoom` (it stays at the ends). */
export function stepZoom(zoom: number, dir: 1 | -1): number {
  const at = ZOOM_LEVELS.reduce((best, z, i) => (Math.abs(z - zoom) < Math.abs(ZOOM_LEVELS[best] - zoom) ? i : best), 0);
  return ZOOM_LEVELS[Math.max(0, Math.min(ZOOM_LEVELS.length - 1, at + dir))];
}

export type Device = "desktop" | "tablet" | "phone" | "responsive";
/** The page's width in its own px (like the Hubspot tab's: tablet from 776, phone 375); Responsive is any size, dragged. */
export const DEVICE_WIDTH: Record<Device, number | null> = { desktop: null, tablet: 776, phone: 375, responsive: null };
