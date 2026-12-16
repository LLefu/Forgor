import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { DUEL_LOSS_COINS, DUEL_WIN_COINS, DUELS_PAID_PER_DAY, dayKey } from "./game/items";
import { PLUGIN } from "./state";

/**
 * Your bag and coins (plugin storage `bag`). Items are kept by their API name ("poke-ball") with
 * their number (static APIs only serve items by number). A save from before the bag gets a starting
 * gift once: balls were endless until then.
 */

export interface BagEntry {
  id: number;
  count: number;
}

export interface BagData {
  coins: number;
  items: Record<string, BagEntry>;
  /** Duels paid out today (coins only for the first `DUELS_PAID_PER_DAY`). */
  duels: { day: string; paid: number };
  /** Every item's number seen so far, by name: a held item (kept by name) goes back in the bag with it. */
  ids: Record<string, number>;
}

/** The most of one item, and of coins, like the games' caps. */
export const MAX_COUNT = 999;
export const MAX_COINS = 9_999_999;

/** What a new bag starts with (PokeAPI's numbers: Poké Ball 4, Potion 17). */
export const STARTING_BAG: BagData = {
  coins: 500,
  items: { "poke-ball": { id: 4, count: 10 }, potion: { id: 17, count: 3 } },
  duels: { day: "", paid: 0 },
  ids: { "poke-ball": 4, potion: 17 },
};

const whole = (x: unknown, max: number) => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? Math.min(x, max) : 0);

/** A stored bag, checked (null = none yet). */
export function readBag(v: unknown): BagData | null {
  if (!v || typeof v !== "object") return null;
  const b = v as Partial<BagData>;
  const items: Record<string, BagEntry> = {};
  for (const [name, e] of Object.entries(b.items && typeof b.items === "object" ? b.items : {})) {
    const entry = e as Partial<BagEntry> | null;
    const count = whole(entry?.count, MAX_COUNT);
    if (/^[a-z0-9-]{1,60}$/.test(name) && count > 0 && whole(entry?.id, 1_000_000) > 0) items[name] = { id: entry!.id!, count };
  }
  const duels = b.duels && typeof b.duels === "object" ? b.duels : { day: "", paid: 0 };
  const ids: Record<string, number> = {};
  for (const [name, id] of Object.entries(b.ids && typeof b.ids === "object" ? b.ids : {})) if (/^[a-z0-9-]{1,60}$/.test(name) && whole(id, 1_000_000) > 0) ids[name] = id as number;
  for (const [name, e] of Object.entries(items)) ids[name] = e.id;
  return { coins: whole(b.coins, MAX_COINS), items, duels: { day: typeof duels.day === "string" ? duels.day : "", paid: whole(duels.paid, 1000) }, ids };
}

export const useBag = create<BagData & { loaded: boolean }>(() => ({ ...STARTING_BAG, items: {}, coins: 0, loaded: false }));

let loading: Promise<BagData> | null = null;
export function loadBag(): Promise<BagData> {
  loading ??= (async () => {
    let bag = readBag(await getPluginValue<unknown>(PLUGIN, "bag", null));
    if (!bag) {
      bag = structuredClone(STARTING_BAG);
      await setPluginValue(PLUGIN, "bag", bag);
    }
    useBag.setState({ ...bag, loaded: true });
    return bag;
  })().catch((e: unknown) => {
    loading = null;
    throw e;
  });
  return loading;
}

let writing: Promise<unknown> = Promise.resolve();
/** Changes the bag, one change at a time (two quick changes both count), and saves it. Throws the change's reason. */
function change<T>(fn: (bag: BagData) => T): Promise<T> {
  const run = writing.then(async () => {
    await loadBag();
    const { coins, items, duels, ids } = useBag.getState();
    const bag: BagData = structuredClone({ coins, items, duels, ids });
    const out = fn(bag);
    for (const [name, e] of Object.entries(bag.items)) bag.ids[name] = e.id;
    await setPluginValue(PLUGIN, "bag", bag);
    useBag.setState({ ...bag, loaded: true });
    return out;
  });
  writing = run.catch(() => {});
  return run;
}

export const countOf = (name: string) => useBag.getState().items[name]?.count ?? 0;
/** An item's number, if it's ever been in the bag. */
export const idOf = (name: string): number | undefined => useBag.getState().ids[name];

export function addItem(name: string, id: number, n = 1) {
  return change((bag) => {
    const now = bag.items[name]?.count ?? 0;
    bag.items[name] = { id, count: Math.min(MAX_COUNT, now + n) };
  });
}

/** Takes items out (used, thrown, given to hold); throws when there aren't that many. */
export function takeItem(name: string, n = 1) {
  return change((bag) => {
    const now = bag.items[name]?.count ?? 0;
    if (now < n) throw new Error("You don't have any left.");
    if (now === n) delete bag.items[name];
    else bag.items[name] = { ...bag.items[name], count: now - n };
  });
}

export const addCoins = (n: number) =>
  change((bag) => {
    bag.coins = Math.min(MAX_COINS, bag.coins + Math.max(0, Math.round(n)));
  });

/** Pays coins (an evolution that uses them up); throws when there aren't that many. */
export const spendCoins = (n: number) =>
  change((bag) => {
    if (bag.coins < n) throw new Error("Not enough coins.");
    bag.coins -= Math.max(0, Math.round(n));
  });

/**
 * A trade's items and coins: what you gave leaves the bag (as much as is still there: it could have
 * been used meanwhile), what you got comes in. One change, so nothing is half done.
 */
export function tradeBag(gave: { items: { name: string; count: number }[]; coins: number }, got: { items: { name: string; id: number; count: number }[]; coins: number }) {
  return change((bag) => {
    for (const i of gave.items) {
      const left = (bag.items[i.name]?.count ?? 0) - i.count;
      if (left > 0) bag.items[i.name] = { ...bag.items[i.name], count: left };
      else delete bag.items[i.name];
    }
    bag.coins = Math.max(0, bag.coins - gave.coins);
    for (const i of got.items) {
      bag.items[i.name] = { id: i.id, count: Math.min(MAX_COUNT, (bag.items[i.name]?.count ?? 0) + i.count) };
      bag.ids[i.name] = i.id;
    }
    bag.coins = Math.min(MAX_COINS, bag.coins + got.coins);
  });
}

/** Buys `n` of an item; throws when the coins don't reach. */
export function buy(name: string, id: number, price: number, n: number) {
  return change((bag) => {
    const cost = price * n;
    if (n < 1 || !Number.isInteger(n)) throw new Error("Pick how many.");
    if (bag.coins < cost) throw new Error("You don't have enough coins.");
    if ((bag.items[name]?.count ?? 0) + n > MAX_COUNT) throw new Error(`You can't carry more than ${MAX_COUNT}.`);
    bag.coins -= cost;
    bag.items[name] = { id, count: (bag.items[name]?.count ?? 0) + n };
  });
}

/** A duel's coins: the first `DUELS_PAID_PER_DAY` duels a day pay (a win more than a loss). Returns the coins (0 = none today). */
export function payDuel(won: boolean, now = new Date()) {
  return change((bag) => {
    const day = dayKey(now);
    const paid = bag.duels.day === day ? bag.duels.paid : 0;
    if (paid >= DUELS_PAID_PER_DAY) {
      bag.duels = { day, paid };
      return 0;
    }
    const coins = won ? DUEL_WIN_COINS : DUEL_LOSS_COINS;
    bag.coins = Math.min(MAX_COINS, bag.coins + coins);
    bag.duels = { day, paid: paid + 1 };
    return coins;
  });
}
