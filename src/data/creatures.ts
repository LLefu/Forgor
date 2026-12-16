import { ctx } from "./context";

/**
 * The Creatures game's save (`game_creatures`, schema v15): the creatures you
 * own and where they are, your team (up to 6, in order) or the PC (one list,
 * no boxes). Only what is a creature's own is kept; what its species is comes from
 * the game's API. Writes don't call emitChange; the game refreshes its own
 * ["creatures-save"] query.
 */

export type CreatureStat = "hp" | "attack" | "defense" | "special-attack" | "special-defense" | "speed";
export type CreatureStats = Record<CreatureStat, number>;

export interface KnownMove {
  name: string;
  pp: number;
  maxPp: number;
}

/** A creature's original trainer: who first had it (for trading: it stays with the creature). */
/**
 * Running counts for the evolutions that count something (schema v24; the rules are the plugin's
 * game/tally.ts): steps, damage and recoil taken since it last fainted, moves used, species beaten.
 */
export interface CreatureTally {
  steps?: number;
  damage?: number;
  recoil?: number;
  moves?: Record<string, number>;
  defeated?: Record<string, number>;
}

export interface Trainer {
  /** Global (a UUID): tells trainers with the same name apart. */
  id: string;
  name: string;
  /** The ID number shown, like the games' (six digits). */
  number: number;
}

export interface OwnedCreature {
  /** Global (a UUID), so it can move to a server, a battle or a trade unchanged. */
  id: string;
  speciesId: number;
  /** The variety (PokeAPI `pokemon`); usually the species' default, same number. */
  pokemonId: number;
  nickname: string | null;
  level: number;
  /** Total experience, on the species' growth rate. */
  xp: number;
  nature: string;
  ability: string;
  gender: "female" | "male" | null;
  shiny: boolean;
  ivs: CreatureStats;
  evs: CreatureStats;
  moves: KnownMove[];
  hp: number;
  /** A lasting status (Showdown's ids: brn, par, slp, frz, psn, tox), null = none. Schema v16. */
  status: string | null;
  /** Its size, 0–255 like the games' scale (0 = the smallest, 255 = the biggest): height and weight follow it. Schema v17. */
  size: number;
  /** Friendship, 0–255 like the games: starts at the species' `base_happiness`, grows while it leads the team. Schema v18. */
  friendship: number;
  /** The ball it lives in: an item name as PokeAPI has them ("poke-ball"). Schema v18. */
  ball: string;
  /**
   * In the hidden ability's slot (PokeAPI `is_hidden`, slot 3). A species without a hidden ability
   * then uses its normal one, and gets the hidden one if it evolves into a species that has one. Schema v19.
   */
  hiddenAbility: boolean;
  /** Its original trainer; null only until `claimUnowned` gives creatures from before trainers to you. Schema v20. */
  trainer: Trainer | null;
  /** The item it holds: an item name as PokeAPI has them ("charcoal"), null = none. Schema v21. */
  heldItem: string | null;
  /** Its form (PokeAPI `pokemon-form` id) when not its variety's default one; null = the default. Schema v18. */
  formId: number | null;
  /**
   * An egg (schema v22): minutes of running time in the team left before it hatches, out of
   * `total`. Null = a hatched creature. An egg's species, moves, IVs… are already decided; it gets
   * its trainer, friendship and `caughtAt` when it hatches.
   */
  egg: { left: number; total: number } | null;
  /**
   * Every move it has ever known, by name (schema v23): moves are replaced, never forgotten, so any of
   * these can go back into its four. Null/absent = from before (`rememberedMoves` works it out).
   * Always includes the four it knows now (the data layer adds them on every write).
   */
  knownMoves?: string[] | null;
  /** Its running counts (schema v24); null/absent = nothing counted yet. */
  tally?: CreatureTally | null;
  caughtAt: string;
  origin: "starter" | "wild" | "bred" | "debug";
}

