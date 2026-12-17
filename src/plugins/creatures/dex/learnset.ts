// Which game a crinkle's moves come from. PokeAPI lists every game's moves
// (one version group per game), spin-offs included, so "the last group it lists"
// was often a spin-off. Moves come from one main-series game per crinkle instead,
// newest first, by the version group's id (your API uses PokeAPI's numbers).
//
// No imports at runtime: scripts/creatures-dex.mjs runs the dex files in Node.

import type { NamedRef, Pokemon } from "./format.ts";

/** Main-series games, newest first, by PokeAPI version-group id; spin-offs left out. */
export const MAIN_GROUPS: readonly number[] = [25, 20, 23, 18, 17, 16, 15, 14, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
/** A game's downloadable content counts as that game (version-group id → its base game's id). */
export const DLC_OF: Readonly<Record<number, number>> = { 21: 20, 22: 20, 26: 25, 27: 25 };

export type LearnMethod = "level-up" | "egg";

/** A version group as one key: the base game's id for a known one, else its name. */
export function groupKey(group: NamedRef): string {
  const id = Number(/\/(\d+)\/?$/.exec(group.url.split("?")[0])?.[1]);
  if (!Number.isInteger(id)) return `name:${group.name}`;
  const base = DLC_OF[id] ?? id;
  return MAIN_GROUPS.includes(base) ? `main:${base}` : `name:${group.name}`;
}

const rank = (key: string) => (key.startsWith("main:") ? MAIN_GROUPS.indexOf(Number(key.slice(5))) : -1);

/** The groups (keys) it learns moves in by that method, in the order the API lists them. */
export function groupsOf(pokemon: Pick<Pokemon, "moves">, method: LearnMethod): string[] {
  const keys = new Set<string>();
  for (const m of pokemon.moves) for (const d of m.version_group_details) if (d.move_learn_method.name === method) keys.add(groupKey(d.version_group));
  return [...keys];
}

/** How many games it learns moves by levelling up in (the Dex names the one it picked when there are several). */
export const levelUpGroupCount = (pokemon: Pick<Pokemon, "moves">) => groupsOf(pokemon, "level-up").length;

/** Whether it learns moves by that method in any main-series game. */
export const hasMainGame = (pokemon: Pick<Pokemon, "moves">, method: LearnMethod) => groupsOf(pokemon, method).some((k) => rank(k) >= 0);

/**
 * The one group its moves by that method come from: the newest main-series game that has any,
 * else (an API with other ids) the last group listed. Null = none.
 */
export function chosenGroup(pokemon: Pick<Pokemon, "moves">, method: LearnMethod): string | null {
  const keys = groupsOf(pokemon, method);
  const main = keys.filter((k) => rank(k) >= 0).sort((a, b) => rank(a) - rank(b));
  return main[0] ?? keys.at(-1) ?? null;
}

export interface LearnRow {
  move: NamedRef;
  level: number;
  /** The version group, as the API names it (the Dex shows it). */
  group: NamedRef;
}

/** Its moves by that method from the chosen group, every row (a move may come at two levels), in the API's order. */
export function learnRows(pokemon: Pick<Pokemon, "moves">, method: LearnMethod): LearnRow[] {
  const key = chosenGroup(pokemon, method);
  if (key === null) return [];
  const rows: LearnRow[] = [];
  for (const m of pokemon.moves) {
    for (const d of m.version_group_details) {
      if (d.move_learn_method.name !== method || groupKey(d.version_group) !== key) continue;
      rows.push({ move: m.move, level: d.level_learned_at, group: d.version_group });
    }
  }
  return rows;
}

/**
 * A form whose moves are only in spin-offs (or that lists none) borrows its species' default
 * variety's main-series moves: those rows are added to its list (moves it doesn't list get an entry,
 * so their links can be followed). `fallback` is the default variety; null = keep it as it is.
 */
export function borrowMoves(pokemon: Pokemon, fallback: Pokemon | null): Pokemon {
  if (!fallback || fallback.id === pokemon.id) return pokemon;
  const methods = (["level-up", "egg"] as const).filter((m) => hasMainGame(fallback, m));
  if (!methods.length) return pokemon;
  const moves = pokemon.moves.map((m) => ({ ...m, version_group_details: [...m.version_group_details] }));
  const byName = new Map(moves.map((m) => [m.move.name, m]));
  for (const method of methods) {
    const key = chosenGroup(fallback, method);
    for (const m of fallback.moves) {
      const rows = m.version_group_details.filter((d) => d.move_learn_method.name === method && groupKey(d.version_group) === key);
      if (!rows.length) continue;
      let entry = byName.get(m.move.name);
      if (!entry) {
        entry = { move: m.move, version_group_details: [] };
        moves.push(entry);
        byName.set(m.move.name, entry);
      }
      entry.version_group_details.push(...rows);
    }
  }
  return { ...pokemon, moves };
}

/** Whether a crinkle should borrow its default variety's moves: a form with no main-series moves at all. */
export const needsBorrowing = (pokemon: Pokemon) => !pokemon.is_default && !hasMainGame(pokemon, "level-up") && !hasMainGame(pokemon, "egg");
