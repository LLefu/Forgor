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
