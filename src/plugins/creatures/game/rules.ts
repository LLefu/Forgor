// The game's rules for one creature: its stats, level, moves, and making a new
// one. Pure: the API's data goes in, nothing is fetched or saved here.

import { DEFAULT_BALL, MAX_FRIENDSHIP, type OwnedCreature } from "@/data/creatures";
import type { GrowthRate, Nature, Pokemon, Species } from "../dex/format";

export const STAT_NAMES = ["hp", "attack", "defense", "special-attack", "special-defense", "speed"] as const;
export type StatName = (typeof STAT_NAMES)[number];
export type StatBlock = Record<StatName, number>;

export const MAX_LEVEL = 100;
export const MAX_IV = 31;
/** Effort values: at most 252 in one stat, 510 in all. */
export const MAX_EV = 252;
export const MAX_EV_TOTAL = 510;
export const MAX_MOVES = 4;
export const SHINY_ODDS = 4096;

export type { KnownMove, OwnedCreature } from "@/data/creatures";

/** Random numbers: crypto by default, a seeded one in tests and battles. */
export type Rng = () => number;
export const cryptoRng: Rng = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
/** mulberry32: small, fast, good enough for games. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
export const randomInt = (rng: Rng, min: number, max: number) => min + Math.floor(rng() * (max - min + 1));
export const pick = <T>(rng: Rng, list: T[]): T => list[Math.floor(rng() * list.length)];

export const baseStats = (pokemon: Pokemon): StatBlock =>
  Object.fromEntries(STAT_NAMES.map((s) => [s, pokemon.stats.find((x) => x.stat.name === s)?.base_stat ?? 1])) as StatBlock;

/** +10% for the stat a nature raises, −10% for the one it lowers. */
export function natureMultiplier(nature: Pick<Nature, "increased_stat" | "decreased_stat"> | null | undefined, stat: StatName): number {
  if (!nature || stat === "hp") return 1;
  if (nature.increased_stat?.name === stat && nature.decreased_stat?.name !== stat) return 1.1;
  if (nature.decreased_stat?.name === stat && nature.increased_stat?.name !== stat) return 0.9;
  return 1;
}

/** The classic formula: base stat, individual value, effort value, level and nature. */
export function statValue(stat: StatName, base: number, iv: number, ev: number, level: number, natureMult = 1): number {
  const core = Math.floor(((2 * base + iv + Math.floor(ev / 4)) * level) / 100);
  if (stat === "hp") return base === 1 ? 1 : core + level + 10; // a base HP of 1 always has 1 HP
  return Math.floor((core + 5) * natureMult);
}

export function statsOf(pokemon: Pokemon, c: Pick<OwnedCreature, "ivs" | "evs" | "level">, nature?: Pick<Nature, "increased_stat" | "decreased_stat"> | null): StatBlock {
  const base = baseStats(pokemon);
  return Object.fromEntries(STAT_NAMES.map((s) => [s, statValue(s, base[s], c.ivs[s], c.evs[s], c.level, natureMultiplier(nature, s))])) as StatBlock;
}

/** Experience needed for a level, from the growth rate's table. */
export function xpForLevel(growth: GrowthRate, level: number): number {
  const l = Math.max(1, Math.min(MAX_LEVEL, level));
  const row = growth.levels.find((x) => x.level === l);
  if (row) return row.experience;
  // A table with gaps: the highest level below.
  return growth.levels.filter((x) => x.level <= l).reduce((a, x) => Math.max(a, x.experience), 0);
}

/** The level a total of experience reaches. */
export function levelForXp(growth: GrowthRate, xp: number): number {
  let level = 1;
  for (const row of growth.levels) if (row.experience <= xp && row.level > level) level = row.level;
  return Math.min(level, MAX_LEVEL);
}

/** How far into its current level a creature is (0–1), for an experience bar. */
export function levelProgress(growth: GrowthRate, xp: number): number {
  const level = levelForXp(growth, xp);
  if (level >= MAX_LEVEL) return 1;
  const from = xpForLevel(growth, level);
  const to = xpForLevel(growth, level + 1);
  return to > from ? Math.min(1, Math.max(0, (xp - from) / (to - from))) : 1;
}

/**
 * Its level-up moves, in learning order, from the newest version group the API
 * lists (PokeAPI has one per game; your API probably one).
 */
export function levelUpMoves(pokemon: Pokemon): { name: string; level: number }[] {
  const groups = [...new Set(pokemon.moves.flatMap((m) => m.version_group_details.filter((d) => d.move_learn_method.name === "level-up").map((d) => d.version_group.name)))];
  const group = groups.at(-1);
  return pokemon.moves
    .flatMap((m) => m.version_group_details.filter((d) => d.move_learn_method.name === "level-up" && d.version_group.name === group).map((d) => ({ name: m.move.name, level: d.level_learned_at })))
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
}

/**
 * Every move it has known, any of which can go back into its four (moves are replaced, never
 * forgotten): the saved list with the four it knows now. A creature from before that list (none saved)
 * gets the level-up moves of its level and below, like the games' Move Reminder, plus its four.
 */
export function rememberedMoves(c: Pick<OwnedCreature, "knownMoves" | "moves" | "level">, pokemon: Pokemon): string[] {
  const base = c.knownMoves ?? levelUpMoves(pokemon).filter((m) => m.level <= c.level).map((m) => m.name);
  return [...new Set([...base, ...c.moves.map((m) => m.name)])];
}