export const TEAM_SIZE = 6;
/** The ball every creature is in so far (PokeAPI's item name). */
export const DEFAULT_BALL = "poke-ball";
export const MAX_FRIENDSHIP = 255;
/** Slots in a PC box. */
export const BOX_SIZE = 60;
/**
 * Where a creature is: a team slot, or a slot in a PC box. Boxes are numbered from 0 (the "Main
 * box"); their names live with the plugin. A box without creatures is simply empty here.
 * (Saves from when the PC was one list are split into boxes by `splitPc`.)
 */
export type Placement = { place: "team"; slot: number } | { place: "box"; box: number; slot: number } | { place: "daycare"; slot: number };
/** Parents the daycare holds. */
export const DAYCARE_SIZE = 2;
export const isEgg = (c: Pick<OwnedCreature, "egg">) => !!c.egg;
export type PlacedCreature = OwnedCreature & { at: Placement };

interface Row {
  id: string;
  species_id: number;
  pokemon_id: number;
  nickname: string | null;
  level: number;
  xp: number;
  nature: string;
  ability: string;
  gender: string | null;
  shiny: number;
  ivs: string;
  evs: string;
  moves: string;
  hp: number;
  status: string | null;
  size: number | null;
  friendship: number | null;
  ball: string | null;
  form_id: number | null;
  hidden_ability: number | null;
  ot_id: string | null;
  ot_name: string | null;
  ot_number: number | null;
  held_item: string | null;
  egg_left: number | null;
  egg_total: number | null;
  known_moves: string | null;
  tally: string | null;
  caught_at: string;
  origin: string;
  place: string;
  box: number | null;
  slot: number;
}

const json = <T>(text: string, fallback: T): T => {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
};
/** A saved list of move names; null when there's none (or it can't be read). */
const moveNames = (text: string | null): string[] | null => {
  const v = text ? json<unknown>(text, null) : null;
  return Array.isArray(v) ? v.filter((m): m is string => typeof m === "string") : null;
};
const ZERO: CreatureStats = { hp: 0, attack: 0, defense: 0, "special-attack": 0, "special-defense": 0, speed: 0 };

const fromRow = (r: Row): PlacedCreature => ({
  id: r.id,
  speciesId: r.species_id,
  pokemonId: r.pokemon_id,
  nickname: r.nickname,
  level: r.level,
  xp: r.xp,
  nature: r.nature,
  ability: r.ability,
  gender: r.gender === "female" || r.gender === "male" ? r.gender : null,
  shiny: !!r.shiny,
  ivs: { ...ZERO, ...json(r.ivs, {}) },
  evs: { ...ZERO, ...json(r.evs, {}) },
  moves: json(r.moves, []),
  hp: r.hp,
  status: r.status ?? null,
  size: r.size ?? 128,
  // Null only until `fillFriendship` has given old ones their species' starting value.
  friendship: r.friendship ?? 0,
  ball: r.ball || DEFAULT_BALL,
  formId: r.form_id ?? null,
  hiddenAbility: !!r.hidden_ability,
  trainer: r.ot_id ? { id: r.ot_id, name: r.ot_name ?? "", number: r.ot_number ?? 0 } : null,
  heldItem: r.held_item || null,
  egg: r.egg_left != null ? { left: Math.max(0, r.egg_left), total: Math.max(r.egg_total ?? r.egg_left, 1) } : null,
  knownMoves: moveNames(r.known_moves),
  tally: r.tally ? json<CreatureTally | null>(r.tally, null) : null,
  caughtAt: r.caught_at,
  origin: r.origin === "starter" || r.origin === "wild" || r.origin === "bred" ? r.origin : "debug",
  at: r.place === "team" ? { place: "team", slot: r.slot } : r.place === "daycare" ? { place: "daycare", slot: r.slot } : { place: "box", box: r.box ?? 0, slot: r.slot },
});

/** Everything you own: the team first (in order), then box by box. */
export async function listOwned(): Promise<PlacedCreature[]> {
  const rows = await ctx().sql.select<Row>(`SELECT * FROM game_creatures ORDER BY place = 'daycare', place = 'box', box, slot`);
  return rows.map(fromRow);
}

