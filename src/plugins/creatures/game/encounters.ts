import type { ChainLink, Species } from "../dex/format";
import { MAX_LEVEL, randomInt, type Rng } from "./rules";

/**
 * Wild encounters (pure rules; the schedule runs in encounterState.ts).
 *
 * When (the user's design, Dec 2026): drops of `DROP_SIZE` at fixed times on workdays (Monday to
 * Friday, the Mac's local time, `DROP_TIMES`). They always arrive: drops that passed while Forgor
 * was closed are handed out when it next runs. Up to `MAX_WAITING` wait for you; past that a drop
 * is lost.
 *
 * Which creature (PokéRogue's way, without a location): first a rarity tier is
 * rolled, then a creature of that tier is picked. A creature's tier comes from
 * PokeAPI's own fields: its `capture_rate` (easy to catch = common), one tier
 * rarer per evolution stage, legendaries and mythicals never wild. Evolved
 * creatures only show up at the level they evolve at.
 */

/** The times of day a drop arrives, [hour, minute]. */
export const DROP_TIMES: readonly (readonly [number, number])[] = [
  [8, 45],
  [12, 0],
  [16, 30],
];
export const DROP_SIZE = 5;
export const MAX_WAITING = 15;
/** Monday to Friday (`Date.getDay()`). */
const WORKDAYS = new Set([1, 2, 3, 4, 5]);
/** Never looks further back than this for missed drops (more could never fit in `MAX_WAITING` anyway). */
const LOOK_BACK_DAYS = 14;
/** A longer gap between two counts means the computer slept: healing and friendship don't count that time. */
export const MAX_TICK_GAP = 150;

export interface Schedule {
  /** Up to when drops have been handed out (an ISO time); null = never (a new or pre-drop save). */
  checkedTo: string | null;
  /** Encounters waiting (not yet opened). */
  waiting: number;
}

/** The drop times after `from` up to and including `to`, oldest first. */
export function dropsBetween(from: Date, to: Date): Date[] {
  const out: Date[] = [];
  if (!(to > from)) return out;
  const start = new Date(Math.max(from.getTime(), to.getTime() - LOOK_BACK_DAYS * 86_400_000));
  const day = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  for (; day <= to; day.setDate(day.getDate() + 1)) {
    if (!WORKDAYS.has(day.getDay())) continue;
    for (const [h, m] of DROP_TIMES) {
      const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
      if (at > from && at <= to) out.push(at);
    }
  }
  return out;
}

/**
 * Hands out the drops that came since the last check. A save without a last check starts now
 * (nothing back-dated). Returns the new schedule and how many drops arrived.
 */
export function collectDrops(s: Schedule, now: Date): { schedule: Schedule; drops: number } {
  const from = s.checkedTo ? new Date(s.checkedTo) : null;
  const drops = from && !Number.isNaN(from.getTime()) ? dropsBetween(from, now).length : 0;
  return { schedule: { checkedTo: now.toISOString(), waiting: Math.min(MAX_WAITING, s.waiting + drops * DROP_SIZE) }, drops };
}

/* ---------- Streak and hidden abilities ---------- */

/**
 * The streak: +1 for each wild creature beaten or caught, back to 0 when you let one go or run
 * away; a lost battle changes nothing (the user's rules, Dec 2026). Like the games' SOS chains,
 * a longer streak gives a wild creature a chance of its hidden ability, with the steps stretched
 * to the drops: 15 a day, so a step per full day of encounters.
 */
export const HIDDEN_STEPS: readonly (readonly [number, number])[] = [
  [45, 0.15],
  [30, 0.1],
  [15, 0.05],
];
export const hiddenChance = (streak: number) => HIDDEN_STEPS.find(([from]) => streak >= from)?.[1] ?? 0;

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
