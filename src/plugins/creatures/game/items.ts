import type { Item, NamedRef, Pokemon } from "../dex/format";
import { MAX_EV, MAX_EV_TOTAL, type OwnedCreature, type Rng } from "./rules";
import type { CreatureStat } from "@/data/creatures";
import type { TimeOfDay } from "./time";

/**
 * Items, the games' way, read from the API in PokeAPI's format. PokeAPI says what an item is
 * (name, category and pocket, attributes, picture, who holds it in the wild) but only describes what
 * it does in prose, so what using one does is written here by item name (PokeAPI's names: "potion",
 * "great-ball"). Held items in battle are Pokémon Showdown's, by the same names. The shop names
 * items by PokeAPI's numbers. Pure: the bag, the shop and battles use these.
 */

/* ---------- Using an item on a creature ---------- */

export type ItemUse =
  | { kind: "heal"; hp: number | "full" | { part: number }; cure?: boolean }
  | { kind: "revive"; part: number }
  | { kind: "cure"; statuses: string[] | "all" }
  | { kind: "pp"; amount: number | "full"; all: boolean }
  | { kind: "effort"; stat: CreatureStat }
  | { kind: "level" }
  | { kind: "ability-patch" };

const USES: Record<string, ItemUse> = {
  potion: { kind: "heal", hp: 20 },
  "super-potion": { kind: "heal", hp: 60 },
  "hyper-potion": { kind: "heal", hp: 120 },
  "max-potion": { kind: "heal", hp: "full" },
  "full-restore": { kind: "heal", hp: "full", cure: true },
  "fresh-water": { kind: "heal", hp: 30 },
  "soda-pop": { kind: "heal", hp: 50 },
  lemonade: { kind: "heal", hp: 70 },
  "moomoo-milk": { kind: "heal", hp: 100 },
  "berry-juice": { kind: "heal", hp: 20 },
  revive: { kind: "revive", part: 0.5 },
  "max-revive": { kind: "revive", part: 1 },
  "revival-herb": { kind: "revive", part: 1 },
  antidote: { kind: "cure", statuses: ["psn", "tox"] },
  "burn-heal": { kind: "cure", statuses: ["brn"] },
  "ice-heal": { kind: "cure", statuses: ["frz"] },
  awakening: { kind: "cure", statuses: ["slp"] },
  "paralyze-heal": { kind: "cure", statuses: ["par"] },
  "full-heal": { kind: "cure", statuses: "all" },
  ether: { kind: "pp", amount: 10, all: false },
  "max-ether": { kind: "pp", amount: "full", all: false },
  elixir: { kind: "pp", amount: 10, all: true },
  "max-elixir": { kind: "pp", amount: "full", all: true },
  "hp-up": { kind: "effort", stat: "hp" },
  protein: { kind: "effort", stat: "attack" },
  iron: { kind: "effort", stat: "defense" },
  calcium: { kind: "effort", stat: "special-attack" },
  zinc: { kind: "effort", stat: "special-defense" },
  carbos: { kind: "effort", stat: "speed" },
  "rare-candy": { kind: "level" },
  // To the hidden ability and back (Gen IX); needs the species' abilities: battleState does it.
  "ability-patch": { kind: "ability-patch" },
  // Berries can be fed from the bag too, like the games (held, Showdown eats them in battle by itself).
  "oran-berry": { kind: "heal", hp: 10 },
  "sitrus-berry": { kind: "heal", hp: { part: 0.25 } },
  "leppa-berry": { kind: "pp", amount: 10, all: false },
  "cheri-berry": { kind: "cure", statuses: ["par"] },
  "chesto-berry": { kind: "cure", statuses: ["slp"] },
  "pecha-berry": { kind: "cure", statuses: ["psn", "tox"] },
  "rawst-berry": { kind: "cure", statuses: ["brn"] },
  "aspear-berry": { kind: "cure", statuses: ["frz"] },
  "lum-berry": { kind: "cure", statuses: "all" },
};

/** What using this item on a creature does; null = it can't be used that way. An API's own `game.heal_hp` wins. */
export function itemUseOf(item: Pick<Item, "name" | "game">): ItemUse | null {
  const use = USES[item.name] ?? null;
  const hp = item.game?.heal_hp;
  if (hp && hp > 0 && (!use || use.kind === "heal")) return { kind: "heal", hp, cure: use?.kind === "heal" ? use.cure : false };
  return use;
}

