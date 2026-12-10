import { hostOf } from "./address";
import { frecency } from "./suggest";

/**
 * The new tab page's most visited sites: one tile per site (host), ranked by
 * the frecency of all its visits. A tile opens the page of that site visited
 * most when it has most of the site's visits, else the site's start page.
 */

export interface VisitedSitePage {
  url: string;
  title: string;
  visits: number;
  last: number;
}

export interface Tile {
  host: string;
  url: string;
  title: string;
}

export const TILES = 8;

export function topSites(pages: VisitedSitePage[], opts: { now: number; hidden?: readonly string[]; limit?: number }): Tile[] {
  const hidden = new Set(opts.hidden ?? []);
  const sites = new Map<string, { visits: number; last: number; best: VisitedSitePage; origin: string; root?: VisitedSitePage }>();
  for (const p of pages) {
    if (!/^https?:\/\//i.test(p.url)) continue;
    const host = hostOf(p.url);
    if (!host || hidden.has(host)) continue;
    const origin = new URL(p.url).origin;
    const s = sites.get(host);
    const isRoot = p.url === origin || p.url === `${origin}/`;
    if (!s) {
      sites.set(host, { visits: p.visits, last: p.last, best: p, origin, ...(isRoot ? { root: p } : {}) });
      continue;
    }
    s.visits += p.visits;
    s.last = Math.max(s.last, p.last);
    if (p.visits > s.best.visits) s.best = p;
    if (isRoot) s.root = p;
  }
  return [...sites.entries()]
    .map(([host, s]) => ({ host, s, score: frecency(s.visits, s.last, opts.now) }))
    .sort((a, b) => b.score - a.score || a.host.localeCompare(b.host))
    .slice(0, opts.limit ?? TILES)
    .map(({ host, s }) => {
      const page = s.best.visits * 2 > s.visits ? s.best : null;
      const label = host.replace(/^www\./, "");
      return page ? { host, url: page.url, title: page.title || label } : { host, url: `${s.origin}/`, title: s.root?.title || label };
    });
}
