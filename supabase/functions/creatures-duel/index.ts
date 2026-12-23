// POST { action, player, … } with the player's key in `x-player-key`: duels between Crinkle players.
//   challenge { opponent, api }      → { duel }   (pending; the other player has PENDING_FOR to answer)
//   answer    { duel, accept }       → { ok }     (the one challenged: active or declined)
//   cancel    { duel }               → { ok }     (the challenger, while pending)
//   send      { duel, kind, body }   → { id }     (team / choice: the one challenged; turn: the challenger, who runs the battle)
//   end       { duel, winner }       → { ok }     (winner "challenger" | "opponent" | null: see below)
// A duel changes nothing in anyone's save; the winner's duels_won goes up by one.
//
// Trades use the same sessions (`kind: "trade"`, from challenge { …, kind }): both players send
// offers (a crinkle or none, up to four item stacks, coins) and yeses (confirm { yes, mine, theirs }: the two offers' event ids), then
//   trade-end { duel, complete }     → { ok }     (complete: only once both said yes to the latest
//                                                  two offers; done = each game swaps; else cancelled)
//
// A duel with three or four players is one session per invited player (`kind: "team"`, from challenge
// { …, kind, group, info }): the inviter is the challenger of up to three with the same `group`; `info` says
// who's asked to sit where. Answering, cancelling and sending work the same; `end` only leaves it (nobody wins), and
//   team-end  { group, won }         → { ok }     (the inviter, who runs the battle: over for all of them; `won` =
//                                                  the players of the winning side, each duels_won goes up by one)
import { admin, caller, json, limit, Refused, serve } from "../_shared/store.ts";
import { offerOk, player, UUID } from "../_shared/creatures.ts";

const PENDING_FOR = 2 * 60_000;
/** An active duel nobody sent anything in for this long is over (someone closed Forgor). */
const IDLE_FOR = 10 * 60_000;
const MAX_BODY = 100_000;
/** Four places, one of them the inviter's. */
const MAX_GROUP = 3;
const MAX_INFO = 2_000;

type Db = ReturnType<typeof admin>;
interface Duel {
  id: string;
  kind: string;
  group_id: string | null;
  challenger: string;
  opponent: string;
  status: string;
  created_at: string;
  updated_at: string;
}

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** Turns are kept this long; a trade's offers longer, so a game that was closed when it completed can still swap (the game looks back as far: doneTrades). */
const KEEP_DUEL = 2 * 86_400_000;
const KEEP_TRADE = 30 * 86_400_000;