/** Can be used in a battle (medicine; vitamins and candy only outside one, like the games). */
export const usableInBattle = (use: ItemUse | null) => !!use && use.kind !== "effort" && use.kind !== "level" && use.kind !== "ability-patch";
/** The move it needs picked: one move's PP. */
export const needsMove = (use: ItemUse | null) => use?.kind === "pp" && !use.all;

/** How many points each vitamin adds (the games since Gen VIII: up to the 252 cap). */
export const VITAMIN_EVS = 10;

export interface UseResult {
  creature: Pick<OwnedCreature, "hp" | "status" | "moves" | "evs">;
  /** What the games say, after "You used a Potion!". */
  text: string;
}

/**
 * Uses an item on a creature: its new HP / status / PP / effort, or the reason it has no effect
 * (thrown, like the games' "It won't have any effect."). `move` = the move's index, for one-move PP items.
 */
export function applyUse(c: Pick<OwnedCreature, "hp" | "status" | "moves" | "evs">, use: ItemUse, name: string, maxHp: number, move?: number): UseResult {
  const none = () => {
    throw new Error("It won't have any effect.");
  };
  const fainted = c.hp <= 0;
  switch (use.kind) {
    case "heal": {
      if (fainted) return none();
      const healsHp = c.hp < maxHp;
      const cures = !!use.cure && !!c.status;
      if (!healsHp && !cures) return none();
      const amount = use.hp === "full" ? maxHp : typeof use.hp === "number" ? use.hp : Math.max(1, Math.floor(maxHp * use.hp.part));
      const hp = Math.min(maxHp, c.hp + amount);
      const text = healsHp ? `${name}'s HP was restored${use.hp === "full" ? "" : ` by ${hp - c.hp} points`}.` : `${name} is healthy again.`;
      return { creature: { ...c, hp, status: use.cure ? null : c.status }, text };
    }
    case "revive": {
      if (!fainted) return none();
      return { creature: { ...c, hp: Math.max(1, Math.floor(maxHp * use.part)), status: null }, text: `${name} was revived!` };
    }
    case "cure": {
      if (fainted || !c.status || (use.statuses !== "all" && !use.statuses.includes(c.status))) return none();
      return { creature: { ...c, status: null }, text: `${name} is healthy again.` };
    }
    case "pp": {
      const at = use.all ? c.moves.map((_, i) => i) : move !== undefined && c.moves[move] ? [move] : [];
      if (!at.length) throw new Error("Pick a move first.");
      if (at.every((i) => c.moves[i].pp >= c.moves[i].maxPp)) return none();
      const moves = c.moves.map((m, i) => (at.includes(i) ? { ...m, pp: use.amount === "full" ? m.maxPp : Math.min(m.maxPp, m.pp + use.amount) } : m));
      return { creature: { ...c, moves }, text: use.all ? `${name}'s PP was restored.` : `${name}'s ${label(c.moves[at[0]].name)} had its PP restored.` };
    }
    case "effort": {
      const total = Object.values(c.evs).reduce((a, b) => a + b, 0);
      const add = Math.min(VITAMIN_EVS, MAX_EV - c.evs[use.stat], MAX_EV_TOTAL - total);
      if (add <= 0) return none();
      return { creature: { ...c, evs: { ...c.evs, [use.stat]: c.evs[use.stat] + add } }, text: `${name}'s ${STAT_LABELS[use.stat]} effort went up.` };
    }
    case "level":
    case "ability-patch":
      // Levelling needs the growth rate, moves and evolutions, a patch the species' abilities: battleState does them.
      return { creature: c, text: "" };
  }
}

const STAT_LABELS: Record<CreatureStat, string> = { hp: "HP", attack: "Attack", defense: "Defense", "special-attack": "Sp. Atk", "special-defense": "Sp. Def", speed: "Speed" };

/** "great-ball" → "Great Ball" (the games' names, without the accent). */
export const label = (name: string) =>
  name === "poke-ball" ? "Poké Ball" : name.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

/** The English name from the API, else made from the item's name. */
export const itemName = (item: Pick<Item, "name" | "names">) => item.names.find((n) => n.language.name === "en")?.name ?? label(item.name);

/** The short description from the API (English), else the long one. */
export const itemEffect = (item: Pick<Item, "effect_entries">) => {
  const e = item.effect_entries.find((x) => x.language.name === "en") ?? item.effect_entries[0];
  return (e?.short_effect || e?.effect || "").replace(/\s+/g, " ").trim();
};

/** Can be given to a creature to hold (PokeAPI's `holdable…` attributes). */
export const holdable = (item: Pick<Item, "attributes">) => item.attributes.some((a) => a.name.startsWith("holdable"));

