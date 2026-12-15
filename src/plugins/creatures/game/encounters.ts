import type { ChainLink, Species } from "../dex/format";
import { MAX_LEVEL, randomInt, type Rng } from "./rules";

/**
 * Wild encounters (pure rules; the meter runs in state/encounters.ts).
 *
 * When: one per full hour Forgor runs, counted in the background too, never
 * while the Mac sleeps or its screen is locked. The hour adds up across
 * sleeps and restarts. Up to `MAX_WAITING` wait for you; while that many wait
 * the meter stops.
 *
 * Which creature (PokéRogue's way, without a location): first a rarity tier is
 * rolled, then a creature of that tier is picked. A creature's tier comes from
 * PokeAPI's own fields: its `capture_rate` (easy to catch = common), one tier
 * rarer per evolution stage, legendaries and mythicals never wild. Evolved
 * creatures only show up at the level they evolve at.
 */

export const ENCOUNTER_EVERY = 60 * 60; // seconds of running time
export const MAX_WAITING = 8;
/** A longer gap between two counts means the computer slept: that time isn't counted. */
export const MAX_TICK_GAP = 150;

export interface Meter {
  /** Running time towards the next encounter, in seconds. */
  seconds: number;
  /** Encounters waiting (not yet opened). */
  waiting: number;
}

/** Adds the time since the last count. Not while locked, asleep (a long gap) or full. */
export function advance(m: Meter, elapsedSec: number, locked: boolean): Meter {
  if (locked || !(elapsedSec > 0) || elapsedSec > MAX_TICK_GAP || m.waiting >= MAX_WAITING) return m;
  let seconds = m.seconds + elapsedSec;
  let waiting = m.waiting;
  while (seconds >= ENCOUNTER_EVERY && waiting < MAX_WAITING) {
    seconds -= ENCOUNTER_EVERY;
    waiting++;
  }
  return { seconds: waiting >= MAX_WAITING ? 0 : seconds, waiting };
}

export const TIERS = ["common", "uncommon", "rare", "super-rare", "ultra-rare"] as const;
export type Tier = (typeof TIERS)[number];
/** PokéRogue's wild odds per tier, in percent. */
export const TIER_ODDS: Record<Tier, number> = { common: 69.53, uncommon: 24.22, rare: 5.08, "super-rare": 0.98, "ultra-rare": 0.19 };

export function rollTier(rng: Rng): Tier {
  const total = TIERS.reduce((n, t) => n + TIER_ODDS[t], 0);
  let r = rng() * total;
  for (const t of TIERS) {
    r -= TIER_ODDS[t];
    if (r < 0) return t;
  }
  return "common";
}

/** The tier its catch rate alone gives (the games' 255 = easiest, 3 = hardest). */
export function catchRateTier(captureRate: number): number {
  if (captureRate >= 190) return 0;
  if (captureRate >= 120) return 1;
  if (captureRate >= 45) return 2;
  if (captureRate > 3) return 3;
  return 4;
}

/** 0 = not evolved, 1 = evolved once, 2 = twice or more. */
export type Stage = 0 | 1 | 2;

/** Its tier in the wild; null = never wild. */
export function tierOf(species: Pick<Species, "capture_rate" | "is_legendary" | "is_mythical">, stage: Stage): Tier | null {
  if (species.is_legendary || species.is_mythical) return null;
  return TIERS[Math.min(TIERS.length - 1, catchRateTier(species.capture_rate) + stage)];
}

/** Without a level in its evolution (an item, trading…): the level it may show up from. */
export const DEFAULT_EVOLVED_LEVEL: Record<Exclude<Stage, 0>, number> = { 1: 25, 2: 40 };

/** Whether an evolved creature may appear at this level: from the level it evolves at. */
export function canAppearAt(stage: Stage, evolvesAt: number | null, level: number): boolean {
  if (stage === 0) return true;
  return level >= (evolvesAt ?? DEFAULT_EVOLVED_LEVEL[stage]);
}

/** The level it evolves into this species at (the lowest of its ways with one), from its chain. */
export function evolvesAtLevel(chain: ChainLink, speciesName: string): number | null {
  const find = (link: ChainLink): ChainLink | null => {
    if (link.species.name === speciesName) return link;
    for (const next of link.evolves_to) {
      const hit = find(next);
      if (hit) return hit;
    }
    return null;
  };
  const levels = (find(chain)?.evolution_details ?? []).map((d) => d.min_level).filter((l): l is number => l !== null);
  return levels.length ? Math.min(...levels) : null;
}

/** Around your team's level: 3 below to 1 above its average. */
export function encounterLevel(teamLevels: number[], rng: Rng): number {
  const avg = teamLevels.length ? teamLevels.reduce((a, b) => a + b, 0) / teamLevels.length : 5;
  return Math.max(2, Math.min(MAX_LEVEL, Math.round(avg) + randomInt(rng, -3, 1)));
}
