import { ctx } from "./context";
import type { SqlValue } from "@/platform/types";

/**
 * The Browser plugin's history (`browser_visits`, schema v14): one row per
 * visit. Writes don't call emitChange (every page load would refresh every
 * query in the app); the browser plugin refreshes its ["browser-history"]
 * queries itself.
 */

export interface Visit {
  id: number;
  url: string;
  title: string;
  /** ms since 1970. */
  at: number;
  /** null: visited in Forgor; else the browser it was imported from. */
  source: string | null;
}

/** One address with how often and when it was visited last (address suggestions, the search popup). */
export interface VisitedPage {
  url: string;
  title: string;
  visits: number;
  last: number;
}

/** What an import brings: visits from another browser. */
export interface ImportedVisit {
  url: string;
  title: string;
  at: number;
}

const like = (word: string) => `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Every word in the address or the title (case-insensitive: SQLite's LIKE is, for ASCII). */
function wordsWhere(text: string, urlCol = "url", titleCol = "title"): { where: string; args: SqlValue[] } {
  const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return { where: "1", args: [] };
  return {
    where: words.map(() => `(${urlCol} LIKE ? ESCAPE '\\' OR ${titleCol} LIKE ? ESCAPE '\\')`).join(" AND "),
    args: words.flatMap((w) => [like(w), like(w)]),
  };
}

export async function addVisit(url: string, title: string, at = Date.now()): Promise<void> {
  await ctx().sql.execute(`INSERT OR IGNORE INTO browser_visits (url, title, at, source) VALUES (?, ?, ?, NULL)`, [url, title, at]);
}

/** A page's title arrived after its visit was recorded: give it to that address's latest visit. */
export async function setVisitTitle(url: string, title: string): Promise<void> {
  await ctx().sql.execute(`UPDATE browser_visits SET title = ? WHERE id = (SELECT id FROM browser_visits WHERE url = ? ORDER BY at DESC LIMIT 1)`, [title, url]);
}

/** Visits, newest first, matching `text` (every word in the address or title), older than `before`. */
export async function listVisits(opts: { text?: string; before?: number; limit?: number } = {}): Promise<Visit[]> {
  const { where, args } = wordsWhere(opts.text ?? "");
  return ctx().sql.select<Visit>(`SELECT id, url, title, at, source FROM browser_visits WHERE ${where} AND at < ? ORDER BY at DESC, id DESC LIMIT ?`, [
    ...args,
    opts.before ?? Number.MAX_SAFE_INTEGER,
    opts.limit ?? 200,
  ]);
}

/** Addresses matching `text`, with their visit count and last visit (the most recently visited first). */
export async function visitedPages(text: string, limit = 300): Promise<VisitedPage[]> {
  const { where, args } = wordsWhere(text, "b.url", "b.title");
  const rows = await ctx().sql.select<{ url: string; title: string | null; visits: number; last: number }>(
    `SELECT b.url AS url, COUNT(*) AS visits, MAX(b.at) AS last,
      (SELECT t.title FROM browser_visits t WHERE t.url = b.url AND t.title <> '' ORDER BY t.at DESC LIMIT 1) AS title
     FROM browser_visits b WHERE ${where} GROUP BY b.url ORDER BY last DESC LIMIT ?`,
    [...args, limit],
  );
  return rows.map((r) => ({ url: r.url, title: r.title ?? "", visits: Number(r.visits), last: Number(r.last) }));
}

/** Every address visited since `since` (ms) with its visit count, most visited first (the new tab page's tiles). */
export async function pagesSince(since: number, limit = 3000): Promise<VisitedPage[]> {
  const rows = await ctx().sql.select<{ url: string; title: string | null; visits: number; last: number }>(
    `SELECT b.url AS url, COUNT(*) AS visits, MAX(b.at) AS last,
      (SELECT t.title FROM browser_visits t WHERE t.url = b.url AND t.title <> '' ORDER BY t.at DESC LIMIT 1) AS title
     FROM browser_visits b WHERE b.at >= ? GROUP BY b.url ORDER BY visits DESC LIMIT ?`,
    [since, limit],
  );
  return rows.map((r) => ({ url: r.url, title: r.title ?? "", visits: Number(r.visits), last: Number(r.last) }));
}

export async function deleteVisit(id: number): Promise<void> {
  await ctx().sql.execute(`DELETE FROM browser_visits WHERE id = ?`, [id]);
}

/** Every visit to a site (`host` as in a URL: "github.com", "localhost:3000"), on http and https. */
export async function deleteSiteVisits(host: string): Promise<void> {
  const args: string[] = [];
  const conds: string[] = [];
  for (const scheme of ["https", "http"]) {
    conds.push(`url = ?`, `url LIKE ? ESCAPE '\\'`, `url LIKE ? ESCAPE '\\'`, `url LIKE ? ESCAPE '\\'`);
    const base = `${scheme}://${host}`;
    const esc = base.replace(/[\\%_]/g, (c) => `\\${c}`);
    args.push(base, `${esc}/%`, `${esc}?%`, `${esc}#%`);
  }
  await ctx().sql.execute(`DELETE FROM browser_visits WHERE ${conds.join(" OR ")}`, args);
}

/** The history since `since` (ms), or all of it. */
export async function clearVisits(since?: number): Promise<void> {
  if (since === undefined) await ctx().sql.execute(`DELETE FROM browser_visits`);
  else await ctx().sql.execute(`DELETE FROM browser_visits WHERE at >= ?`, [since]);
}

export async function countVisits(): Promise<number> {
  const rows = await ctx().sql.select<{ n: number }>(`SELECT COUNT(*) AS n FROM browser_visits`);
  return Number(rows[0]?.n ?? 0);
}

/** Another browser's visits; ones already there (same address and time) are skipped. How many were new. */
export async function importVisits(source: string, visits: ImportedVisit[]): Promise<number> {
  const before = await countVisits();
  const CHUNK = 400;
  for (let i = 0; i < visits.length; i += CHUNK) {
    const part = visits.slice(i, i + CHUNK);
    await ctx().sql.execute(
      `INSERT OR IGNORE INTO browser_visits (url, title, at, source) VALUES ${part.map(() => "(?, ?, ?, ?)").join(", ")}`,
      part.flatMap((v) => [v.url, v.title, Math.round(v.at), source]),
    );
  }
  return (await countVisits()) - before;
}

/** Forgets visits from before `before` (ms). */
export async function pruneVisits(before: number): Promise<void> {
  await ctx().sql.execute(`DELETE FROM browser_visits WHERE at < ?`, [before]);
}
