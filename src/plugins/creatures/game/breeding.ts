// Breeding, the main games' way (Gen VI–IX rules), without the network or the save: which two
// crinkle can have an egg, what the egg becomes (species, IVs, nature, ability, moves, ball,
// gender, shiny) and how long it takes to hatch. Pure: the daycare (daycare.ts) reads the API and
// saves. Left out on purpose (the user's choice): the "get along" chance (an egg always comes once
// the timer ends) and the egg-producing differences between trainers.

import { formBefore } from "./evolution";
import type { ChainLink, NamedRef, Pokemon, Species } from "../dex/format";
import { learnRows } from "../dex/learnset";
import { type OwnedCreature, type Rng, MAX_IV, MAX_MOVES, SHINY_ODDS, STAT_NAMES, type StatName, cryptoRng, genderFor, levelUpMoves, movesAtLevel, pick, randomInt } from "./rules";
import { A_NAME_START } from "../name";

/** PokeAPI's egg groups: Ditto's (breeds with nearly anything) and "Undiscovered" (never breeds). */
export const DITTO_GROUP = "ditto";
export const UNDISCOVERED_GROUP = "no-eggs";
/** The daycare's egg timer: wall-clock time, also while Forgor is closed (the user's choice). */
export const DAYCARE_TIME = 4 * 3600_000;
/** An egg cycle in minutes of running time in the team (the games count 257 steps; Forgor has no steps). */
export const MINUTES_PER_CYCLE = 6;
/** Abilities that hatch eggs in the team twice as fast. */
export const FAST_HATCH = ["flame-body", "magma-armor", "steam-engine"];
/** Items that make a parent pass something on. */
export const EVERSTONE = "everstone";
export const DESTINY_KNOT = "destiny-knot";
export const POWER_ITEMS: Record<string, StatName> = {
  "power-weight": "hp",
  "power-bracer": "attack",
  "power-belt": "defense",
  "power-lens": "special-attack",
  "power-band": "special-defense",
  "power-anklet": "speed",
};
/** How much likelier a shiny egg is with a parent from another trainer (the games' Masuda method: 6×, Gen V+). */
export const MASUDA_FACTOR = 6;
/** Chance an egg is in the hidden ability's slot when the mother (or the parent with Ditto) is (Gen VI+). */
export const HIDDEN_PASS = 0.6;
/** Chance an egg gets the same normal ability slot as the mother (else the other one). */
export const SAME_SLOT = 0.8;

export interface BreedParent {
  creature: Pick<OwnedCreature, "id" | "gender" | "ivs" | "nature" | "ability" | "hiddenAbility" | "heldItem" | "ball" | "moves" | "trainer" | "speciesId" | "egg"> & Partial<Pick<OwnedCreature, "pokemonId">>;
  species: Pick<Species, "id" | "name" | "egg_groups">;
  /** Its variety's abilities, with their slots (to tell which slot its ability is in). */
  abilities: Pokemon["abilities"];
}

const groups = (p: BreedParent) => p.species.egg_groups.map((g) => g.name);
export const isDitto = (p: BreedParent) => groups(p).includes(DITTO_GROUP);

/**
 * Why these two can't have an egg (the games' "They don't seem to like each other" cases), or null
 * when they can: no eggs, no Undiscovered, not two Dittos, a Ditto with anything else, otherwise a
 * female and a male sharing an egg group.
 */
export function breedingRefusal(a: BreedParent, b: BreedParent): string | null {
  if (a.creature.egg || b.creature.egg) return "Eggs can't have eggs.";
  if (groups(a).includes(UNDISCOVERED_GROUP) || groups(b).includes(UNDISCOVERED_GROUP)) return "One of them can't have eggs at all.";
  if (isDitto(a) && isDitto(b)) return "Two of that kind can't have an egg together.";
  if (isDitto(a) || isDitto(b)) return null;
  if (!a.creature.gender || !b.creature.gender) return `${A_NAME_START} without a gender only has eggs with a Ditto-like partner.`;
  if (a.creature.gender === b.creature.gender) return "They need to be a female and a male.";
  if (!groups(a).some((g) => groups(b).includes(g))) return "They're not in the same egg group.";
  return null;
}

