import type { PageInfo } from "@/platform/hubspot";

/**
 * Addresses for HubSpot work. HubSpot's app is opened on the account's own
 * app domain (`uiDomain`: app-eu1.hubspot.com for EU accounts) when known.
 * Local dev: the CMS React dev server's start page, https://hslocal.net:3000/
 * (hslocal.net points at this computer).
 */

export const APP = "https://app.hubspot.com";
export const LOCAL = "https://hslocal.net:3000/";

/** "app-eu1.hubspot.com" → its address; anything else → app.hubspot.com. */
export const appBase = (uiDomain: string | null | undefined) => (uiDomain && /^app(-[a-z0-9]+)?\.hubspot\.com$/.test(uiDomain) ? `https://${uiDomain}` : APP);

/** Places in HubSpot's app, per account. */
export const APP_PLACES = [
  { id: "pages", label: "Website Pages", path: (p: number) => `/page-ui/${p}/management/pages/site/all` },
  { id: "design-manager", label: "Design Manager", path: (p: number) => `/design-manager/${p}` },
  { id: "blog", label: "Blog", path: (p: number) => `/website/${p}/blog/listing` },
  { id: "blog-listings", label: "Blog listings", path: (p: number) => `/blog/${p}/manage/listing-pages` },
  { id: "files", label: "Files", path: (p: number) => `/files/${p}` },
  { id: "hubdb", label: "HubDB", path: (p: number) => `/hubdb/${p}` },
  { id: "development", label: "Development", path: (p: number) => `/developer-overview/${p}` },
  { id: "landing-pages", label: "Landing Pages", path: (p: number) => `/page-ui/${p}/management/pages/landing/all` },
  { id: "projects", label: "Projects", path: (p: number) => `/developer-projects/${p}` },
  { id: "staging", label: "Content Staging", path: (p: number) => `/content/${p}/staging` },
  { id: "redirects", label: "URL Redirects", path: (p: number) => `/domains/${p}/url-redirects` },
  { id: "contacts", label: "Contacts", path: (p: number) => `/contacts/${p}/objects/0-1/views/all/list` },
  { id: "settings", label: "Settings", path: (p: number) => `/settings/${p}` },
] as const;

export type PlaceId = (typeof APP_PLACES)[number]["id"];

/** The bar's places until you change them (Design Manager is under +). A list you changed is kept as it is. */
export const DEFAULT_PLACES: string[] = ["pages", "blog", "blog-listings", "files", "hubdb", "development"];

export const appUrl = (portal: number, place: PlaceId, base = APP) => base + APP_PLACES.find((x) => x.id === place)!.path(portal);

/** One HubDB table in HubSpot's editor. */
export const hubdbTableUrl = (portal: number, table: string, base = APP) => `${base}/hubdb/${portal}/table/${encodeURIComponent(table)}`;

/**
 * The account a HubSpot app page is about, and its app domain: HubSpot's
 * addresses carry the account id right after the first part
 * (`app-eu1.hubspot.com/global-home/145818607`).
 */
export function appPortal(url: string | null): { base: string; portal: number } | null {
  const u = url ? parse(url) : null;
  if (!u || !isHubspotApp(url!)) return null;
  const m = /^\/[^/]+\/(\d{3,})(?:[/?#]|$)/.exec(u.pathname);
  return m ? { base: u.origin, portal: Number(m[1]) } : null;
}

/** A React project's page in HubSpot (its builds and deploys). */
export const projectUrl = (portal: number, name: string, base = APP) => `${base}/developer-projects/${portal}/project/${encodeURIComponent(name)}`;

const parse = (url: string): URL | null => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

export const isHubspotApp = (url: string) => {
  const host = parse(url)?.hostname ?? "";
  return host === "app.hubspot.com" || /^app-[a-z0-9]+\.hubspot\.com$/.test(host);
};

export const isLocal = (url: string) => {
  const host = parse(url)?.hostname ?? "";
  return host === "hslocal.net" || host.endsWith(".hslocal.net");
};

/**
 * A page, blog post or blog listing page in HubSpot's editor: its account and id. `listing`: the
 * address says it's a blog's listing page ("listing" in it after the editor's id, or a
 * `blog-listing…` editor). The blog editor's plain `/blog/<portal>/editor/<id>` can be one too;
 * Rust then finds out (`hubspot_page_details`: a blog post, else a blog).
 */
export function parseEditorUrl(url: string): { portal: number; id: number; blog: boolean; listing: boolean } | null {
  const u = parse(url);
  if (!u || !isHubspotApp(url)) return null;
  const m = /^\/(pages|blog|blog-listings?(?:-pages?)?)\/(\d+)\/editor\/(\d+)(.*)$/.exec(u.pathname);
  if (!m) return null;
  const listing = m[1].startsWith("blog-listing") || /listing/i.test(m[4] + u.search + u.hash);
  return { portal: Number(m[2]), id: Number(m[3]), blog: m[1] !== "pages", listing };
}

/** The editor of the page `info` describes (null: not a HubSpot page, or HubSpot didn't say which). */
export function editorUrl(info: PageInfo, base = APP): string | null {
  if (!info.portalId || !info.contentId) return null;
  const blog = info.contentType === "BLOG_POST" || info.contentType === "BLOG_LISTING";
  return `${base}/${blog ? "blog" : "pages"}/${info.portalId}/editor/${info.contentId}/content`;
}

/** The address of a page in HubSpot's editor. */
export const editorAddress = (ref: { portal: number; id: number; blog: boolean }, base = APP) => `${base}/${ref.blog ? "blog" : "pages"}/${ref.portal}/editor/${ref.id}/content`;

/** A draft's preview (`?hs_preview=<key>-<id>`): the page id it's of. */
export function previewOf(url: string | null): number | null {
  const v = url ? parse(url)?.searchParams.get("hs_preview") : null;
  const m = v ? /-(\d+)$/.exec(v) : null;
  return m ? Number(m[1]) : null;
}

/** The address with `key=value` on or off (hsDebug, developerMode). */
export function withParam(url: string, key: string, on: boolean, value = "true"): string {
  const u = parse(url);
  if (!u) return url;
  if (on) u.searchParams.set(key, value);
  else u.searchParams.delete(key);
  return u.toString();
}

export const hasParam = (url: string, key: string) => parse(url)?.searchParams.has(key) ?? false;

/** The address again, past HubSpot's cache (a new `hsCacheBuster`). */
export const bustCache = (url: string, now = Date.now()) => withParam(url, "hsCacheBuster", true, String(now));

export type Mode = "live" | "local" | "editor" | "app" | "other";

export function modeOf(url: string | null): Mode {
  if (!url) return "other";
  if (parseEditorUrl(url)) return "editor";
  if (isHubspotApp(url)) return "app";
  if (isLocal(url)) return "local";
  return /^https?:/.test(url) ? "live" : "other";
}

/** Anything typed in the address bar → an address to open. */
export function normalizeAddress(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
  const u = parse(withScheme);
  return u && /^https?:$/.test(u.protocol) && u.hostname.includes(".") ? u.toString() : null;
}

/** Whether the CMS dev server's output says it's up ("…running at https://hslocal.net:3000"). */
export function devServerReady(output: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /https?:\/\/hslocal\.net:\d{2,5}/.test(output.replace(/\x1b\[[0-9;]*m/g, ""));
}
