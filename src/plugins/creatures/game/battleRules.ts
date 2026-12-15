import type { ChainLink, NamedRef, Pokemon } from "../dex/format";
import { MAX_EV, MAX_EV_TOTAL, MAX_LEVEL, STAT_NAMES, levelUpMoves, type OwnedCreature, type Rng, type StatBlock } from "./rules";

/**
 * The main games' rules around a battle (Generation IX where they differ),
 * kept apart from the battle engine (Pokémon Showdown runs the turns
 * themselves). Sources:
 * - Escaping: Bulbapedia "Escape" / PokéWiki "Flucht" (Gen V+ formula).
 * - Experience: Bulbapedia "Experience" (Gen VII+ scaled formula). No Exp.
 *   Share (the player's choice, Dec 2026; held items come later): only the
 *   creatures that fought and are still standing get experience, split between
 *   them like the games before the always-on Exp. Share (s = their number).
 * - Effort values: Bulbapedia "Effort values" (252 per stat, 510 in all; every
 *   one that fought gets them in full, they aren't split).
 * - Catching: Dragonflycave "Gen IX capturing".
 */

export type Status = "brn" | "par" | "slp" | "frz" | "psn" | "tox";
export const STATUSES: readonly Status[] = ["brn", "par", "slp", "frz", "psn", "tox"];
export const isStatus = (s: unknown): s is Status => typeof s === "string" && (STATUSES as readonly string[]).includes(s);

/* ---------- Escaping ---------- */

export interface EscapeInput {
  /** Your creature's Speed and the wild one's, in battle (stages included). */
  speed: number;
  wildSpeed: number;
  /** Escape attempts this battle, this one included (1 = the first). */
  attempt: number;
  /** Ghost types and the ability Run Away always get away (Gen VI+). */
  alwaysEscapes?: boolean;
  /** Held in place (Mean Look, Shadow Tag, a binding move…): no escape unless `alwaysEscapes`. */
  trapped?: boolean;
}

/** The chance to get away (0–1). */
export function escapeChance(e: EscapeInput): number {
  if (e.alwaysEscapes) return 1;
  if (e.trapped) return 0;
  if (e.speed >= e.wildSpeed) return 1;
  const f = Math.floor((e.speed * 128) / Math.max(1, e.wildSpeed)) + 30 * Math.max(0, e.attempt - 1);
  return f > 255 ? 1 : f / 256;
}

export function escapes(e: EscapeInput, rng: Rng): boolean {
  const chance = escapeChance(e);
  if (chance >= 1) return true;
  if (chance <= 0) return false;
  return Math.floor(rng() * 256) < chance * 256;
}

/* ---------- Experience and effort ---------- */

export interface XpInput {
  /** The defeated (or caught) creature's base experience and level. */
  baseExperience: number;
  defeatedLevel: number;
  /** The level of the creature getting it. */
  level: number;
  /** How many of your creatures fought and are still standing: they split it. */
  splitBetween: number;
}

/** Experience for one creature that fought, Gen VII+ scaled formula. */
export function xpGained(x: XpInput): number {
  if (x.level >= MAX_LEVEL || x.baseExperience <= 0) return 0;
  const s = Math.max(1, x.splitBetween);
  const scale = ((2 * x.defeatedLevel + 10) / (x.defeatedLevel + x.level + 10)) ** 2.5;
  return Math.floor(((x.baseExperience * x.defeatedLevel) / 5) * (1 / s) * scale + 1);
}

/** Effort values after defeating a creature that yields these (PokeAPI `stats[].effort`). */
export function addEffort(evs: StatBlock, pokemon: Pick<Pokemon, "stats">): StatBlock {
  const next = { ...evs };
  let total = STAT_NAMES.reduce((a, s) => a + next[s], 0);
  for (const s of STAT_NAMES) {
    const yieldOf = pokemon.stats.find((x) => x.stat.name === s)?.effort ?? 0;
    const add = Math.max(0, Math.min(yieldOf, MAX_EV - next[s], MAX_EV_TOTAL - total));
    next[s] += add;
    total += add;
  }
  return next;
}

/** Level-up moves it learns going from one level to another, in order, that it doesn't know yet. */
export function movesLearnedBetween(pokemon: Pokemon, from: number, to: number, known: string[]): string[] {
  const out: string[] = [];
  for (const m of levelUpMoves(pokemon)) {
    if (m.level <= from || m.level > to) continue;
    if (!known.includes(m.name) && !out.includes(m.name)) out.push(m.name);
  }
  return out;
}

