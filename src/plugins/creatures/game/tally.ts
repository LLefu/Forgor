/**
 * A creature's running counts for the evolutions that count something (pure): steps (running time
 * while it leads the team), damage taken and recoil taken without fainting, how often it used each
 * move, and how many of each species it beat. Saved with the creature (`tally`, schema v24), one
 * small JSON object; only what's above zero is kept.
 *
 * A battle collects its own (`BattleTally`, from Showdown's log as the turns are played: battle/engine.ts)
 * and adds it once, at the end (`addBattle`).
 */

import type { CreatureTally as Tally } from "@/data/creatures";

export type { Tally };

/** What one battle counted for one creature. */
export interface BattleTally {
  crits: number;
  damage: number;
  recoil: number;
  fainted: boolean;
  moves: Record<string, number>;
  defeated: string[];
}

/** Running time per step (the games' steps, while it leads the team and Forgor is in use). */
export const SECONDS_PER_STEP = 3;
/** No count runs past this (a save stays small). */
const MAX = 1_000_000;

export const emptyBattleTally = (): BattleTally => ({ crits: 0, damage: 0, recoil: 0, fainted: false, moves: {}, defeated: [] });

const capped = (n: number) => Math.max(0, Math.min(MAX, Math.round(n)));

function clean(t: Tally): Tally | null {
  const out: Tally = {};
  if (t.steps) out.steps = capped(t.steps);
  if (t.damage) out.damage = capped(t.damage);
  if (t.recoil) out.recoil = capped(t.recoil);
  const moves = Object.entries(t.moves ?? {}).filter(([, n]) => n > 0);
  if (moves.length) out.moves = Object.fromEntries(moves.map(([k, n]) => [k, capped(n)]));
  const defeated = Object.entries(t.defeated ?? {}).filter(([, n]) => n > 0);
  if (defeated.length) out.defeated = Object.fromEntries(defeated.map(([k, n]) => [k, capped(n)]));
  return Object.keys(out).length ? out : null;
}

/** A battle's counts added to the creature's: fainting starts damage and recoil again. */
export function addBattle(t: Tally | null | undefined, b: BattleTally): Tally | null {
  const moves = { ...(t?.moves ?? {}) };
  for (const [m, n] of Object.entries(b.moves)) moves[m] = (moves[m] ?? 0) + n;
  const defeated = { ...(t?.defeated ?? {}) };
  for (const s of b.defeated) defeated[s] = (defeated[s] ?? 0) + 1;
  return clean({
    steps: t?.steps,
    damage: b.fainted ? 0 : (t?.damage ?? 0) + b.damage,
    recoil: b.fainted ? 0 : (t?.recoil ?? 0) + b.recoil,
    moves,
    defeated,
  });
}

/** Steps added (running time while leading the team). */
export const addSteps = (t: Tally | null | undefined, seconds: number): Tally | null => clean({ ...(t ?? {}), steps: (t?.steps ?? 0) + seconds / SECONDS_PER_STEP });

/** A tally read from the save (or another player): only numbers, only known keys. */
export function readTally(v: unknown): Tally | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  const map = (x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as Record<string, unknown>).filter(([k]) => /^[a-z0-9-]{1,60}$/.test(k)).slice(0, 200).map(([k, n]) => [k, num(n)]))
      : {};
  return clean({ steps: num(o.steps), damage: num(o.damage), recoil: num(o.recoil), moves: map(o.moves), defeated: map(o.defeated) });
}
