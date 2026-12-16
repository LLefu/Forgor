/**
 * What lasts on the battle field, as the battle screen draws it: the weather, a terrain, "rooms"
 * (Trick Room, Gravity…), and per side its screens and hazards (Reflect, Spikes…), a substitute
 * and a transformed creature. Showdown's ids throughout (`raindance`, `electricterrain`,
 * `stealthrock`). The engine reads it from Showdown (`fieldOf`), the log's `field` steps change it
 * while a turn plays back (`applyField`). Pure.
 */

export type FieldSide = "p1" | "p2";

export interface FieldState {
  weather: string | null;
  terrain: string | null;
  rooms: string[];
  /** Each side's conditions and their layers (Spikes up to 3), plus `substitute` / `transform` for the creature that's out. */
  sides: Record<FieldSide, Record<string, number>>;
}

/** One change, as a step of the log. */
export type FieldChange =
  | { weather: string | null }
  | { terrain: string | null }
  | { room: string; on: boolean }
  | { side: FieldSide; id: string; on: boolean }
  /** Court Change: the two sides' conditions trade places. */
  | { swap: true }
  /** A creature left the field (switched out, fainted): its substitute and transformation go with it. */
  | { leave: FieldSide };

export const emptyField = (): FieldState => ({ weather: null, terrain: null, rooms: [], sides: { p1: {}, p2: {} } });

/** What the screen can draw (anything else is ignored: ids from a duel's other player are checked against these). */
export const WEATHERS = ["raindance", "primordialsea", "sunnyday", "desolateland", "sandstorm", "hail", "snow", "deltastream"] as const;
export const TERRAINS = ["electricterrain", "grassyterrain", "mistyterrain", "psychicterrain"] as const;
export const ROOMS = ["trickroom", "gravity", "magicroom", "wonderroom", "mudsport", "watersport"] as const;
export const SIDE_CONDITIONS = ["reflect", "lightscreen", "auroraveil", "safeguard", "mist", "tailwind", "spikes", "toxicspikes", "stealthrock", "stickyweb", "substitute", "transform"] as const;
/** Conditions that pile up, and how far. */
export const LAYERS: Record<string, number> = { spikes: 3, toxicspikes: 2 };
/** Belong to the creature that's out, not the side. */
const CREATURE_ONLY = ["substitute", "transform"];

const known = (list: readonly string[], id: unknown): id is string => typeof id === "string" && list.includes(id);

/** The field after one change. */
export function applyField(field: FieldState, change: FieldChange): FieldState {
  // Steps can come from a duel's other player: anything odd changes nothing.
  if (!change || typeof change !== "object") return field;
  if ("weather" in change) return { ...field, weather: change.weather && known(WEATHERS, change.weather) ? change.weather : null };
  if ("terrain" in change) return { ...field, terrain: change.terrain && known(TERRAINS, change.terrain) ? change.terrain : null };
  if ("room" in change) {
    if (!known(ROOMS, change.room)) return field;
    const rooms = field.rooms.filter((r) => r !== change.room);
    return { ...field, rooms: change.on ? [...rooms, change.room] : rooms };
  }
  if ("swap" in change) return { ...field, sides: { p1: sideOnly(field.sides.p2, field.sides.p1), p2: sideOnly(field.sides.p1, field.sides.p2) } };
  if ("leave" in change) {
    if (change.leave !== "p1" && change.leave !== "p2") return field;
    const side = { ...field.sides[change.leave] };
    for (const id of CREATURE_ONLY) delete side[id];
    return { ...field, sides: { ...field.sides, [change.leave]: side } };
  }
  if (!known(SIDE_CONDITIONS, change.id) || (change.side !== "p1" && change.side !== "p2")) return field;
  const side = { ...field.sides[change.side] };
  if (change.on) side[change.id] = Math.min(LAYERS[change.id] ?? 1, (side[change.id] ?? 0) + 1);
  else delete side[change.id];
  return { ...field, sides: { ...field.sides, [change.side]: side } };
}

/** `from`'s side conditions with `keep`'s creature-only ones (Court Change moves conditions, not substitutes). */
function sideOnly(from: Record<string, number>, keep: Record<string, number>) {
  const out: Record<string, number> = {};
  for (const [id, n] of Object.entries(from)) if (!CREATURE_ONLY.includes(id)) out[id] = n;
  for (const id of CREATURE_ONLY) if (keep[id]) out[id] = keep[id];
  return out;
}

/** The two sides swapped (a duel's other player sees the field from the other end). */
export const swapField = (field: FieldState): FieldState => ({ ...field, sides: { p1: field.sides.p2, p2: field.sides.p1 } });

/** A field received from elsewhere (a duel's host), kept to what the screen knows. */
export function cleanField(raw: unknown): FieldState {
  const f = (raw && typeof raw === "object" ? raw : {}) as Partial<FieldState>;
  const side = (s: unknown) => {
    const out: Record<string, number> = {};
    if (!s || typeof s !== "object") return out;
    for (const [id, n] of Object.entries(s as Record<string, unknown>))
      if (known(SIDE_CONDITIONS, id) && typeof n === "number" && n > 0) out[id] = Math.min(LAYERS[id] ?? 1, Math.floor(n));
    return out;
  };
  return {
    weather: known(WEATHERS, f.weather) ? f.weather : null,
    terrain: known(TERRAINS, f.terrain) ? f.terrain : null,
    rooms: Array.isArray(f.rooms) ? f.rooms.filter((r): r is string => known(ROOMS, r)) : [],
    sides: { p1: side(f.sides?.p1), p2: side(f.sides?.p2) },
  };
}

/** Showdown's live battle, as far as this reads it (structural: no import of the engine here). */
export interface ShowdownField {
  field: { weather: string; terrain: string; pseudoWeather: Record<string, unknown> };
  sides: { sideConditions: Record<string, { layers?: number }>; active: ({ volatiles: Record<string, unknown>; transformed?: boolean; fainted?: boolean } | null)[] }[];
}

/** The field as Showdown has it now; `mine` is the side shown as yours (p1 unless a duel's p2). */
export function fieldOf(battle: ShowdownField, mine: 0 | 1 = 0): FieldState {
  const side = (i: number) => {
    const s = battle.sides[i];
    const out: Record<string, number> = {};
    if (!s) return out;
    for (const [id, data] of Object.entries(s.sideConditions)) if (known(SIDE_CONDITIONS, id)) out[id] = Math.min(LAYERS[id] ?? 1, data?.layers ?? 1);
    const active = s.active[0];
    if (active && !active.fainted) {
      if (active.volatiles.substitute) out.substitute = 1;
      if (active.transformed) out.transform = 1;
    }
    return out;
  };
  return {
    weather: known(WEATHERS, battle.field.weather) ? battle.field.weather : null,
    terrain: known(TERRAINS, battle.field.terrain) ? battle.field.terrain : null,
    rooms: Object.keys(battle.field.pseudoWeather).filter((r) => known(ROOMS, r)),
    sides: { p1: side(mine), p2: side(1 - mine) },
  };
}