/**
 * The parent the egg takes after (species, ability, ball): the female, or the one that isn't the
 * Ditto (a male or genderless one passes them on with a Ditto, Gen VI+).
 */
export function roles(a: BreedParent, b: BreedParent): { mother: BreedParent; father: BreedParent } {
  if (isDitto(a)) return { mother: b, father: a };
  if (isDitto(b)) return { mother: a, father: b };
  return a.creature.gender === "female" ? { mother: a, father: b } : { mother: b, father: a };
}

/** The path from the chain's first species down to `name` ([] when it isn't in the chain). */
export function chainPath(link: ChainLink, name: string): ChainLink[] {
  if (link.species.name === name) return [link];
  for (const next of link.evolves_to) {
    const p = chainPath(next, name);
    if (p.length) return [link, ...p];
  }
  return [];
}

/**
 * The egg's species: the first of the mother's evolution line. A baby (`is_baby`) that needs an
 * incense only hatches when a parent holds that item (`baby_trigger_item`); otherwise the egg is
 * the stage after it, like the games.
 */
export function eggSpecies(chain: { chain: ChainLink; baby_trigger_item: NamedRef | null }, motherSpecies: string, held: (string | null)[]): NamedRef {
  const path = chainPath(chain.chain, motherSpecies);
  if (!path.length) return chain.chain.species;
  const [first, second] = path;
  if (first.is_baby && chain.baby_trigger_item && second && !held.includes(chain.baby_trigger_item.name)) return second.species;
  return first.species;
}

/**
 * The form the egg hatches in (the games' regional forms: a regional form's egg is in that form,
 * and so is the egg of a species only it evolves into): walked back from the parent's variety (`pokemon`, its pokemon
 * name) to the egg's species, one evolution at a time (`formBefore`). Null = the default.
 */
export function eggForm(chain: ChainLink, parentSpecies: string, pokemon: string, isDefault: boolean, eggSpecies: string): string | null {
  const path = chainPath(chain, parentSpecies);
  const at = path.findIndex((l) => l.species.name === eggSpecies);
  if (at < 0) return null;
  let name = pokemon;
  let plain = isDefault;
  for (let i = path.length - 1; i > at; i--) {
    const before = formBefore(chain, path[i].species.name, name, plain);
    const prev = path[i - 1].species.name;
    name = before ?? prev;
    plain = !before || before === prev;
  }
  return plain ? null : name;
}

/**
 * Which parent's form the egg takes: one holding an Everstone (Gen VIII), else the mother (or the
 * one that isn't a Ditto). A Ditto never passes its form.
 */
export function formParent(a: BreedParent, b: BreedParent): BreedParent {
  const { mother } = roles(a, b);
  const stone = [a, b].find((p) => p.creature.heldItem === "everstone" && !isDitto(p));
  return stone ?? mother;
}

/**
 * IVs: three stats (five with a Destiny Knot on either parent) from a random parent each, the rest
 * random. A Power item passes its stat from its holder first (both holding one: one of the two).
 */
export function inheritIvs(rng: Rng, mother: BreedParent, father: BreedParent): OwnedCreature["ivs"] {
  const knot = mother.creature.heldItem === DESTINY_KNOT || father.creature.heldItem === DESTINY_KNOT;
  const count = knot ? 5 : 3;
  const ivs = Object.fromEntries(STAT_NAMES.map((s) => [s, randomInt(rng, 0, MAX_IV)])) as OwnedCreature["ivs"];
  const chosen = new Set<StatName>();
  const powered = [mother, father].flatMap((p) => {
    const stat = p.creature.heldItem ? POWER_ITEMS[p.creature.heldItem] : undefined;
    return stat ? [{ p, stat }] : [];
  });
  if (powered.length) {
    const { p, stat } = pick(rng, powered);
    ivs[stat] = p.creature.ivs[stat];
    chosen.add(stat);
  }
  while (chosen.size < count) {
    const free = STAT_NAMES.filter((s) => !chosen.has(s));
    const stat = pick(rng, free);
    ivs[stat] = (rng() < 0.5 ? mother : father).creature.ivs[stat];
    chosen.add(stat);
  }
  return ivs;
}