/** The moves it has known, with the four it knows now (in that order, no repeats). */
export const withCurrentMoves = (known: string[], moves: { name: string }[]) => [...new Set([...known, ...moves.map((m) => m.name)])];

const setPlace = (id: string, at: Placement) =>
  ctx().sql.execute(`UPDATE game_creatures SET place = ?, box = ?, slot = ? WHERE id = ?`, [at.place, at.place === "box" ? at.box : null, at.slot, id]);

/** The first free place: the team while it has room, else the first empty PC slot. */
export function firstFree(owned: PlacedCreature[]): Placement {
  const team = owned.filter((c) => c.at.place === "team").length;
  if (team < TEAM_SIZE) return { place: "team", slot: team };
  return firstFreePc(owned);
}

/**
 * The first empty PC slot, from `from` (a box) on: the first box with room. Past the last box in
 * use that's a new box, which the plugin names when it shows it.
 */
export function firstFreePc(owned: PlacedCreature[], from = 0): Placement & { place: "box" } {
  const taken = new Set(owned.flatMap((c) => (c.at.place === "box" ? [c.at.box * BOX_SIZE + c.at.slot] : [])));
  let i = Math.max(0, from) * BOX_SIZE;
  while (taken.has(i)) i++;
  return { place: "box", box: Math.floor(i / BOX_SIZE), slot: i % BOX_SIZE };
}

/** The highest box with a creature in it (-1 when the PC is empty). */
export const lastUsedBox = (owned: PlacedCreature[]) => Math.max(-1, ...owned.flatMap((c) => (c.at.place === "box" ? [c.at.box] : [])));

/** Saves a new creature in the first free place; returns where it went. */
export async function addOwned(c: OwnedCreature): Promise<Placement> {
  const at = firstFree(await listOwned());
  await insertAt(c, at);
  return at;
}

/**
 * A trade: `give` leaves the save and `receive` takes its place (its team slot or PC slot, like the
 * games). When `give` is gone already, `receive` goes to the first free place. A creature with an id
 * already in the save gets a new one. Returns where it went.
 */
export async function tradeOwned(give: string, receive: OwnedCreature): Promise<Placement> {
  const owned = await listOwned();
  const old = owned.find((c) => c.id === give);
  const rest = owned.filter((c) => c.id !== give);
  const c = rest.some((x) => x.id === receive.id) ? { ...receive, id: crypto.randomUUID() } : receive;
  if (old) await ctx().sql.execute(`DELETE FROM game_creatures WHERE id = ?`, [give]);
  const at = old?.at ?? firstFree(rest);
  await insertAt(c, at);
  return at;
}

/**
 * A creature leaves the save (given away in a trade without one coming back). The team closes up
 * behind it; a team left without a hatched creature gets the first one from the PC.
 */
export async function releaseOwned(id: string): Promise<void> {
  await ctx().sql.execute(`DELETE FROM game_creatures WHERE id = ?`, [id]);
  const owned = await listOwned();
  const team = owned.filter((c) => c.at.place === "team").sort((a, b) => a.at.slot - b.at.slot);
  for (const [slot, c] of team.entries()) if (c.at.slot !== slot) await setPlace(c.id, { place: "team", slot });
  if (!team.some((c) => !c.egg)) {
    const first = owned.filter((c) => c.at.place === "box" && !c.egg).sort((a, b) => (a.at.place === "box" && b.at.place === "box" ? a.at.box - b.at.box || a.at.slot - b.at.slot : 0))[0];
    if (first && team.length < TEAM_SIZE) await setPlace(first.id, { place: "team", slot: team.length });
    else if (first) {
      // A team of eggs only: the first egg swaps places with it.
      await setPlace(team[0].id, first.at);
      await setPlace(first.id, { place: "team", slot: 0 });
    }
  }
}

