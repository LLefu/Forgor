import type { ChainLink, EvolutionDetail, NamedRef } from "../dex/format";
import { timeFits, type TimeOfDay } from "./time";
import type { OwnedCreature } from "./rules";
import type { Tally } from "./tally";

/**
 * When a creature evolves, from PokeAPI's evolution details (pure). Like the games:
 *
 * - Every game's way is listed; only the current ones count (`is_default` false = an older or other
 *   game's way: skipped).
 * - Forms: a detail with `required_pokemon_form` only works from that form (a regional form
 *   evolving into a species of its own); one without only from the species' default variety (so a
 *   regional form doesn't take the plain form's way). `evolved_pokemon_form` names the form it becomes.
 * - Regions: a detail with a `region` only works in a week with that region (game/regions.ts: an item
 *   evolution into a regional form there), and wins over the plain way there.
 * - Natures: a detail with `allowed_natures` only works for those (one species, two forms by nature).
 * - A chance fixed per creature (`condition_expression.percentage_chance`, the games' encryption
 *   constant: the rare 1-in-100 form): `roll` 0–99.
 *
 * Not yet: places (`location`), beauty, affection, rain, holding the device upside down, spinning.
 */

/** What an evolution may look at. Only `level`… `time` are always known; the rest are checked when given. */
export interface EvolveCheck {
  level: number;
  gender: OwnedCreature["gender"];
  friendship: number;
  /** Its moves' names and their types' names. */
  moves: string[];
  moveTypes: string[];
  /** The game's time of day now (game/time.ts), for day / night / dusk evolutions. */
  time: TimeOfDay;
  /** The real time (full-moon evolutions). */
  at?: Date;
  /** The item it holds (level-up evolutions while holding one, like a fang at night). */
  held?: string | null;
  /** Its own names (its variety's pokemon name and its form's name), and whether it's its species' default variety. Missing = the default. */
  form?: { names: string[]; isDefault: boolean };
  /** The ids of the week's regions (game/regions.ts). */
  regions?: readonly number[] | null;
  /** The other creatures in the team: their species' names and their types. */
  party?: { species: string[]; types: string[] };
  /** Its Attack and Defense now (relative-stat evolutions). */
  stats?: { attack: number; defense: number };
  /** Its running counts: steps, damage, recoil, moves used, creatures beaten. */
  tally?: Tally | null;
  /** Coins in the bag (999 for the coin-collecting evolution). */
  coins?: number;
  /** The level-up came from a duel with another player. */
  multiplayer?: boolean;
  /** The level-up came from a battle. */
  inBattle?: boolean;
  /** 0–99, fixed per creature (`rollOf`). */
  roll?: number;
  /** Its nature's name (evolutions that split by nature into two forms). */
  nature?: string;
}

/** An evolution that happens: into this species (and `form`), using up a held item or coins. */
export interface Evolution extends NamedRef {
  /** The variety's pokemon name or pokemon-form name it becomes; null = the species' default. */
  form: string | null;
  usedItem?: string;
  coins?: number;
  trigger: string;
}

/** The coins the coin-collecting evolution needs (the games' 999 coins). */
export const EVOLVE_COINS = 999;

/** A creature's fixed roll, 0–99 (the games' encryption constant % 100), from its id. */
export function rollOf(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return h % 100;
}

const idOfUrl = (url: string) => Number(url.match(/\/(\d+)\/?$/)?.[1] ?? NaN);
const genderNumber = (g: OwnedCreature["gender"]) => (g === "female" ? 1 : g === "male" ? 2 : 0);

export function findLink(link: ChainLink, name: string): ChainLink | null {
  if (link.species.name === name) return link;
  for (const next of link.evolves_to) {
    const found = findLink(next, name);
    if (found) return found;
  }
  return null;
}

/** Whether a creature with this roll gets this detail's share of a fixed-chance split (its siblings with a chance share 0–99 in order). */
function chanceFits(d: EvolutionDetail, siblings: EvolutionDetail[], roll: number): boolean {
  const own = d.condition_expression?.percentage_chance;
  if (own === null || own === undefined) return true;
  const shares = siblings.filter((s) => typeof s.condition_expression?.percentage_chance === "number").sort((a, b) => a.condition_expression!.percentage_chance! - b.condition_expression!.percentage_chance!);
  let start = 0;
  for (const s of shares) {
    const p = s.condition_expression!.percentage_chance!;
    if (s === d) return roll >= start && roll < start + p;
    start += p;
  }
  return false;
}

/**
 * The checks every trigger shares; -1 = doesn't fit, else how well it fits (a region's own way
 * beats a form's own way beats the plain one).
 */
