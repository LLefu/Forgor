import type { EvolutionDetail, Generation, NamedRef, Pokemon } from "./dex/format";
import { english, title, useResource } from "./shared";

/** Reading a species' data for the Dex (shared by its panels and hover cards). */

export const genTitle = (g: Generation) => english(g.names)?.name ?? title(g.name);

export const STAT_LABEL: Record<string, string> = { hp: "HP", attack: "Attack", defense: "Defense", "special-attack": "Sp. Atk", "special-defense": "Sp. Def", speed: "Speed" };

export function howItEvolves(d: EvolutionDetail) {
  const parts: string[] = [];
  if (d.min_level !== null) parts.push(`Level ${d.min_level}`);
  if (d.item) parts.push(`Use ${title(d.item.name)}`);
  if (d.held_item) parts.push(`Holding ${title(d.held_item.name)}`);
  if (d.min_happiness !== null) parts.push(`Happiness ${d.min_happiness}`);
  if (d.known_move) parts.push(`Knows ${title(d.known_move.name)}`);
  if (d.time_of_day) parts.push(`During the ${d.time_of_day} (${d.time_of_day === "night" ? "16:30–8:45" : d.time_of_day === "dusk" ? "15:30–16:30" : "8:45–15:30"})`);
  if (d.trigger.name === "trade") parts.push("Trade");
  return parts.join(", ") || title(d.trigger.name);
}

/** How hard each attacking type hits this creature, from its types' `*_from` lists: [multiplier, type names], strongest first. */
export function useDamageTaken(mon: Pokemon) {
  const first = useResource("type", mon.types[0]?.type);
  const second = useResource("type", mon.types[1]?.type);
  const types = [first.data, second.data].filter((t) => !!t);
  const error = first.error ?? second.error;
  const multipliers = new Map<string, number>();
  for (const t of types) {
    const r = t.damage_relations;
    const apply = (list: NamedRef[], f: number) => list.forEach((o) => multipliers.set(o.name, (multipliers.get(o.name) ?? 1) * f));
    apply(r.double_damage_from, 2);
    apply(r.half_damage_from, 0.5);
    apply(r.no_damage_from, 0);
  }
  const groups = [4, 2, 0.5, 0.25, 0].map((m) => [m, [...multipliers].filter(([, v]) => v === m).map(([n]) => n)] as const).filter(([, l]) => l.length);
  return { groups, error, loading: !error && types.length < mon.types.length };
}

/** "0.5×" rather than "½×": easier to read (the user's ask). */
export const multiplierLabel = (m: number) => `${m}×`;

/** Moves learned by levelling up, in the newest version group the API lists. */
export function levelMoves(mon: Pokemon) {
  const groups = [...new Set(mon.moves.flatMap((m) => m.version_group_details.filter((d) => d.move_learn_method.name === "level-up").map((d) => d.version_group.name)))];
  const group = groups.at(-1);
  const rows = mon.moves
    .flatMap((m) => m.version_group_details.filter((d) => d.move_learn_method.name === "level-up" && d.version_group.name === group).map((d) => ({ move: m.move, level: d.level_learned_at })))
    .sort((a, b) => a.level - b.level || a.move.name.localeCompare(b.move.name));
  const other = mon.moves.length - new Set(rows.map((r) => r.move.name)).size;
  return { rows, other, group: group && groups.length > 1 ? group : null };
}
