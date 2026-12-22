// POST { id, name, number, battlesWon, duelsWon, caught, dexCaught, dexTotal, best, team? }: a Crinkle
// player's stats for the player list (duels_won is the server's own: creatures-duel counts it). The first upload of an id answers with a player key; later
// ones need it in the `x-player-key` header. Name and number never change after the first upload.
// Newer games also send { save?, received? }: a private copy of the save for the admin panel, and the
// gifts they've put in the bag; the answer has the gifts still waiting ({ gifts }).
import { admin, caller, json, limit, Refused, serve, sha256 } from "../_shared/store.ts";
import { readReceived, readSave } from "../_shared/creature-admin.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_COUNT = 10_000_000;

const count = (v: unknown, field: string) => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > MAX_COUNT) throw new Refused(400, `"${field}" must be a whole number.`);
  return v;
};

const id = (v: unknown, max: number) => (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= max ? v : null);

/** The highest-level crinkle: only these fields, checked, so the list can't carry anything else. */
function best(v: unknown) {
  if (v === null || v === undefined) return null;
  if (typeof v !== "object") throw new Refused(400, "Which creature?");
  const b = v as Record<string, unknown>;
  const speciesId = id(b.speciesId, 100_000);
  const pokemonId = id(b.pokemonId, 1_000_000);
  const level = id(b.level, 100);
  if (!speciesId || !pokemonId || !level) throw new Refused(400, "Which creature?");
  const gender = b.gender === "male" || b.gender === "female" ? b.gender : null;
  const nickname = typeof b.nickname === "string" ? b.nickname.trim().slice(0, 12) || null : null;
  return { speciesId, pokemonId, formId: id(b.formId, 1_000_000), gender, shiny: b.shiny === true, level, nickname };
}

/** The team: up to 6 creatures like `best`. Left out (older games): the stored team stays. */
function team(v: unknown) {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > 6) throw new Refused(400, "A team has up to 6 creatures.");
  return v.map(best).filter((c) => c !== null);
}

serve(async (req) => {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const playerId = typeof body.id === "string" ? body.id.toLowerCase() : "";
  if (!UUID.test(playerId)) throw new Refused(400, "Which player?");
  const db = admin();
  await limit(db, `creatures:${await caller(req)}`, 3600, 120, "Too many updates from here for now. Try again later.");

  const stats = {
    battles_won: count(body.battlesWon, "battlesWon"),
    caught: count(body.caught, "caught"),
    dex_caught: count(body.dexCaught, "dexCaught"),
    dex_total: count(body.dexTotal, "dexTotal"),
    best: best(body.best),
    ...(body.team === undefined ? {} : { team: team(body.team) }),
    updated_at: new Date().toISOString(),
  };

  const { data: key } = await db.from("creature_player_keys").select("key_hash").eq("player_id", playerId).maybeSingle();
  if (key) {
    const given = req.headers.get("x-player-key") ?? "";
    if (!given || (await sha256(given)) !== key.key_hash) throw new Refused(403, "This player belongs to another computer.");
    const { error } = await db.from("creature_players").update(stats).eq("id", playerId);
    if (error) throw error;
    const save = readSave(body.save);
    if (save) {
      const { error } = await db.from("creature_saves").upsert({ player_id: playerId, ...save, updated_at: new Date().toISOString() });
      if (error) throw error;
    }
    const received = readReceived(body.received);
    if (received.length) {
      const { error } = await db.from("creature_gifts").update({ received_at: new Date().toISOString() }).eq("player_id", playerId).in("id", received).is("received_at", null);
      if (error) throw error;
    }
    // Only games that know gifts get them (`received` is always there then).
    if (!Array.isArray(body.received)) return json({ ok: true });
    const { data: gifts, error: giftError } = await db.from("creature_gifts").select("id, coins, items, note").eq("player_id", playerId).is("received_at", null).order("created_at").limit(20);
    if (giftError) throw giftError;
    return json({ ok: true, gifts, saved: !!save });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 12) throw new Refused(400, "A trainer name has 1 to 12 characters.");
  const number = typeof body.number === "number" && Number.isInteger(body.number) && body.number >= 0 && body.number <= 999_999 ? body.number : -1;
  if (number < 0) throw new Refused(400, "Which ID number?");
  await limit(db, `creatures-new:${await caller(req)}`, 86400, 10, "Too many new players from here today.");
  const playerKey = `fck_${crypto.randomUUID().replaceAll("-", "")}${crypto.randomUUID().replaceAll("-", "")}`;
  const { error } = await db.from("creature_players").insert({ id: playerId, name, number, ...stats });
  if (error) throw error;
  const { error: keyError } = await db.from("creature_player_keys").insert({ player_id: playerId, key_hash: await sha256(playerKey) });
  if (keyError) throw keyError;
  return json({ ok: true, playerKey }, 201);
});