/** The nature an Everstone passes on (both holding one: either), or null = a random one. */
export function inheritNature(rng: Rng, mother: BreedParent, father: BreedParent): string | null {
  const holders = [mother, father].filter((p) => p.creature.heldItem === EVERSTONE && p.creature.nature);
  return holders.length ? pick(rng, holders).creature.nature : null;
}

const normalAbilities = (abilities: Pokemon["abilities"]) =>
  abilities
    .filter((a) => !a.is_hidden && a.ability)
    .sort((a, b) => a.slot - b.slot)
    .map((a) => a.ability!.name);

/**
 * The egg's ability, from the mother (or the parent with Ditto): in the hidden slot 60 % of the
 * time when she is; otherwise her normal slot 80 % of the time, the other one 20 % (when the
 * species has two).
 */
export function inheritAbility(rng: Rng, mother: BreedParent, child: Pokemon["abilities"]): { ability: string; hidden: boolean } {
  const normal = normalAbilities(child);
  const hiddenOne = child.find((a) => a.is_hidden && a.ability)?.ability?.name;
  const fallback = normal[0] ?? hiddenOne ?? child.find((a) => a.ability)?.ability?.name ?? "";
  if (mother.creature.hiddenAbility && rng() < HIDDEN_PASS) return { ability: hiddenOne ?? fallback, hidden: true };
  if (normal.length < 2) return { ability: fallback, hidden: false };
  const mine = normalAbilities(mother.abilities).indexOf(mother.creature.ability);
  // Her hidden slot that didn't pass on: either normal one, half and half.
  const slot = mine < 0 ? (rng() < 0.5 ? 0 : 1) : rng() < SAME_SLOT ? Math.min(mine, normal.length - 1) : mine === 0 ? 1 : 0;
  return { ability: normal[slot], hidden: false };
}

/** Moves the egg can learn only by breeding (PokeAPI's `egg` learn method), from one main-series game: the newest that has any (dex/learnset.ts). */
export const eggMovesOf = (child: Pokemon) => [...new Set(learnRows(child, "egg").map((r) => r.move.name))];

/**
 * The egg's moves: what it knows at level 1, then its level-up moves both parents know, then its
 * egg moves either parent knows (Gen VIII+: from either); the newest four.
 */
export function inheritMoves(child: Pokemon, mother: BreedParent, father: BreedParent): string[] {
  const knows = (p: BreedParent, m: string) => p.creature.moves.some((x) => x.name === m);
  const list = [...movesAtLevel(child, 1)];
  const add = (m: string) => {
    const at = list.indexOf(m);
    if (at >= 0) list.splice(at, 1);
    list.push(m);
  };
  for (const m of levelUpMoves(child)) if (m.level > 1 && knows(mother, m.name) && knows(father, m.name)) add(m.name);
  for (const m of eggMovesOf(child)) if (knows(mother, m) || knows(father, m)) add(m);
  return list.slice(-MAX_MOVES);
}

/** Balls that are never passed on: the egg comes in a Poké Ball instead (Gen VII+). */
const NOT_PASSED = new Set(["master-ball", "cherish-ball", "strange-ball"]);

/** The egg's ball: the mother's (or the parent with Ditto's); two of the same species: either. */
export function inheritBall(rng: Rng, mother: BreedParent, father: BreedParent): string {
  const sameSpecies = !isDitto(father) && mother.species.id === father.species.id;
  const ball = sameSpecies && rng() < 0.5 ? father.creature.ball : mother.creature.ball;
  return !ball || NOT_PASSED.has(ball) ? "poke-ball" : ball;
}

/** A parent from another trainer (traded) makes a shiny egg 6× likelier: the stand-in for the games' Masuda method. */
export function eggShinyOdds(mother: BreedParent, father: BreedParent, me: string | null | undefined): number {
  const foreign = [mother, father].some((p) => !!p.creature.trainer && !!me && p.creature.trainer.id !== me);
  return (foreign ? MASUDA_FACTOR : 1) / SHINY_ODDS;
}