async function insertAt(c: OwnedCreature, at: Placement) {
  await ctx().sql.execute(
    `INSERT INTO game_creatures (id, species_id, pokemon_id, nickname, level, xp, nature, ability, gender, shiny, ivs, evs, moves, hp, status, size, friendship, ball, form_id, hidden_ability, ot_id, ot_name, ot_number, held_item, egg_left, egg_total, known_moves, tally, caught_at, origin, place, box, slot)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      c.id,
      c.speciesId,
      c.pokemonId,
      c.nickname,
      c.level,
      c.xp,
      c.nature,
      c.ability,
      c.gender,
      c.shiny ? 1 : 0,
      JSON.stringify(c.ivs),
      JSON.stringify(c.evs),
      JSON.stringify(c.moves),
      c.hp,
      c.status,
      c.size,
      c.friendship ?? null,
      c.ball || DEFAULT_BALL,
      c.formId ?? null,
      c.hiddenAbility ? 1 : 0,
      c.trainer?.id ?? null,
      c.trainer?.name ?? null,
      c.trainer?.number ?? null,
      c.heldItem ?? null,
      c.egg ? c.egg.left : null,
      c.egg ? c.egg.total : null,
      JSON.stringify(withCurrentMoves(c.knownMoves ?? [], c.moves)),
      c.tally ? JSON.stringify(c.tally) : null,
      c.caughtAt,
      c.origin,
      at.place,
      at.place === "box" ? at.box : null,
      at.slot,
    ],
  );
}

/** Writes back what a battle, a level-up, an evolution or healing changes. */
export async function updateOwned(c: Pick<OwnedCreature, "id" | "speciesId" | "pokemonId" | "formId" | "level" | "xp" | "ability" | "evs" | "moves" | "hp" | "status" | "knownMoves">) {
  // Without a list (a creature from before, or a caller that doesn't know it) the saved one stays.
  const known = c.knownMoves ? JSON.stringify(withCurrentMoves(c.knownMoves, c.moves)) : null;
  await ctx().sql.execute(
    `UPDATE game_creatures SET species_id = ?, pokemon_id = ?, form_id = ?, level = ?, xp = ?, ability = ?, evs = ?, moves = ?, hp = ?, status = ?, known_moves = COALESCE(?, known_moves) WHERE id = ?`,
    [c.speciesId, c.pokemonId, c.formId, c.level, c.xp, c.ability, JSON.stringify(c.evs), JSON.stringify(c.moves), c.hp, c.status, known, c.id],
  );
}

/** Its running counts (steps, battle counts); null clears them. */
export async function setTally(id: string, tally: CreatureTally | null) {
  await ctx().sql.execute(`UPDATE game_creatures SET tally = ? WHERE id = ?`, [tally ? JSON.stringify(tally) : null, id]);
}

/** Its four moves (a swap from the moves it has known), and the list of known ones (with them). */
export async function setMoves(id: string, moves: OwnedCreature["moves"], known: string[]) {
  await ctx().sql.execute(`UPDATE game_creatures SET moves = ?, known_moves = ? WHERE id = ?`, [JSON.stringify(moves), JSON.stringify(withCurrentMoves(known, moves)), id]);
}

/** Puts a PC box's creatures in this order, from its first slot (a sort); others in the box keep theirs after. */
export async function arrangeBox(box: number, ids: string[]) {
  const inBox = (await listOwned()).filter((c) => c.at.place === "box" && c.at.box === box);
  const order = [...ids.filter((id) => inBox.some((c) => c.id === id)), ...inBox.filter((c) => !ids.includes(c.id)).sort((a, b) => a.at.slot - b.at.slot).map((c) => c.id)];
  for (const [slot, id] of order.entries()) await setPlace(id, { place: "box", box, slot });
}

/** Two PC boxes trade places (their creatures move with them). */
export async function swapBoxes(a: number, b: number) {
  if (a === b) return;
  await ctx().sql.execute(`UPDATE game_creatures SET box = CASE box WHEN ? THEN ? ELSE ? END WHERE place = 'box' AND box IN (?, ?)`, [a, b, a, a, b]);
}

/** Takes an empty PC box out: the boxes after it move up one. */
export async function removeEmptyBox(box: number) {
  const rows = await ctx().sql.select<{ n: number }>(`SELECT COUNT(*) AS n FROM game_creatures WHERE place = 'box' AND box = ?`, [box]);
  if (rows[0]?.n) throw new Error("Only an empty box can be removed.");
  await ctx().sql.execute(`UPDATE game_creatures SET box = box - 1 WHERE place = 'box' AND box > ?`, [box]);
}

/** Gives a creature an item to hold (an item name), or takes it (null). */
export async function setHeldItem(id: string, item: string | null) {
  await ctx().sql.execute(`UPDATE game_creatures SET held_item = ? WHERE id = ?`, [item || null, id]);
}

/** Sets a creature's ball (a catch with a special ball, or a ball's effect). */
export async function setBall(id: string, ball: string) {
  await ctx().sql.execute(`UPDATE game_creatures SET ball = ? WHERE id = ?`, [ball || DEFAULT_BALL, id]);
}

/** Creatures without an original trainer (from before trainers, or added for testing) become this trainer's. */
export async function claimUnowned(t: Trainer): Promise<number> {
  const rows = await ctx().sql.select<{ n: number }>(`SELECT COUNT(*) AS n FROM game_creatures WHERE ot_id IS NULL`);
  if (rows[0]?.n) await ctx().sql.execute(`UPDATE game_creatures SET ot_id = ?, ot_name = ?, ot_number = ? WHERE ot_id IS NULL`, [t.id, t.name, t.number]);
  return rows[0]?.n ?? 0;
}

/** Sets a creature's friendship (held to 0–255). */
export async function setFriendship(id: string, friendship: number) {
  const f = Math.max(0, Math.min(MAX_FRIENDSHIP, Math.round(friendship)));
  await ctx().sql.execute(`UPDATE game_creatures SET friendship = ? WHERE id = ?`, [f, id]);
}

/**
 * Creatures saved before friendship existed (schema v18 leaves it null) get their species' starting
 * value, once. `startOf` reads it from the API. Returns how many were filled.
 */
export async function fillFriendship(startOf: (speciesId: number) => Promise<number>): Promise<number> {
  const rows = await ctx().sql.select<{ id: string; species_id: number }>(`SELECT id, species_id FROM game_creatures WHERE friendship IS NULL`);
  for (const r of rows) await setFriendship(r.id, await startOf(r.species_id));
  return rows.length;
}

export async function setNickname(id: string, nickname: string | null) {
  const name = nickname?.trim().slice(0, 24) || null;
  await ctx().sql.execute(`UPDATE game_creatures SET nickname = ? WHERE id = ?`, [name, id]);
}

/** Team slots 0…n−1 with no gaps, in their current order. */
async function compactTeam() {
  const team = (await listOwned()).filter((c) => c.at.place === "team");
  for (const [i, c] of team.entries()) if (c.at.slot !== i) await setPlace(c.id, { place: "team", slot: i });
}

/**
 * Moves a creature to a team slot, a PC position or the daycare. Onto another creature: the two
 * swap. A team slot past the last member = the end of the team. The team keeps at least one
 * creature that has hatched; eggs can't go to the daycare. Throws the reason when it can't.
 */
export async function moveOwned(id: string, to: Placement): Promise<void> {
  const owned = await listOwned();
  const me = owned.find((c) => c.id === id);
  if (!me) throw new Error("That creature isn't in your save any more.");
  const team = owned.filter((c) => c.at.place === "team");
  if (to.place === "box" && (!Number.isInteger(to.box) || to.box < 0 || !Number.isInteger(to.slot) || to.slot < 0 || to.slot >= BOX_SIZE))
    throw new Error("That PC slot doesn't exist.");
  if (to.place === "daycare" && (!Number.isInteger(to.slot) || to.slot < 0 || to.slot >= DAYCARE_SIZE)) throw new Error("The daycare has two places.");
  const same = (a: Placement, b: Placement) => a.place === b.place && a.slot === b.slot && (a.place !== "box" || a.box === (b as typeof a).box);
  if (same(me.at, to)) return;
  if (to.place === "daycare" && me.egg) throw new Error("An egg can't go to the daycare.");

  if (to.place === "team" && to.slot >= team.length) {
    if (me.at.place === "team") {
      await setPlace(id, { place: "team", slot: TEAM_SIZE }); // to the end
    } else {
      if (team.length >= TEAM_SIZE) throw new Error(`Your team is full (${TEAM_SIZE}).`);
      await setPlace(id, { place: "team", slot: team.length });
    }
    return compactTeam();
  }
  const other = owned.find((c) => c.id !== id && same(c.at, to));
  if (other?.egg && me.at.place === "daycare") throw new Error("An egg can't go to the daycare.");
  // Who's in the team afterwards: it must keep a creature that has hatched.
  const inTeamAfter = (c: PlacedCreature) => (c.id === id ? to.place === "team" : other && c.id === other.id ? me.at.place === "team" : c.at.place === "team");
  const after = owned.filter(inTeamAfter);
  if (!after.length) throw new Error("Your team needs at least one creature.");
  if (!after.some((c) => !c.egg)) throw new Error("Your team needs at least one creature that has hatched.");
  if (me.at.place === "team" && to.place === "team" && other) {
    // Within the team: take it out and put it in at the new place.
    const order = team.filter((c) => c.id !== id);
    order.splice(to.slot, 0, me);
    for (const [i, c] of order.entries()) await setPlace(c.id, { place: "team", slot: i });
    return;
  }
  if (other) await setPlace(other.id, me.at);
  await setPlace(id, to);
  await compactTeam();
}

/** An egg's hatching time left (minutes of running time), or a hatched egg becoming a creature. */
export async function setEggLeft(id: string, left: number) {
  await ctx().sql.execute(`UPDATE game_creatures SET egg_left = ? WHERE id = ? AND egg_left IS NOT NULL`, [Math.max(0, left), id]);
}

/** The egg hatched: it's a creature now, the hatcher's, with its friendship and the day it came out. */
export async function hatchOwned(id: string, hatched: { trainer: Trainer; friendship: number; at: string }) {
  await ctx().sql.execute(
    `UPDATE game_creatures SET egg_left = NULL, egg_total = NULL, ot_id = ?, ot_name = ?, ot_number = ?, friendship = ?, caught_at = ? WHERE id = ?`,
    [hatched.trainer.id, hatched.trainer.name, hatched.trainer.number, Math.max(0, Math.min(MAX_FRIENDSHIP, Math.round(hatched.friendship))), hatched.at, id],
  );
}

/** Its ability changes (an Ability Patch: to or from the hidden one). */
export async function setAbility(id: string, ability: string, hidden: boolean) {
  await ctx().sql.execute(`UPDATE game_creatures SET ability = ?, hidden_ability = ? WHERE id = ?`, [ability, hidden ? 1 : 0, id]);
}

/**
 * Saves from when the PC had boxes (`boxSize` slots each): every box position
 * becomes its place in one list (box × size + slot), so the order and gaps stay.
 */
export async function flattenPc(boxSize: number): Promise<void> {
  await ctx().sql.execute(`UPDATE game_creatures SET slot = box * ? + slot, box = 0 WHERE place = 'box' AND box > 0`, [boxSize]);
}

/**
 * Saves from when the PC was one list (Dec 2026): position n goes to box n ÷ BOX_SIZE, so the
 * order and gaps stay.
 */
export async function splitPc(): Promise<void> {
  // Only positions past the first box move, so running it again changes nothing.
  await ctx().sql.execute(`UPDATE game_creatures SET box = box + slot / ?, slot = slot % ? WHERE place = 'box' AND slot >= ?`, [BOX_SIZE, BOX_SIZE, BOX_SIZE]);
}