/** The moves a creature knows when it starts at a level: the last four it learned by then. */
export function movesAtLevel(pokemon: Pokemon, level: number): string[] {
  const learned: string[] = [];
  for (const m of levelUpMoves(pokemon)) {
    if (m.level > level) break;
    const at = learned.indexOf(m.name);
    if (at >= 0) learned.splice(at, 1);
    learned.push(m.name);
  }
  return learned.slice(-MAX_MOVES);
}

export function genderFor(rng: Rng, genderRate: number): OwnedCreature["gender"] {
  if (genderRate < 0) return null;
  return rng() < genderRate / 8 ? "female" : "male";
}

export interface NewCreatureInput {
  species: Species;
  pokemon: Pokemon;
  growth: GrowthRate;
  natures: Pick<Nature, "name" | "increased_stat" | "decreased_stat">[];
  /** Each move's PP (from the move's resource); unknown = 10. */
  pp: (move: string) => number | null | undefined;
  level: number;
  origin: OwnedCreature["origin"];
  rng?: Rng;
  now?: Date;
  id?: string;
  /** Its form when not the variety's default one (PokeAPI `pokemon-form` id). */
  formId?: number | null;
  /** In the hidden ability's slot (a wild one with a streak): its hidden ability when the species has one. */
  hidden?: boolean;
}

/** Friendship to start with: the species' `base_happiness`, held to 0–255 (an API may leave it out: 50, today's games' usual). */
export const startingFriendship = (species: Pick<Species, "base_happiness">) =>
  Math.max(0, Math.min(MAX_FRIENDSHIP, Math.round(species.base_happiness ?? 50)));

/** How friendly it is, in words like the games' friendship checkers (the number is in the tooltip). */
export function friendshipLabel(f: number): string {
  if (f >= 255) return "Loves you very much";
  if (f >= 200) return "Very friendly";
  if (f >= 150) return "Quite friendly";
  if (f >= 100) return "Friendly";
  if (f >= 50) return "Getting used to you";
  if (f >= 1) return "Wary of you";
  return "Doesn't like you";
}

/** The ball's name to show: PokeAPI's item name with its accent ("poke-ball" → "Poké Ball"). */
export const ballLabel = (ball: string) => ball.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bPoke\b/g, "Poké");

/** The biggest size. Sizes are two dice added up, like the games' (so most are near the middle; 0 and 255 are rare). */
export const MAX_SIZE = 255;
export const sizeFor = (rng: Rng) => randomInt(rng, 0, 127) + randomInt(rng, 0, 128);

/**
 * Its own height (m) and weight (kg) from the species' (decimetres, hectograms) and its size:
 * height ×0.8 at size 0 to ×1.2 at 255 (the games' range), weight with the square of that.
 */
export function measure(species: { height: number; weight: number }, size: number) {
  const f = 0.8 + (0.4 * Math.max(0, Math.min(MAX_SIZE, size))) / MAX_SIZE;
  return { height: Math.round(species.height * f * 10) / 100, weight: Math.round(species.weight * f * f) / 10 };
}

/** A word for the size, for the extremes and the ends of the range only (most are "Average"). */
export function sizeLabel(size: number): string {
  if (size <= 0) return "Mini";
  if (size >= MAX_SIZE) return "Jumbo";
  if (size < 32) return "Small";
  if (size > 223) return "Big";
  return "Average";
}

/** A brand new creature: random individual values, nature, ability and gender, a rare shiny, full HP. */
export function newCreature(input: NewCreatureInput): OwnedCreature {
  const rng = input.rng ?? cryptoRng;
  const level = Math.max(1, Math.min(MAX_LEVEL, Math.round(input.level)));
  const ivs = Object.fromEntries(STAT_NAMES.map((s) => [s, randomInt(rng, 0, MAX_IV)])) as StatBlock;
  const evs = Object.fromEntries(STAT_NAMES.map((s) => [s, 0])) as StatBlock;
  const nature = input.natures.length ? pick(rng, input.natures) : null;
  const abilities = input.pokemon.abilities.filter((a) => !a.is_hidden && a.ability);
  const hiddenOne = input.hidden ? input.pokemon.abilities.find((a) => a.is_hidden && a.ability)?.ability?.name : undefined;
  const ability = hiddenOne ?? (abilities.length ? pick(rng, abilities).ability!.name : (input.pokemon.abilities.find((a) => a.ability)?.ability?.name ?? ""));
  const gender = genderFor(rng, input.species.gender_rate);
  const shiny = rng() < 1 / SHINY_ODDS;
  const size = sizeFor(rng);
  const moves = movesAtLevel(input.pokemon, level).map((name) => {
    const pp = input.pp(name) ?? 10;
    return { name, pp, maxPp: pp };
  });
  const stats = statsOf(input.pokemon, { ivs, evs, level }, nature);
  return {
    id: input.id ?? crypto.randomUUID(),
    speciesId: input.species.id,
    pokemonId: input.pokemon.id,
    nickname: null,
    level,
    xp: xpForLevel(input.growth, level),
    nature: nature?.name ?? "",
    ability,
    gender,
    shiny,
    ivs,
    evs,
    moves,
    hp: stats.hp,
    status: null,
    size,
    friendship: startingFriendship(input.species),
    ball: DEFAULT_BALL,
    formId: input.formId ?? null,
    hiddenAbility: !!input.hidden,
    // Set when it becomes someone's (a starter chosen, a wild one caught).
    trainer: null,
    heldItem: null,
    egg: null,
    caughtAt: (input.now ?? new Date()).toISOString(),
    origin: input.origin,
  };
}