function score(d: EvolutionDetail, siblings: EvolutionDetail[], c: EvolveCheck): number {
  if (d.is_default === false) return -1;
  if (d.region && !c.regions?.includes(idOfUrl(d.region.url))) return -1;
  const own = c.form ?? { names: [], isDefault: true };
  if (d.required_pokemon_form) {
    if (!own.names.includes(d.required_pokemon_form.name)) return -1;
  } else if (!own.isDefault) return -1;
  if (d.gender !== null && d.gender !== genderNumber(c.gender)) return -1;
  if (!timeFits(d.time_of_day, c.time, c.at)) return -1;
  if (d.known_move && !c.moves.includes(d.known_move.name)) return -1;
  if (d.known_move_type && !c.moveTypes.includes(d.known_move_type.name)) return -1;
  if (d.party_species && !c.party?.species.includes(d.party_species.name)) return -1;
  if (d.party_type && !c.party?.types.includes(d.party_type.name)) return -1;
  if (d.relative_physical_stats !== null) {
    if (!c.stats) return -1;
    if (Math.sign(c.stats.attack - c.stats.defense) !== Math.sign(d.relative_physical_stats)) return -1;
  }
  if (d.min_steps && (c.tally?.steps ?? 0) < d.min_steps) return -1;
  if (d.needs_multiplayer && !c.multiplayer) return -1;
  if (!chanceFits(d, siblings, c.roll ?? 0)) return -1;
  if (d.allowed_natures?.length && !d.allowed_natures.some((n) => n.name === c.nature)) return -1;
  // Things the game has no part for yet.
  if (d.min_beauty !== null || d.min_affection !== null || d.needs_overworld_rain || d.turn_upside_down) return -1;
  return (d.region ? 4 : 0) + (d.required_pokemon_form ? 2 : 0);
}

/** The best fitting way out of `speciesName` among details `accept` takes. */
function best(chain: ChainLink, speciesName: string, c: EvolveCheck, accept: (d: EvolutionDetail) => Omit<Evolution, keyof NamedRef | "form" | "trigger"> | null): Evolution | null {
  const link = findLink(chain, speciesName);
  if (!link) return null;
  let found: { e: Evolution; s: number } | null = null;
  // A fixed chance is split among all ways out (into two forms of one species, or two species).
  const all = link.evolves_to.flatMap((n) => n.evolution_details);
  for (const next of link.evolves_to) {
    for (const d of next.evolution_details) {
      const s = score(d, all, c);
      if (s < 0 || (found && s <= found.s)) continue;
      const extra = accept(d);
      if (!extra) continue;
      found = { e: { ...next.species, form: d.evolved_pokemon_form?.name ?? null, trigger: d.trigger.name, ...extra }, s };
    }
  }
  return found?.e ?? null;
}

/** Ways that happen on levelling up (PokeAPI triggers). */
const LEVEL_TRIGGERS = new Set(["level-up", "in-battle-level-up", "use-move", "agile-style-move", "strong-style-move", "recoil-damage", "three-defeated-bisharp", "gimmighoul-coins"]);

/**
 * What it evolves into on levelling up, if anything: a level, friendship, gender, the time of day (the
 * real full moon too), a known move or move type, a held item (used up), someone in the team of a
 * species or type, Attack against Defense, steps, a duel's level-up (`needs_multiplayer`), a level-up
 * in battle, and the counted ways (a move used N times, recoil taken, three of its kind beaten, 999
 * coins). A plain level-up way needs at least one of those conditions.
 */
export function evolutionAt(chain: ChainLink, speciesName: string, c: EvolveCheck): Evolution | null {
  const t = c.tally;
  return best(chain, speciesName, c, (d) => {
    const trigger = d.trigger.name;
    if (!LEVEL_TRIGGERS.has(trigger)) return null;
    if (d.item || d.trade_species) return null;
    if (d.location && trigger === "level-up") return null;
    if (d.held_item && d.held_item.name !== (c.held ?? null)) return null;
    if (d.min_level !== null && c.level < d.min_level) return null;
    if (d.min_happiness !== null && c.friendship < d.min_happiness) return null;
    const extra = d.held_item ? { usedItem: d.held_item.name } : {};
    switch (trigger) {
      case "in-battle-level-up":
        return c.inBattle ? extra : null;
      case "use-move":
      case "agile-style-move":
      case "strong-style-move":
        return d.used_move && (t?.moves?.[d.used_move.name] ?? 0) >= (d.min_move_count ?? 1) ? extra : null;
      case "recoil-damage":
        return (t?.recoil ?? 0) >= (d.min_damage_taken ?? 1) ? extra : null;
      case "three-defeated-bisharp":
        return (t?.defeated?.[speciesName] ?? 0) >= 3 ? extra : null;
      case "gimmighoul-coins":
        return (c.coins ?? 0) >= EVOLVE_COINS ? { ...extra, coins: EVOLVE_COINS } : null;
    }
    const some =
      d.min_level !== null ||
      d.min_happiness !== null ||
      !!d.held_item ||
      !!d.known_move ||
      !!d.known_move_type ||
      !!d.party_species ||
      !!d.party_type ||
      d.relative_physical_stats !== null ||
      !!d.min_steps ||
      !!d.needs_multiplayer;
    return some ? extra : null;
  });
}

