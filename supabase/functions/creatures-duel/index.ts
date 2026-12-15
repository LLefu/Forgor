// POST { action, player, … } with the player's key in `x-player-key`: duels between Creatures players.
//   challenge { opponent, api }      → { duel }   (pending; the other player has PENDING_FOR to answer)
//   answer    { duel, accept }       → { ok }     (the one challenged: active or declined)
//   cancel    { duel }               → { ok }     (the challenger, while pending)
//   send      { duel, kind, body }   → { id }     (team / choice: the one challenged; turn: the challenger, who runs the battle)
//   end       { duel, winner }       → { ok }     (winner "challenger" | "opponent" | null: see below)
// A duel changes nothing in anyone's save; the winner's duels_won goes up by one.
import { admin, caller, json, limit, Refused, serve } from "../_shared/store.ts";
import { player, UUID } from "../_shared/creatures.ts";

const PENDING_FOR = 2 * 60_000;
/** An active duel nobody sent anything in for this long is over (someone closed Forgor). */
const IDLE_FOR = 10 * 60_000;
const MAX_BODY = 100_000;

type Db = ReturnType<typeof admin>;
interface Duel {
  id: string;
  challenger: string;
  opponent: string;
  status: string;
  created_at: string;
  updated_at: string;
}

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** Pending ones past their time expire, silent active ones end without a winner; old turns go. */
async function tidy(db: Db) {
  await db.from("creature_duels").update({ status: "expired", updated_at: new Date().toISOString() }).eq("status", "pending").lt("created_at", ago(PENDING_FOR));
  await db.from("creature_duels").update({ status: "done", updated_at: new Date().toISOString() }).eq("status", "active").lt("updated_at", ago(IDLE_FOR));
  const { data: old } = await db.from("creature_duels").select("id").neq("status", "active").neq("status", "pending").lt("updated_at", ago(2 * 86_400_000)).limit(200);
  if (old?.length) await db.from("creature_duel_events").delete().in("duel_id", old.map((d) => d.id));
}

async function duelOf(db: Db, id: unknown): Promise<Duel> {
  if (typeof id !== "string" || !UUID.test(id)) throw new Refused(400, "Which duel?");
  const { data } = await db.from("creature_duels").select("*").eq("id", id).maybeSingle();
  if (!data) throw new Refused(404, "That duel doesn't exist.");
  return data as Duel;
}

async function setStatus(db: Db, duel: Duel, from: string, status: string, extra: Record<string, unknown> = {}) {
  const { data, error } = await db.from("creature_duels").update({ status, updated_at: new Date().toISOString(), ...extra }).eq("id", duel.id).eq("status", from).select("id");
  if (error) throw error;
  if (!data?.length) throw new Refused(409, "That duel has moved on.");
}

serve(async (req) => {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const db = admin();
  await limit(db, `duel:${await caller(req)}`, 600, 600, "Too many duel messages from here for now. Try again later.");
  const me = await player(db, req, body.player);

  switch (body.action) {
    case "challenge": {
      await tidy(db);
      const opponent = typeof body.opponent === "string" ? body.opponent.toLowerCase() : "";
      if (!UUID.test(opponent) || opponent === me) throw new Refused(400, "Who do you want to duel?");
      const { data: them } = await db.from("creature_players").select("id").eq("id", opponent).maybeSingle();
      if (!them) throw new Refused(404, "That player isn't in the list.");
      const api = typeof body.api === "string" ? body.api.slice(0, 300) : "";
      const { data: busy } = await db
        .from("creature_duels")
        .select("id")
        .in("status", ["pending", "active"])
        .or(`challenger.in.(${me},${opponent}),opponent.in.(${me},${opponent})`)
        .limit(1);
      if (busy?.length) throw new Refused(409, "One of you is already in a duel or has a challenge waiting.");
      await limit(db, `duel-challenge:${me}`, 600, 20, "That's a lot of challenges. Try again in a few minutes.");
      const { data, error } = await db.from("creature_duels").insert({ challenger: me, opponent, api }).select("*").single();
      if (error) throw error;
      return json({ duel: data }, 201);
    }
    case "answer": {
      const duel = await duelOf(db, body.duel);
      if (duel.opponent !== me) throw new Refused(403, "That challenge isn't for you.");
      if (duel.status === "pending" && Date.parse(duel.created_at) < Date.now() - PENDING_FOR) {
        await setStatus(db, duel, "pending", "expired");
        throw new Refused(409, "That challenge has expired.");
      }
      await setStatus(db, duel, "pending", body.accept === true ? "active" : "declined");
      return json({ ok: true });
    }
    case "cancel": {
      const duel = await duelOf(db, body.duel);
      if (duel.challenger !== me) throw new Refused(403, "That isn't your challenge.");
      await setStatus(db, duel, "pending", "cancelled");
      return json({ ok: true });
    }
    case "send": {
      const duel = await duelOf(db, body.duel);
      if (duel.status !== "active") throw new Refused(409, "That duel is over.");
      const kind = body.kind;
      const host = duel.challenger === me;
      if (!host && duel.opponent !== me) throw new Refused(403, "That isn't your duel.");
      if (kind === "turn" ? !host : kind === "team" || kind === "choice" ? host : true) throw new Refused(400, "That can't be sent.");
      if (!body.body || typeof body.body !== "object") throw new Refused(400, "Nothing to send.");
      if (JSON.stringify(body.body).length > MAX_BODY) throw new Refused(413, "That's too much to send.");
      const { data, error } = await db.from("creature_duel_events").insert({ duel_id: duel.id, sender: me, kind, body: body.body }).select("id").single();
      if (error) throw error;
      await db.from("creature_duels").update({ updated_at: new Date().toISOString() }).eq("id", duel.id);
      return json({ id: data.id }, 201);
    }
    case "end": {
      const duel = await duelOf(db, body.duel);
      if (duel.challenger !== me && duel.opponent !== me) throw new Refused(403, "That isn't your duel.");
      if (duel.status === "done") return json({ ok: true });
      const named = body.winner === "challenger" ? duel.challenger : body.winner === "opponent" ? duel.opponent : null;
      // The challenger runs the battle and says who won; the one challenged can only give up (the
      // challenger wins) or leave (nobody wins).
      if (duel.opponent === me && named === duel.opponent) throw new Refused(403, "The challenger's game says who won.");
      await setStatus(db, duel, "active", "done", { winner: named });
      if (named) {
        const { data: p } = await db.from("creature_players").select("duels_won").eq("id", named).single();
        await db.from("creature_players").update({ duels_won: (p?.duels_won ?? 0) + 1 }).eq("id", named);
      }
      return json({ ok: true });
    }
    default:
      throw new Refused(400, "What should happen?");
  }
});