/** Minutes of running time in the team an egg of this species needs (its hatch counter × 6 min; 20 cycles when unknown). */
export const hatchMinutes = (species: Pick<Species, "hatch_counter">) => Math.max(1, species.hatch_counter ?? 20) * MINUTES_PER_CYCLE;

/** How fast eggs in this team hatch: twice as fast when a hatched member has Flame Body or the like. */
export const hatchPace = (team: Pick<OwnedCreature, "ability" | "egg">[]) => (team.some((c) => !c.egg && FAST_HATCH.includes(c.ability)) ? 2 : 1);

/** How far along an egg is: 0 = just laid, 1 = ready to hatch. */
export const eggProgress = (egg: { left: number; total: number }) => Math.max(0, Math.min(1, 1 - egg.left / Math.max(1, egg.total)));
/** Its cracks, 0–3, like the games' "It's making sounds inside" stages; 3 = ready to hatch. */
export function crackStage(egg: { left: number; total: number }): 0 | 1 | 2 | 3 {
  if (egg.left <= 0) return 3;
  const p = eggProgress(egg);
  return p >= 0.75 ? 2 : p >= 0.4 ? 1 : 0;
}
/** What the games say about an egg, by how close it is to hatching. */
export function eggWords(egg: { left: number; total: number }): string {
  const s = crackStage(egg);
  if (s === 3) return "It's about to hatch!";
  if (s === 2) return "Sounds can be heard coming from inside. It will hatch soon!";
  if (s === 1) return "It moves around inside sometimes. It must be close to hatching.";
  return "It looks like this Egg will take a long time to hatch.";
}

/** When the daycare's egg is due, from when its timer started. */
export const eggDueAt = (since: string) => new Date(Date.parse(since) + DAYCARE_TIME);
export const eggIsDue = (since: string | null, now = new Date()) => !!since && now.getTime() >= eggDueAt(since).getTime();

export interface EggPlan {
  /** The egg's species, as a link from the evolution chain. */
  species: NamedRef;
  ivs: OwnedCreature["ivs"];
  /** null = a random one. */
  nature: string | null;
  ball: string;
  shinyOdds: number;
}

/** Everything about the egg that comes from its parents, before the egg's own species is read. */
export function planEgg(
  rng: Rng,
  a: BreedParent,
  b: BreedParent,
  chain: { chain: ChainLink; baby_trigger_item: NamedRef | null },
  me: string | null | undefined,
): EggPlan {
  const { mother, father } = roles(a, b);
  return {
    species: eggSpecies(chain, mother.species.name, [mother.creature.heldItem, father.creature.heldItem]),
    ivs: inheritIvs(rng, mother, father),
    nature: inheritNature(rng, mother, father),
    ball: inheritBall(rng, mother, father),
    shinyOdds: eggShinyOdds(mother, father, me),
  };
}

/**
 * The rest, once the egg's species and crinkle are read: its ability, moves and gender, and
 * whether it's shiny. `base` is a new level-1 crinkle of that species (random size, nature…).
 */
export function finishEgg(
  base: OwnedCreature,
  plan: EggPlan,
  a: BreedParent,
  b: BreedParent,
  child: { species: Pick<Species, "gender_rate" | "hatch_counter">; pokemon: Pokemon },
  pp: (move: string) => number | null | undefined,
  rng: Rng = cryptoRng,
): OwnedCreature {
  const { mother, father } = roles(a, b);
  const ability = inheritAbility(rng, mother, child.pokemon.abilities);
  const moves = inheritMoves(child.pokemon, mother, father).map((name) => {
    const max = pp(name) ?? 10;
    return { name, pp: max, maxPp: max };
  });
  const total = hatchMinutes(child.species);
  return {
    ...base,
    level: 1,
    ivs: plan.ivs,
    nature: plan.nature ?? base.nature,
    ability: ability.ability,
    hiddenAbility: ability.hidden,
    gender: genderFor(rng, child.species.gender_rate),
    shiny: rng() < plan.shinyOdds,
    moves: moves.length ? moves : base.moves,
    ball: plan.ball,
    // A regional form passes on (`eggForm`); `base` was made in it.
    formId: base.formId ?? null,
    heldItem: null,
    nickname: null,
    origin: "bred",
    egg: { left: total, total },
  };
}