/**
 * What it evolves into right after a battle (still standing): three critical hits in that battle
 * (`crits`), or enough damage taken without fainting (its tally, counted across battles; the place
 * the games add is left out).
 */
export function battleEvolution(chain: ChainLink, speciesName: string, c: EvolveCheck, crits: number): Evolution | null {
  return best(chain, speciesName, c, (d) => {
    if (d.trigger.name === "three-critical-hits") return crits >= 3 ? {} : null;
    if (d.trigger.name === "take-damage") return (c.tally?.damage ?? 0) >= (d.min_damage_taken ?? 1) ? {} : null;
    return null;
  });
}

/**
 * What it evolves into by being traded, if anything (PokeAPI trigger `trade`): plain trade
 * evolutions, and those for one particular partner (`trade_species`: the creature it was traded for)
 * and those while holding an item (used up). An Everstone keeps it from evolving.
 */
export function tradeEvolution(
  chain: ChainLink,
  speciesName: string,
  partner: string | null,
  held: string | null = null,
  c: Partial<EvolveCheck> = {},
): Evolution | null {
  if (held === "everstone") return null;
  const check: EvolveCheck = { level: 1, gender: null, friendship: 0, moves: [], moveTypes: [], time: "day", ...c, held };
  return best(chain, speciesName, { ...check, gender: c.gender ?? null }, (d) => {
    if (d.trigger.name !== "trade") return null;
    if (d.held_item && d.held_item.name !== held) return null;
    if (d.trade_species && d.trade_species.name !== partner) return null;
    return d.held_item ? { usedItem: d.held_item.name } : {};
  });
}

/**
 * What using this item on it evolves it into, if anything (PokeAPI trigger `use-item`, like the
 * games' stones), when the evolution's other conditions (gender, time of day, form, region) fit.
 */
export function itemEvolution(chain: ChainLink, speciesName: string, item: string, c: Pick<EvolveCheck, "gender" | "time"> & Partial<EvolveCheck>): Evolution | null {
  const check: EvolveCheck = { level: 1, friendship: 0, moves: [], moveTypes: [], ...c };
  return best(chain, speciesName, check, (d) => (d.trigger.name === "use-item" && d.item?.name === item && !d.location ? {} : null));
}

/** The species that appears next to it when it evolves (trigger `shed`: a second creature from the shell), if any. */
export function shedSpecies(chain: ChainLink, speciesName: string): NamedRef | null {
  const link = findLink(chain, speciesName);
  return link?.evolves_to.find((n) => n.evolution_details.some((d) => d.trigger.name === "shed" && d.is_default !== false))?.species ?? null;
}

/**
 * The form a creature of `species` (in `pokemonName`, its variety) had before it evolved, going back
 * one step: the evolution's `required_pokemon_form` when it became this form by one, else null (the
 * default). Breeding walks this back to the first stage (an egg from a regional-only evolution hatches in that regional form).
 */
export function formBefore(chain: ChainLink, species: string, pokemonName: string, isDefault: boolean): string | null {
  const into = (link: ChainLink): ChainLink | null => (link.evolves_to.some((n) => n.species.name === species) ? link : link.evolves_to.map(into).find(Boolean) ?? null);
  const parent = into(chain);
  const next = parent?.evolves_to.find((n) => n.species.name === species);
  if (!next) return null;
  const ways = next.evolution_details.filter((d) => d.is_default !== false);
  // The way into this very form; with the default variety also the ways that name no form.
  const mine = ways.filter((d) => (d.evolved_pokemon_form ? d.evolved_pokemon_form.name === pokemonName : isDefault));
  const required = mine.find((d) => d.required_pokemon_form && !d.region)?.required_pokemon_form ?? (mine.length && mine.every((d) => d.required_pokemon_form) ? mine[0].required_pokemon_form : null);
  return required?.name ?? null;
}
