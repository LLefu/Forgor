/**
 * Address bar suggestions, kept pure: favourites, history and open tabs that
 * match what's typed, ranked by how well they match and how often and how
 * recently they were visited (frecency), plus the grey completion of the best
 * one behind the caret ("git" → "hub.com").
 */

export interface SuggestPage {
  url: string;
  title: string;
  visits?: number;
  /** Last visit, ms. */
  last?: number;
}

export type SuggestionKind = "tab" | "favourite" | "history";

export interface Suggestion {
  kind: SuggestionKind;
  url: string;
  title: string;
  /** For "tab": the browser tab to switch to. */
  tab?: string;
}

/** The address without "https://", "www." and a lone "/" at the end: what typing is compared with. */
export function bareAddress(url: string): string {
  return url
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/^([^/?#]+)\/$/, "$1");
}

const hostPart = (url: string) => bareAddress(url).split(/[/?#]/)[0].toLowerCase();

/** How well `page` matches the typed words (0 = not at all). */
function matchScore(page: SuggestPage, q: string): number {
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const bare = bareAddress(page.url).toLowerCase();
  const host = hostPart(page.url);
  const title = page.title.toLowerCase();
  if (!words.every((w) => bare.includes(w) || title.includes(w))) return 0;
  if (bare.startsWith(q)) return host.length >= q.length ? 100 : 90;
  if (host.split(".").some((label) => label.startsWith(words[0]))) return 60;
  if (title.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(words[0]))) return 40;
  return 10;
}

const DAY = 86_400_000;

/** How much a page's visits count: more visits, recently, count more (a week halves it). */
export function frecency(visits: number, last: number, now: number): number {
  if (!visits) return 0;
  const age = Math.max(0, now - last) / DAY;
  return (12 * Math.log2(1 + visits)) / (1 + age / 7);
}

/**
 * The suggestions for `text` (at most `limit`), best first. Open tabs, then
 * favourites, then history win ties; one row per address (an open tab's row
 * switches to it).
 */
export function suggest(
  text: string,
  sources: { tabs: (SuggestPage & { id: string })[]; favourites: SuggestPage[]; history: SuggestPage[] },
  now = Date.now(),
  limit = 7,
): Suggestion[] {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const best = new Map<string, { s: Suggestion; score: number }>();
  const visits = new Map<string, SuggestPage>();
  for (const h of sources.history) visits.set(h.url, h);
  const offer = (kind: SuggestionKind, page: SuggestPage, bonus: number, tab?: string) => {
    const m = matchScore(page, q);
    if (!m) return;
    const seen = visits.get(page.url);
    const score = m + bonus + frecency(seen?.visits ?? 0, seen?.last ?? 0, now);
    const key = bareAddress(page.url).toLowerCase();
    const had = best.get(key);
    const title = page.title || had?.s.title || seen?.title || "";
    // A tab row stays a tab row (switching beats opening a copy); otherwise the better score.
    if (had && (had.s.kind === "tab" || had.score >= score)) {
      if (!had.s.title && title) had.s.title = title;
      if (score > had.score) had.score = score;
      return;
    }
    best.set(key, { s: { kind, url: page.url, title, ...(tab ? { tab } : {}) }, score: Math.max(score, had?.score ?? 0) });
  };
  for (const t of sources.tabs) if (t.url) offer("tab", t, 15, t.id);
  for (const f of sources.favourites) offer("favourite", f, 25);
  for (const h of sources.history) offer("history", h, 0);
  return [...best.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.s);
}

/**
 * The grey rest behind what was typed, from the first suggestion that starts
 * with it: the site ("git" → "hub.com") while no "/" is typed, else the whole
 * address. `url` is what Enter then opens.
 */
export function inlineCompletion(typed: string, suggestions: Suggestion[]): { rest: string; url: string } | null {
  const t = typed.trimStart();
  if (!t || /\s/.test(t)) return null;
  const lower = t.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "");
  if (!lower) return null;
  for (const s of suggestions) {
    const bare = bareAddress(s.url);
    if (!bare.toLowerCase().startsWith(lower)) continue;
    const host = bare.split(/[/?#]/)[0];
    const whole = lower.includes("/") || host.length <= lower.length ? bare : host;
    if (whole.length <= lower.length) return null;
    const origin = (s.url.match(/^https?:\/\/(www\.)?/i)?.[0] ?? "https://") + host;
    return { rest: whole.slice(lower.length), url: whole === host ? `${origin}/` : s.url };
  }
  return null;
}