/* ---------- Balls ---------- */

export interface BallContext {
  /** The wild creature's types. */
  types: string[];
  level: number;
  /** The battle's turn (1 = the first). */
  turn: number;
  /** You've caught its kind before. */
  caughtBefore: boolean;
  /** The game's time of day now (game/time.ts). */
  time: TimeOfDay;
}


/** The games' ball multipliers (Gen IX). */
const BALLS: Record<string, (c: BallContext) => number> = {
  "poke-ball": () => 1,
  "great-ball": () => 1.5,
  "ultra-ball": () => 2,
  "master-ball": () => 255,
  "premier-ball": () => 1,
  "luxury-ball": () => 1,
  "heal-ball": () => 1,
  "friend-ball": () => 1,
  "net-ball": (c) => (c.types.includes("water") || c.types.includes("bug") ? 3.5 : 1),
  "nest-ball": (c) => Math.max(1, (41 - c.level) / 10),
  "repeat-ball": (c) => (c.caughtBefore ? 3.5 : 1),
  "timer-ball": (c) => Math.min(4, 1 + ((c.turn - 1) * 1229) / 4096),
  "quick-ball": (c) => (c.turn <= 1 ? 5 : 1),
  "dusk-ball": (c) => (c.time === "day" ? 1 : 3),
};

/** A ball (PokeAPI's `pokeballs` pocket, or a name ending in "-ball"). */
export const isBall = (item: Pick<Item, "name">, pocket?: string) => pocket === "pokeballs" || item.name.endsWith("-ball");

/** How much better than the basic ball it catches now. An API's own `game.catch_rate_multiplier` wins. */
export function ballMultiplier(item: Pick<Item, "name" | "game">, c: BallContext): number {
  const own = item.game?.catch_rate_multiplier;
  if (own && own > 0) return own;
  return BALLS[item.name]?.(c) ?? 1;
}

/** Balls whose effect the game knows. */
export const knownBall = (name: string) => name in BALLS;
/** Friendship a Friend Ball's catch starts at. */
export const FRIEND_BALL_FRIENDSHIP = 150;

/* ---------- Held items in the wild ---------- */

/**
 * The item a wild creature holds, if any: each of its `held_items` with the best chance any game
 * gives it (PokeAPI's 5 / 50 / 100 %), rolled once on one die, so a 50 % and a 5 % item
 * share 55 % between them like the games.
 */
export function wildHeldItem(held: Pokemon["held_items"], rng: Rng): string | null {
  const roll = rng() * 100;
  let upTo = 0;
  for (const h of held) {
    upTo += Math.max(0, ...h.version_details.map((v) => v.rarity));
    if (roll < upTo) return h.item.name;
  }
  return null;
}

/* ---------- Coins ---------- */

/** Coins for beating or catching a wild creature: its level × 10. */
/**
 * Valuables (Nugget, Pearl, Star Piece…: PokeAPI's category "loot") are only for selling in the games.
 * There's no selling here, so one found turns into coins at once: a tenth of the games' sell price
 * (Scarlet/Violet, Serebii, Dec 2026; wins pay far less here than trainers do there), at least 10.
 * Other "loot" items: 100. null = not a valuable.
 */
const VALUABLE_SELL: Record<string, number> = {
  nugget: 10000,
  "big-nugget": 40000,
  pearl: 2000,
  "big-pearl": 8000,
  "pearl-string": 20000,
  stardust: 3000,
  "star-piece": 12000,
  "comet-shard": 25000,
  "tiny-mushroom": 500,
  "big-mushroom": 5000,
  "balm-mushroom": 15000,
  "rare-bone": 5000,
  "heart-scale": 50,
};
export function valuableCoins(item: Pick<Item, "name" | "category">): number | null {
  const sell = VALUABLE_SELL[item.name];
  if (sell) return Math.max(10, Math.round(sell / 10));
  return item.category.name === "loot" ? 100 : null;
}

/* ---------- Held items that work outside battles (Showdown does the rest) ---------- */

/** Experience ×1.5 for its holder. */
export const LUCKY_EGG = "lucky-egg";
/** The battle's coins ×2 when a creature that fought holds it. */
export const AMULET_COIN = "amulet-coin";
/** Friendship grows ×1.5 as fast for its holder. */
export const SOOTHE_BELL = "soothe-bell";
/** Its holder gets half the experience without fighting (the older games' held Exp. Share). */
export const EXP_SHARE = "exp-share";

