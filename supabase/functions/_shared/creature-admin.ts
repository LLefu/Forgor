// Checks shared by `creatures-player` and `creatures-admin` (pure).
import { UUID } from "./creatures.ts";

const int = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const ITEM = /^[a-z0-9-]{1,60}$/;

/** The game values the panel can change, with their limits (the game checks the same: game/plugins/creatures/game/settings.ts). */
export const LIMITS = {
  /** Games up to 0.5.1: one number for every drop. */
  encountersPerDrop: [1, 15],
  morningDrop: [1, 15],
  middayDrop: [1, 15],
  eveningDrop: [1, 15],
  coinsPerLevel: [1, 100],
  duelWinCoins: [0, 10_000],
  duelLossCoins: [0, 10_000],
  /** Percent. */
  wildBallPercent: [0, 100],
} as const;
export const PRICE_LIMITS = [10, 1_000_000] as const;
/** The gym map's stops: a gym or a region's league, each hidden, locked or open. */
const STOP = /^(gym|league)-\d{1,4}$/;
const STOP_SETTINGS: readonly unknown[] = ["hidden", "locked", "open"];

/** Checked game values, or the reason they're refused. */
export function readSettings(v: unknown): { values: Record<string, unknown> } | { error: string } {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { error: "No settings." };
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(v)) {
    if (key === "prices") {
      if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "The prices aren't right." };
      const prices = Object.entries(value);
      if (prices.length > 500) return { error: "That's too many prices." };
      for (const [name, price] of prices) if (!ITEM.test(name) || !int(price, ...PRICE_LIMITS)) return { error: `The price of "${name}" must be ${PRICE_LIMITS[0]} to ${PRICE_LIMITS[1]}.` };
      if (prices.length) values.prices = Object.fromEntries(prices);
      continue;
    }
    if (key === "stops") {
      if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "The gym map's stops aren't right." };
      const stops = Object.entries(value);
      if (stops.length > 500) return { error: "That's too many stops." };
      for (const [stop, to] of stops) if (!STOP.test(stop) || !STOP_SETTINGS.includes(to)) return { error: `"${stop}" can't be set to that.` };
      if (stops.length) values.stops = Object.fromEntries(stops);
      continue;
    }
    const limits = Object.hasOwn(LIMITS, key) ? LIMITS[key as keyof typeof LIMITS] : null;
    if (!limits) return { error: `There's no setting "${key}".` };
    if (!int(value, limits[0], limits[1])) return { error: `"${key}" must be a whole number from ${limits[0]} to ${limits[1]}.` };
    values[key] = value;
  }
  return { values };
}

export interface GiftBody {
  coins: number;
  items: { name: string; id: number; count: number }[];
  note: string | null;
}

/** A gift: coins, up to ten kinds of items, a short note. Null = not a gift. */
export function readGift(v: unknown): GiftBody | null {
  if (!v || typeof v !== "object") return null;
  const g = v as Record<string, unknown>;
  const coins = g.coins ?? 0;
  const items = g.items ?? [];
  if (!int(coins, 0, 9_999_999) || !Array.isArray(items) || items.length > 10) return null;
  const out: GiftBody["items"] = [];
  for (const x of items) {
    const i = (x ?? {}) as Record<string, unknown>;
    if (typeof i.name !== "string" || !ITEM.test(i.name) || !int(i.id, 1, 100_000) || !int(i.count, 1, 999) || out.some((o) => o.name === i.name)) return null;
    out.push({ name: i.name, id: i.id, count: i.count });
  }
  if (!coins && !out.length) return null;
  const note = typeof g.note === "string" ? g.note.trim().slice(0, 100) || null : null;
  return { coins, items: out, note };
}

const MAX_SAVE = 3_000_000;

/** The copy of a save a game uploads; null = not one (the stats still count). */
export function readSave(v: unknown): { coins: number; items: unknown; creatures: unknown[]; dex: { seen: number[]; caught: number[] } } | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Record<string, unknown>;
  const dex = s.dex as Record<string, unknown> | null;
  const ids = (x: unknown): x is number[] => Array.isArray(x) && x.length <= 5000 && x.every((n) => int(n, 1, 100_000));
  if (!int(s.coins, 0, 9_999_999) || !s.items || typeof s.items !== "object" || Array.isArray(s.items)) return null;
  if (!Array.isArray(s.creatures) || s.creatures.length > 5000 || !dex || !ids(dex.seen) || !ids(dex.caught)) return null;
  if (JSON.stringify(s).length > MAX_SAVE) return null;
  return { coins: s.coins, items: s.items, creatures: s.creatures, dex: { seen: dex.seen, caught: dex.caught } };
}

/** The gifts a game says it has put in the bag. */
export const readReceived = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && UUID.test(x)).slice(0, 100) : []);
