/**
 * The region of the week (the user's design, Dec 2026): one of the API's regions at a time, the
 * same for every player, in a semi-random order. Each cycle shows every region once (shuffled per
 * cycle), and a cycle never starts with the region the last one ended on. Weeks start on Monday
 * 00:00 UTC, so everyone switches at the same moment (before the first drop in Europe).
 *
 * The region decides which regional forms are met in the wild (a creature with a variety whose form
 * is named after the region: `puddlepup-highlands` in "highlands"), which region-only evolutions happen
 * (PokeAPI's `region` on an evolution) and the banner's scenery. Pure.
 */

export interface RegionInfo {
  id: number;
  /** The API's name, e.g. "harbor": regional forms are named after it. */
  name: string;
  /** What's shown: the English name, else the name in title case. */
  title: string;
}

const WEEK = 7 * 86_400_000;
/** Monday 5 January 1970, 00:00 UTC: weeks are counted from it. */
const FIRST_MONDAY = 4 * 86_400_000;

/** The week number of `at` (Monday-based, UTC). */
export const weekOf = (at: Date) => Math.floor((at.getTime() - FIRST_MONDAY) / WEEK);

/** When the current week ends (the next region starts). */
export const weekEnds = (at: Date) => new Date(FIRST_MONDAY + (weekOf(at) + 1) * WEEK);

/** A small seeded random number generator (mulberry32): the same seed gives everyone the same order. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The order of a cycle: the regions' indexes shuffled with the cycle's number as the seed. */
function cycleOrder(n: number, cycle: number): number[] {
  const rng = seeded(cycle * 2654435761 + 12345);
  const out = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A cycle's order with its first region never the one the cycle before ended on. */
function fixedOrder(n: number, cycle: number): number[] {
  const order = cycleOrder(n, cycle);
  if (n > 1 && cycle > 0) {
    const last = cycleOrder(n, cycle - 1).at(-1);
    if (order[0] === last) [order[0], order[1]] = [order[1], order[0]];
  }
  return order;
}

/**
 * The region of the week among `regions` (sorted by id first, so every player's list is the same):
 * null when there are none.
 */
export function regionOfWeek<R extends { id: number }>(regions: readonly R[], at: Date = new Date()): R | null {
  if (!regions.length) return null;
  const sorted = [...regions].sort((a, b) => a.id - b.id);
  const n = sorted.length;
  const week = weekOf(at);
  const cycle = Math.floor(week / n);
  return sorted[fixedOrder(n, cycle)[week - cycle * n]];
}

/** Whether a form's name (a pokemon-form's `form_name`) is that region's: "highlands", "highlands-river-breed". */
export const isRegionalFormName = (formName: string, region: string) => !!region && (formName === region || formName.startsWith(`${region}-`));

/**
 * The region a pokemon or form name belongs to ("puddlepup-highlands" → "highlands",
 * "bullox-highlands-river-breed" → "highlands"), among these region names; null = none.
 */
export function regionOfName(name: string, regions: readonly string[]): string | null {
  return regions.find((r) => !!r && `${name}-`.indexOf(`-${r}-`) > 0) ?? null;
}