/** Pending ones past their time expire, silent active ones end without a winner; old turns go. */
async function tidy(db: Db) {
  await db.from("creature_duels").update({ status: "expired", updated_at: new Date().toISOString() }).eq("status", "pending").lt("created_at", ago(PENDING_FOR));
  await db.from("creature_duels").update({ status: "done", updated_at: new Date().toISOString() }).eq("status", "active").in("kind", ["duel", "team"]).lt("updated_at", ago(IDLE_FOR));
  await db.from("creature_duels").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("status", "active").eq("kind", "trade").lt("updated_at", ago(IDLE_FOR));
  for (const [kind, keep] of [["duel", KEEP_DUEL], ["team", KEEP_DUEL], ["trade", KEEP_TRADE]] as const) {
    const { data: old } = await db.from("creature_duels").select("id").eq("kind", kind).neq("status", "active").neq("status", "pending").lt("updated_at", ago(keep)).limit(200);
    if (old?.length) await db.from("creature_duel_events").delete().in("duel_id", old.map((d) => d.id));
  }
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

/** Both players said yes to each one's latest offer (the game's game/trade.ts#agreement, the same way). */
function agreed(events: { id: number; sender: string; kind: string; body: Record<string, unknown> }[], a: string, b: string) {
  const offer = new Map<string, number>();
  const confirm = new Map<string, Record<string, unknown>>();
  for (const e of events) {
    if (e.kind === "offer") offer.set(e.sender, e.id);
    if (e.kind === "confirm") confirm.set(e.sender, e.body);
  }
  const fits = (me: string, them: string) => {
    const c = confirm.get(me);
    return !!c && c.yes === true && c.mine === offer.get(me) && c.theirs === offer.get(them);
  };
  return offer.has(a) && offer.has(b) && fits(a, b) && fits(b, a);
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
      const kind = body.kind === "trade" || body.kind === "team" ? body.kind : "duel";
      const group = kind === "team" && typeof body.group === "string" && UUID.test(body.group) ? body.group.toLowerCase() : null;
      if (kind === "team" && (!group || !body.info || typeof body.info !== "object" || JSON.stringify(body.info).length > MAX_INFO)) throw new Refused(400, "Who sits where?");
      const { data: open } = await db
        .from("creature_duels")
        .select("challenger, opponent, group_id")
        .in("status", ["pending", "active"])
        .or(`challenger.in.(${me},${opponent}),opponent.in.(${me},${opponent})`)
        .limit(10);
      // The inviter's other invitations to the same duel don't count: up to three players are asked.
      const own = (open ?? []).filter((d) => group && d.group_id === group && d.challenger === me && d.opponent !== opponent);
      if (own.length < (open?.length ?? 0)) throw new Refused(409, "One of you is already in a duel or a trade, or has a request waiting.");
      if (own.length >= MAX_GROUP) throw new Refused(409, "There are only four places.");
      await limit(db, `duel-challenge:${me}`, 600, 20, "That's a lot of challenges. Try again in a few minutes.");
      const { data, error } = await db.from("creature_duels").insert({ challenger: me, opponent, api, kind, ...(group ? { group_id: group, info: body.info } : {}) }).select("*").single();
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
      if (duel.kind === "trade") {
        // Either player sends offers and yeses.
        if (kind !== "offer" && kind !== "confirm") throw new Refused(400, "That can't be sent.");
        const b = body.body as Record<string, unknown> | null;
        if (kind === "offer" && !offerOk(b)) throw new Refused(400, "That offer can't be traded.");
        if (kind === "confirm" && (typeof b?.yes !== "boolean" || !Number.isInteger(b?.mine) || !Number.isInteger(b?.theirs))) throw new Refused(400, "Yes or no?");
      } else if (kind === "turn" ? !host : kind === "team" || kind === "choice" ? host : true) throw new Refused(400, "That can't be sent.");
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
      if (duel.kind === "trade") throw new Refused(400, "That's a trade.");
      if (duel.status === "done") return json({ ok: true });
      if (duel.kind === "team" && body.winner) throw new Refused(400, "The inviter's game says who won.");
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
    case "team-end": {
      const group = typeof body.group === "string" ? body.group.toLowerCase() : "";
      if (!UUID.test(group)) throw new Refused(400, "Which duel?");
      const { data, error } = await db.from("creature_duels").select("*").eq("group_id", group).eq("challenger", me).in("status", ["pending", "active"]);
      if (error) throw error;
      const rows = (data ?? []) as Duel[];
      // Already over (or not the caller's).
      if (!rows.length) return json({ ok: true });
      const won = [...new Set(Array.isArray(body.won) ? body.won.map((x) => String(x).toLowerCase()) : [])];
      const playing = [me, ...rows.filter((d) => d.status === "active").map((d) => d.opponent)];
      // One side of it: someone always loses, and only who was in it wins.
      if (won.length && (playing.length < 3 || won.length > 2 || won.length >= playing.length || won.some((id) => !playing.includes(id)))) throw new Refused(400, "They weren't in this duel.");
      let ended = 0;
      for (const d of rows) {
        const winner = won.includes(d.opponent) ? d.opponent : won.includes(me) ? me : null;
        const next = d.status === "active" ? { status: "done", winner } : { status: "cancelled" };
        const { data: done, error: e } = await db.from("creature_duels").update({ ...next, updated_at: new Date().toISOString() }).eq("id", d.id).eq("status", d.status).select("id");
        if (e) throw e;
        ended += d.status === "active" ? (done?.length ?? 0) : 0;
      }
      // Counted once: a second call finds nothing left to end.
      if (ended)
        for (const id of won) {
          const { data: p } = await db.from("creature_players").select("duels_won").eq("id", id).single();
          await db.from("creature_players").update({ duels_won: (p?.duels_won ?? 0) + 1 }).eq("id", id);
        }
      return json({ ok: true });
    }
    case "trade-end": {
      const duel = await duelOf(db, body.duel);
      if (duel.challenger !== me && duel.opponent !== me) throw new Refused(403, "That isn't your trade.");
      if (duel.kind !== "trade") throw new Refused(400, "That's a duel.");
      const complete = body.complete === true;
      if (duel.status === (complete ? "done" : "cancelled")) return json({ ok: true });
      if (complete) {
        const { data: events, error } = await db.from("creature_duel_events").select("id, sender, kind, body").eq("duel_id", duel.id).order("id");
        if (error) throw error;
        if (!agreed(events ?? [], duel.challenger, duel.opponent)) throw new Refused(409, "You haven't both said yes to these two yet.");
      }
      await setStatus(db, duel, "active", complete ? "done" : "cancelled");
      return json({ ok: true });
    }
    default:
      throw new Refused(400, "What should happen?");
  }
});