export const coinsForWin = (level: number) => Math.max(1, Math.round(level)) * 10;
export const DUEL_WIN_COINS = 500;
export const DUEL_LOSS_COINS = 100;
/** Duels that pay out per day (the rest are just for fun). */
export const DUELS_PAID_PER_DAY = 3;

/* ---------- Duel prizes ---------- */

/** A prize a duel can give, by PokeAPI's name and number; `weight` = how often, against the others. */
export interface Prize {
  name: string;
  id: number;
  weight: number;
}
const prizes = (weight: number, list: [string, number][]): Prize[] => list.map(([name, id]) => ({ name, id, weight }));

/**
 * What a paid duel's winner can get (checked against PokeAPI, Dec 2026). A type booster is a
 * random one of sixteen; the strong ones (Life Orb, Choice items) are about one prize in eight.
 */
export const DUEL_PRIZES: Prize[] = [
  ...prizes(2, [
    ["charcoal", 226],
    ["mystic-water", 220],
    ["miracle-seed", 216],
    ["magnet", 219],
    ["never-melt-ice", 223],
    ["black-belt", 218],
    ["poison-barb", 222],
    ["soft-sand", 214],
    ["sharp-beak", 221],
    ["twisted-spoon", 225],
    ["silver-powder", 199],
    ["hard-stone", 215],
    ["spell-tag", 224],
    ["dragon-fang", 227],
    ["black-glasses", 217],
    ["metal-coat", 210],
    ["silk-scarf", 228],
  ]),
  ...prizes(6, [
    ["quick-claw", 194],
    ["scope-lens", 209],
    ["shell-bell", 230],
    ["muscle-band", 243],
    ["wise-glasses", 244],
  ]),
  ...prizes(5, [
    ["leftovers", 211],
    ["focus-sash", 252],
    ["expert-belt", 245],
    ["lucky-egg", 208],
    ["amulet-coin", 200],
  ]),
  ...prizes(3, [
    ["life-orb", 247],
    ["choice-band", 197],
    ["choice-specs", 274],
    ["choice-scarf", 264],
    ["destiny-knot", 257],
  ]),
  // The rare one (the user's call): switches to the hidden ability.
  ...prizes(1, [["ability-patch", 1657]]),
];

/** What a paid duel's loser can get: a berry. */
export const DUEL_BERRIES: Prize[] = [
  ...prizes(4, [["oran-berry", 132]]),
  ...prizes(3, [
    ["sitrus-berry", 135],
    ["leppa-berry", 131],
  ]),
  ...prizes(2, [["lum-berry", 134]]),
  ...prizes(1, [
    ["cheri-berry", 126],
    ["chesto-berry", 127],
    ["pecha-berry", 128],
    ["rawst-berry", 129],
    ["aspear-berry", 130],
  ]),
];

/** A paid duel won gives a prize half the time; one lost, a berry a third of the time. */
export const DUEL_PRIZE_CHANCE = 0.5;
export const DUEL_BERRY_CHANCE = 1 / 3;

/**
 * A paid duel's prize: [] = none this time, else the pool in a weighted random order (the first is
 * the prize; the next ones stand in when the data has no such item, like the built-in starter set).
 */
export function duelPrizes(won: boolean, rand: () => number = Math.random): Prize[] {
  if (rand() >= (won ? DUEL_PRIZE_CHANCE : DUEL_BERRY_CHANCE)) return [];
  // Weighted shuffle (Efraimidis–Spirakis): a larger weight tends to come first.
  return (won ? DUEL_PRIZES : DUEL_BERRIES)
    .map((p) => ({ p, key: Math.pow(Math.max(rand(), 1e-12), 1 / p.weight) }))
    .sort((a, b) => b.key - a.key)
    .map((x) => x.p);
}

/* ---------- The shop ---------- */

/** Always for sale, by PokeAPI's item numbers: balls, potions, revives, status cures, PP, and for breeding the Everstone and Destiny Knot. */
export const SHOP_ITEMS = [4, 3, 2, 17, 26, 25, 24, 23, 28, 18, 19, 20, 21, 22, 27, 38, 40, 206, 257];
/** Today's special comes from these categories (PokeAPI's numbers: special balls, vitamins, effort training = the Power items)… */
export const SPECIAL_CATEGORIES = [33, 26, 14];
/** …or is one of these (max revive, max ether, max elixir, Ability Patch). */
export const SPECIAL_ITEMS = [29, 39, 41, 1657];
/** Today's evolution item, a second special: PokeAPI's evolution category (stones, sweets, apples…)… */
export const EVOLUTION_CATEGORY = 10;
/**
 * …and the items evolutions need that PokeAPI files elsewhere: two collectibles, two scrolls and a
 * picnic item used on a creature (only ever for evolving), and the held ones (traded or levelled up
 * holding them), which otherwise only come from the few wild creatures that hold them.
 */
