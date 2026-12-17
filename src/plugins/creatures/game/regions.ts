/**
 * The generation of the week (the user's design, Dec 2026): one of the API's generations at a time,
 * the same for every player, in a fixed order (by id, one a week, then from the first again; Monday
 * 21 December 2026 is the first's, and the week before it was the first's too). Weeks start on Monday 00:00 UTC, so everyone switches at the
 * same moment (before the first drop in Europe).
 *
 * Only the species the generation introduced (its `pokemon_species`) are met in the wild that week,
 * plus the regional forms of its regions. A generation's regions are its main region plus regions
 * without a main generation of their own whose games are in it (PokeAPI's region 9, a gen VIII
 * game, goes with generation 8). The regions decide which regional forms are met (a crinkle with a
 * variety whose form is named after a region: `puddlepup-highlands` in "highlands"), which
 * region-only evolutions happen (PokeAPI's `region` on an evolution) and the banner's scenery (the
 * main region's). Pure.
 */

export interface RegionInfo {
  id: number;
  /** The API's name, e.g. "harbor": regional forms are named after it. */
  name: string;
  /** What's shown: the English name, else the name in title case. */
  title: string;
}

export interface WeekInfo {
  /** The generation's id and name. */
  generation: { id: number; name: string; title: string };
  /** Its regions, the main one first (the banner shows its scenery). Empty = an API without regions. */
  regions: RegionInfo[];
}

const WEEK = 7 * 86_400_000;
/** Monday 5 January 1970, 00:00 UTC: weeks are counted from it. */
const FIRST_MONDAY = 4 * 86_400_000;

/** The week number of `at` (Monday-based, UTC). */
export const weekOf = (at: Date) => Math.floor((at.getTime() - FIRST_MONDAY) / WEEK);

/** When the current week ends (the next generation starts). */
export const weekEnds = (at: Date) => new Date(FIRST_MONDAY + (weekOf(at) + 1) * WEEK);

/**
 * The week the order starts: Monday 21 December 2026 (the user's choice, 17 Dec 2026: the first
 * generation that week, then the next one each week). Weeks before it stay on the first: the game
 * started on 14 December with it, and counting back would have shown the last generation.
 */
const FIRST_WEEK = weekOf(new Date(Date.UTC(2026, 11, 21)));

/**
 * The generation of the week among `generations` (sorted by id first, so every player's list is the
 * same): null when there are none.
 */
export function generationOfWeek<G extends { generation: { id: number } }>(generations: readonly G[], at: Date = new Date()): G | null {
  if (!generations.length) return null;
  const sorted = [...generations].sort((a, b) => a.generation.id - b.generation.id);
  const n = sorted.length;
  // TODO(after 27 Dec 2026): the `Math.max` only keeps the week before the start on the first region; it can go
  // then (the user's ask). FIRST_WEEK stays.
  return sorted[Math.max(0, weekOf(at) - FIRST_WEEK) % n];
}

/**
 * The weeks of an API: each generation with its regions (a region's generation is its main
 * generation, else the generation of its games: `games`, null = none, then it's left out). The
 * generation's main region goes first, the others by id.
 */
export function weekPlan(
  generations: readonly { id: number; name: string; title: string; mainRegion: number | null }[],
  regions: readonly (RegionInfo & { generation: number | null })[],
): WeekInfo[] {
  return [...generations]
    .sort((a, b) => a.id - b.id)
    .map((g) => ({
      generation: { id: g.id, name: g.name, title: g.title },
      regions: regions
        .filter((r) => r.generation === g.id)
        .sort((a, b) => Number(b.id === g.mainRegion) - Number(a.id === g.mainRegion) || a.id - b.id)
        .map(({ id, name, title }) => ({ id, name, title })),
    }));
}

/** Whether a form's name (a pokemon-form's `form_name`) is that region's: "highlands", "highlands-river-breed". */
export const isRegionalFormName = (formName: string, region: string) => !!region && !isCostume(formName) && (formName === region || formName.startsWith(`${region}-`));

/** A costume named after a region (PokeAPI's `<region>-cap` forms): not a regional form. */
export const isCostume = (name: string) => name.endsWith("-cap");

/**
 * The region a pokemon or form name belongs to ("puddlepup-highlands" → "highlands",
 * "bullox-highlands-river-breed" → "highlands"), among these region names; null = none.
 */
export function regionOfName(name: string, regions: readonly string[]): string | null {
  return regions.find((r) => !!r && `${name}-`.indexOf(`-${r}-`) > 0) ?? null;
}
