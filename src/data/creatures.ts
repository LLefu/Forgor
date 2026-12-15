import { ctx } from "./context";

/**
 * The Creatures game's save (`game_creatures`, schema v15): the creatures you
 * own and where they are, your team (up to 6, in order) or a PC box (as many
 * slots as the player picked, `DEFAULT_BOX_SIZE` to begin with). Only what is a creature's own is kept; what its species is comes from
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
  caughtAt: string;
  origin: "starter" | "wild" | "debug";
}

export const TEAM_SIZE = 6;
export const DEFAULT_BOX_SIZE = 60;
export const MIN_BOX_SIZE = 6;
export const MAX_BOX_SIZE = 240;
export const clampBoxSize = (n: number) => Math.max(MIN_BOX_SIZE, Math.min(MAX_BOX_SIZE, Math.round(Number.isFinite(n) ? n : DEFAULT_BOX_SIZE)));

export type Placement = { place: "team"; slot: number } | { place: "box"; box: number; slot: number };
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
  caughtAt: r.caught_at,
  origin: r.origin === "starter" || r.origin === "wild" ? r.origin : "debug",
  at: r.place === "team" ? { place: "team", slot: r.slot } : { place: "box", box: r.box ?? 0, slot: r.slot },
});

/** Everything you own: the team first (in order), then box by box. */
export async function listOwned(): Promise<PlacedCreature[]> {
  const rows = await ctx().sql.select<Row>(`SELECT * FROM game_creatures ORDER BY place = 'box', box, slot`);
  return rows.map(fromRow);
}

const setPlace = (id: string, at: Placement) =>
  ctx().sql.execute(`UPDATE game_creatures SET place = ?, box = ?, slot = ? WHERE id = ?`, [at.place, at.place === "box" ? at.box : null, at.slot, id]);

/** The first free place: the team while it has room, else the first empty box slot. */
export function firstFree(owned: PlacedCreature[], boxSize = DEFAULT_BOX_SIZE): Placement {
  const team = owned.filter((c) => c.at.place === "team").length;
  if (team < TEAM_SIZE) return { place: "team", slot: team };
  const taken = new Set(owned.flatMap((c) => (c.at.place === "box" ? [`${c.at.box}:${c.at.slot}`] : [])));
  for (let i = 0; ; i++) {
    const box = Math.floor(i / boxSize);
    const slot = i % boxSize;
    if (!taken.has(`${box}:${slot}`)) return { place: "box", box, slot };
  }
}

/** Saves a new creature in the first free place; returns where it went. */
export async function addOwned(c: OwnedCreature, boxSize = DEFAULT_BOX_SIZE): Promise<Placement> {
  const at = firstFree(await listOwned(), boxSize);
  await ctx().sql.execute(
    `INSERT INTO game_creatures (id, species_id, pokemon_id, nickname, level, xp, nature, ability, gender, shiny, ivs, evs, moves, hp, status, caught_at, origin, place, box, slot)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      c.caughtAt,
      c.origin,
      at.place,
      at.place === "box" ? at.box : null,
      at.slot,
    ],
  );
  return at;
}

/** Writes back what a battle, a level-up, an evolution or healing changes. */
export async function updateOwned(c: Pick<OwnedCreature, "id" | "speciesId" | "pokemonId" | "level" | "xp" | "ability" | "evs" | "moves" | "hp" | "status">) {
  await ctx().sql.execute(
    `UPDATE game_creatures SET species_id = ?, pokemon_id = ?, level = ?, xp = ?, ability = ?, evs = ?, moves = ?, hp = ?, status = ? WHERE id = ?`,
    [c.speciesId, c.pokemonId, c.level, c.xp, c.ability, JSON.stringify(c.evs), JSON.stringify(c.moves), c.hp, c.status, c.id],
  );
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
 * Moves a creature to a team slot or a box slot. Onto another creature: the two
 * swap. A team slot past the last member = the end of the team. The team keeps
 * at least one creature. Throws the reason when it can't.
 */
export async function moveOwned(id: string, to: Placement, boxSize = DEFAULT_BOX_SIZE): Promise<void> {
  const owned = await listOwned();
  const me = owned.find((c) => c.id === id);
  if (!me) throw new Error("That creature isn't in your save any more.");
  const team = owned.filter((c) => c.at.place === "team");
  if (to.place === "box" && (to.slot < 0 || to.slot >= boxSize || to.box < 0)) throw new Error("That box slot doesn't exist.");
  const same = (a: Placement, b: Placement) => a.place === b.place && a.slot === b.slot && (a.place === "team" || (b.place === "box" && a.box === b.box));
  if (same(me.at, to)) return;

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
  if (me.at.place === "team" && to.place === "box" && !other && team.length <= 1) throw new Error("Your team needs at least one creature.");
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

/**
 * A new number of slots per box: the PC keeps its order (box by box, slot by
 * slot) and is laid out again in boxes of the new size, gaps included.
 */
export async function resizeBoxes(from: number, to: number): Promise<void> {
  if (from === to) return;
  for (const c of await listOwned()) {
    if (c.at.place !== "box") continue;
    const i = c.at.box * from + c.at.slot;
    const at: Placement = { place: "box", box: Math.floor(i / to), slot: i % to };
    if (at.box !== c.at.box || at.slot !== c.at.slot) await setPlace(c.id, at);
  }
}
