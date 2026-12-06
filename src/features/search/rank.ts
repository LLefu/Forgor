/**
 * The search popup's ranking helpers, kept pure: sidebar pages as results, the
 * best match (what Enter opens, highlighted, macOS Spotlight style) and the
 * grey completion shown behind what was typed.
 */

export interface PageEntry {
  id: string;
  label: string;
  /** Other words it's found by (a plugin page's plugin name). */
  keywords: string[];
}

/** Pages whose label or keywords hold every typed word; label starts best. */
export function matchPages<P extends PageEntry>(pages: P[], text: string): P[] {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/);
  const starts = (p: P) => [p.label, ...p.keywords].some((w) => w.toLowerCase().startsWith(q));
  return pages
    .filter((p) => {
      const hay = [p.label, ...p.keywords].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => Number(starts(b)) - Number(starts(a)) || a.label.localeCompare(b.label));
}

/** The best match among the results (in display order): the first whose title starts with the text, else the first. */
export function topHit(titles: string[], text: string): number {
  if (!titles.length) return -1;
  const q = text.trim().toLowerCase();
  const i = q ? titles.findIndex((t) => t.toLowerCase().startsWith(q)) : -1;
  return i < 0 ? 0 : i;
}

/**
 * What to show after the typed text for the picked result: the rest of its
 * title when the title starts with what was typed ("chro" → "me"), else
 * " — Title". Only for show: the input keeps what was typed.
 */
export function completion(typed: string, title: string): { rest: string; whole: boolean } | null {
  if (!typed.trim() || !title) return null;
  if (title.toLowerCase().startsWith(typed.toLowerCase())) return title.length > typed.length ? { rest: title.slice(typed.length), whole: false } : null;
  return { rest: ` — ${title}`, whole: true };
}
