// Shared by the Creatures game's functions: who is calling, checked with their player key.
import { type admin, Refused, sha256 } from "./store.ts";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The calling player's id, after checking their key (`x-player-key`) against the one handed out. */
export async function player(db: ReturnType<typeof admin>, req: Request, id: unknown): Promise<string> {
  const playerId = typeof id === "string" ? id.toLowerCase() : "";
  if (!UUID.test(playerId)) throw new Refused(400, "Which player?");
  const { data: key } = await db.from("creature_player_keys").select("key_hash").eq("player_id", playerId).maybeSingle();
  const given = req.headers.get("x-player-key") ?? "";
  if (!key || !given || (await sha256(given)) !== key.key_hash) throw new Refused(403, "This player belongs to another computer.");
  return playerId;
}

const int = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const text = (v: unknown, max: number) => typeof v === "string" && v.length > 0 && v.length <= max;
const STATS = ["hp", "attack", "defense", "special-attack", "special-defense", "speed"];
const statsOk = (s: unknown, max: number, total: number) => {
  if (!s || typeof s !== "object") return false;
  const o = s as Record<string, unknown>;
  return STATS.every((k) => int(o[k], 0, max)) && STATS.reduce((a, k) => a + (o[k] as number), 0) <= total;
};

/** A creature offered in a trade could be in a save (the game checks the same: game/trade.ts#checkCreature). */
export function creatureOk(v: unknown): boolean {
  if (!v || typeof v !== "object") return false;
  const c = v as Record<string, unknown>;
  const t = c.trainer as Record<string, unknown> | null;
  const moves = c.moves;
  return (
    typeof c.id === "string" &&
    UUID.test(c.id.toLowerCase()) &&
    int(c.speciesId, 1, 100_000) &&
    int(c.pokemonId, 1, 1_000_000) &&
    int(c.level, 1, 100) &&
    int(c.xp, 0, 10_000_000) &&
    text(c.nature, 40) &&
    text(c.ability, 60) &&
    statsOk(c.ivs, 31, 186) &&
    statsOk(c.evs, 252, 510) &&
    Array.isArray(moves) &&
    moves.length >= 1 &&
    moves.length <= 4 &&
    moves.every((m) => m && typeof m === "object" && text((m as { name?: unknown }).name, 60)) &&
    int(c.hp, 0, 10_000) &&
    int(c.size, 0, 255) &&
    int(c.friendship, 0, 255) &&
    !!t &&
    typeof t.id === "string" &&
    UUID.test(t.id.toLowerCase()) &&
    text(t.name, 12)
  );
}

/**
 * A trade offer (the game checks the same: game/trade.ts#checkOffer): at most one creature (or none),
 * up to four item stacks ({ name, id, count }) and coins. Offers from before items are a creature only.
 */
export function offerOk(v: unknown): boolean {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  if (o.creature !== null && o.creature !== undefined && !creatureOk(o.creature)) return false;
  const items = o.items === undefined ? [] : o.items;
  if (!Array.isArray(items) || items.length > 4) return false;
  const names = new Set<string>();
  for (const x of items) {
    const i = x as Record<string, unknown>;
    if (!i || typeof i.name !== "string" || !/^[a-z0-9-]{1,60}$/.test(i.name) || !int(i.id, 1, 100_000) || !int(i.count, 1, 999) || names.has(i.name)) return false;
    names.add(i.name);
  }
  return o.coins === undefined || int(o.coins, 0, 9_999_999);
}