export const EVOLUTION_EXTRA_ITEMS = [1633, 1643, 1675, 1676, 2045];
export const EVOLUTION_HELD_ITEMS = [198, 303, 304, 203, 204, 210];

/** Whether it's an item only for evolving (PokeAPI's evolution category, or one filed elsewhere): it has a Use, is never turned into coins, and is priced as one. */
export function isEvolutionItem(item: Pick<Item, "category"> & { id?: number }): boolean {
  return item.category.name === "evolution" || (item.id !== undefined && EVOLUTION_EXTRA_ITEMS.includes(item.id));
}

/** Coins, for the game's economy (PokeAPI's own prices are per game and mostly missing). */
const PRICES: Record<string, number> = {
  "poke-ball": 200,
  "great-ball": 600,
  "ultra-ball": 800,
  potion: 200,
  "super-potion": 700,
  "hyper-potion": 1500,
  "max-potion": 2500,
  "full-restore": 3000,
  revive: 2000,
  "max-revive": 4000,
  antidote: 200,
  "burn-heal": 200,
  "ice-heal": 200,
  awakening: 200,
  "paralyze-heal": 200,
  "full-heal": 400,
  ether: 1200,
  "max-ether": 2000,
  elixir: 3000,
  "max-elixir": 4500,
  "rare-candy": 10000,
  // Breeding: not sold in Scarlet/Violet's marts (Battle Points, raids), so Forgor's own prices.
  everstone: 3000,
  "destiny-knot": 10000,
  "power-weight": 10000,
  "power-bracer": 10000,
  "power-belt": 10000,
  "power-lens": 10000,
  "power-band": 10000,
  "power-anklet": 10000,
  "ability-patch": 100000,
};
const CATEGORY_PRICES: Record<string, number> = { evolution: 3000, "special-balls": 1000, vitamins: 10000 };

/** What it costs in the shop: Scarlet/Violet's mart price (checked on Serebii, Dec 2026), else the API's, else by category. */
export function priceOf(item: Pick<Item, "name" | "cost" | "prices" | "category"> & { id?: number }): number {
  const own = PRICES[item.name];
  if (own) return own;
  // Scarlet/Violet's price where the API lists one (the last entry can be a spin-off's: Legends Z-A sells a Great Ball for 300), else the last.
  const listed = ((item.prices ?? []) as { purchase_price?: unknown; version_group?: { name?: unknown } }[]).filter(
    (p): p is { purchase_price: number; version_group?: { name?: unknown } } => typeof p.purchase_price === "number" && p.purchase_price > 0,
  );
  const sv = listed.find((p) => p.version_group?.name === "scarlet-violet");
  if (sv) return sv.purchase_price;
  if (listed.length) return listed[listed.length - 1].purchase_price;
  if (item.cost && item.cost > 0) return item.cost;
  return CATEGORY_PRICES[isEvolutionItem(item) ? "evolution" : item.category.name] ?? 1000;
}

/** The Power items: breeding passes their stat's IV (game/breeding.ts). */
const POWER_PRICE_NAMES = { "power-weight": 1, "power-bracer": 1, "power-belt": 1, "power-lens": 1, "power-band": 1, "power-anklet": 1 };

/** Today, as the shop counts days (local time): "2026-12-16". */
export function dayKey(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Whether an item can be today's special: one whose effect the game knows (evolution items have a special of their own). */
export function canBeSpecial(item: Pick<Item, "name" | "category">): boolean {
  if (item.name === "master-ball") return false;
  if (item.category.name === "evolution") return false;
  if (item.category.name === "special-balls" || item.category.name === "standard-balls") return knownBall(item.name);
  if (item.name in POWER_PRICE_NAMES) return true;
  return !!USES[item.name];
}

/** Today's special out of the candidates: the same for everyone on a day (a hash of the day; each `slot` its own). */
export function dailyPick<T extends NamedRef>(candidates: T[], day: string, slot: "shop" | "evolution" = "shop"): T | null {
  const list = [...new Map(candidates.map((c) => [c.name, c])).values()].sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) return null;
  let h = 2166136261;
  for (const ch of `forgor-${slot}:${day}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return list[h % list.length];
}