/** Moves learned on evolving (Gen VII+: level-up moves at level 0 in PokeAPI) plus those of its current level. */
export function movesOnEvolving(pokemon: Pokemon, level: number, known: string[]): string[] {
  const out: string[] = [];
  for (const m of levelUpMoves(pokemon)) {
    if (m.level !== 0 && m.level !== level) continue;
    if (!known.includes(m.name) && !out.includes(m.name)) out.push(m.name);
  }
  return out;
}

/* ---------- Evolving ---------- */

function findLink(link: ChainLink, name: string): ChainLink | null {
  if (link.species.name === name) return link;
  for (const next of link.evolves_to) {
    const found = findLink(next, name);
    if (found) return found;
  }
  return null;
}

/**
 * What it evolves into on reaching this level, if anything: a level-up
 * evolution whose only conditions are a level (and a gender). Evolutions by
 * friendship, items, trading, time of day… need parts of the game that don't
 * exist yet, so they don't happen.
 */
export function evolutionAt(chain: ChainLink, speciesName: string, level: number, gender: OwnedCreature["gender"]): NamedRef | null {
  const link = findLink(chain, speciesName);
  if (!link) return null;
  for (const next of link.evolves_to) {
    for (const d of next.evolution_details) {
      if (d.trigger.name !== "level-up" || d.min_level === null || level < d.min_level) continue;
      if (d.gender !== null && d.gender !== (gender === "female" ? 1 : gender === "male" ? 2 : 0)) continue;
      const others =
        d.item ?? d.held_item ?? d.known_move ?? d.known_move_type ?? d.location ?? d.min_happiness ?? d.min_beauty ?? d.min_affection ?? d.party_species ?? d.party_type ?? d.relative_physical_stats ?? d.trade_species;
      if (others !== null || d.needs_overworld_rain || d.turn_upside_down || d.time_of_day) continue;
      return next.species;
    }
  }
  return null;
}

/* ---------- Catching (Gen IX) ---------- */

export interface CatchInput {
  maxHp: number;
  hp: number;
  /** The species' capture rate (PokeAPI `capture_rate`). */
  captureRate: number;
  level: number;
  status: Status | null;
  /** Poké Ball 1, Great Ball 1.5, Ultra Ball 2. */
  ball?: number;
  /** How many kinds you've caught, for critical captures. */
  caughtKinds?: number;
}

/** The modified catch rate X. */
export function catchValue(c: CatchInput): number {
  const m = Math.max(1, c.maxHp);
  const h = Math.max(1, Math.min(m, c.hp));
  const lowLevel = c.level <= 13 ? Math.max(1, (36 - 2 * c.level) / 10) : 1;
  const status = c.status === "slp" || c.status === "frz" ? 2.5 : c.status ? 1.5 : 1;
  return (((3 * m - 2 * h) * c.captureRate * (c.ball ?? 1)) / (3 * m)) * lowLevel * status;
}

/** The critical capture multiplier from the number of kinds caught. */
export function criticalMultiplier(caught: number): number {
  if (caught > 600) return 2.5;
  if (caught > 450) return 2;
  if (caught > 300) return 1.5;
  if (caught > 150) return 1;
  if (caught > 30) return 0.5;
  return 0;
}

export interface CatchResult {
  caught: boolean;
  /** How many times the ball shook (0–3; a critical capture shakes once). */
  shakes: number;
  critical: boolean;
}

export function throwBall(c: CatchInput, rng: Rng): CatchResult {
  const x = catchValue(c);
  const critical = Math.floor(rng() * 256) < Math.floor((Math.min(255, x) * criticalMultiplier(c.caughtKinds ?? 0)) / 6);
  if (x >= 255) return { caught: true, shakes: critical ? 1 : 3, critical };
  const y = Math.floor(65536 / (255 / x) ** (3 / 16));
  const checks = critical ? 1 : 4;
  for (let i = 0; i < checks; i++) {
    if (Math.floor(rng() * 65536) >= y) return { caught: false, shakes: Math.min(i, 3), critical };
  }
  return { caught: true, shakes: critical ? 1 : 3, critical };
}

/* ---------- Healing over time ---------- */

/** Seconds of running time in which a creature heals from nothing to full (HP and PP; the status goes once full). */
export const HEAL_FULL = 60 * 60;

export function healStep(max: number, now: number, elapsedSec: number): number {
  if (now >= max || elapsedSec <= 0) return Math.min(now, max);
  return Math.min(max, now + Math.ceil((max * elapsedSec) / HEAL_FULL));
}
