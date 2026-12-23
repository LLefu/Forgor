// POST { action, … } with `Authorization: Bearer <access token>` of a Supabase account in
// creature_admins: the Crinkle admin panel (crinkle repo, admin/). Every change is logged with what
// was there before. A player's save itself is on their computer: this only sees the copy.
import { admin, caller, json, limit, Refused, serve } from "../_shared/store.ts";
import { UUID } from "../_shared/creatures.ts";
import { readGift, readSettings } from "../_shared/creature-admin.ts";

type Db = ReturnType<typeof admin>;

/** The signed-in admin's id; anyone else is refused. */
async function whoIs(db: Db, req: Request): Promise<string> {
  const token = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
  const { data } = token ? await db.auth.getUser(token) : { data: { user: null } };
  if (!data.user) throw new Refused(401, "Sign in first.");
  const { data: row, error } = await db.from("creature_admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
  if (error) throw error;
  if (!row) throw new Refused(403, "This account isn't an admin.");
  return data.user.id;
}

async function playerOf(db: Db, v: unknown) {
  if (typeof v !== "string" || !UUID.test(v)) throw new Refused(400, "Which player?");
  const { data, error } = await db.from("creature_players").select("*").eq("id", v).maybeSingle();
  if (error) throw error;
  if (!data) throw new Refused(404, "That player isn't in the list any more.");
  return data;
}

const must = <T>({ data, error }: { data: T; error: unknown }): T => {
  if (error) throw error;
  return data;
};

serve(async (req) => {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const db = admin();
  await limit(db, `creatures-admin:${await caller(req)}`, 600, 600, "Too many requests from here for now. Try again later.");
  const me = await whoIs(db, req);
  const log = async (action: string, player: { id: string; name: string } | null, before: unknown, after: unknown) =>
    must(await db.from("creature_admin_log").insert({ admin_id: me, action, player_id: player?.id ?? null, player_name: player?.name ?? null, before, after }));

  switch (body.action) {
    case "overview": {
      const [players, saves, gifts, sessions, settings] = await Promise.all([
        db.from("creature_players").select("*").order("created_at"),
        db.from("creature_saves").select("player_id, coins, updated_at"),
        db.from("creature_gifts").select("player_id").is("received_at", null),
        db.from("creature_duels").select("*").in("status", ["pending", "active"]).order("created_at"),
        db.from("creature_settings").select("values, updated_at").eq("id", 1).single(),
      ]);
      return json({ players: must(players), saves: must(saves), waiting: must(gifts), sessions: must(sessions), settings: must(settings) });
    }
    case "player": {
      const player = await playerOf(db, body.player);
      const [save, gifts] = await Promise.all([
        db.from("creature_saves").select("*").eq("player_id", player.id).maybeSingle(),
        db.from("creature_gifts").select("*").eq("player_id", player.id).order("created_at", { ascending: false }).limit(50),
      ]);
      return json({ player, save: must(save), gifts: must(gifts) });
    }
    case "gift": {
      const player = await playerOf(db, body.player);
      const gift = readGift(body.gift);
      if (!gift) throw new Refused(400, "Pick coins or items to send.");
      // The panel's own id: pressing Send again after a lost answer doesn't send it twice.
      if (typeof body.id !== "string" || !UUID.test(body.id)) throw new Refused(400, "Which gift?");
      const { error } = await db.from("creature_gifts").insert({ id: body.id, player_id: player.id, ...gift });
      if (error?.code === "23505") return json({ ok: true });
      if (error) throw error;
      await log("gift", player, null, gift);
      return json({ ok: true }, 201);
    }
    case "edit": {
      const player = await playerOf(db, body.player);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 12) throw new Refused(400, "A trainer name has 1 to 12 characters.");
      const wins = body.duelsWon;
      if (typeof wins !== "number" || !Number.isInteger(wins) || wins < 0 || wins > 1_000_000) throw new Refused(400, "Duel wins must be a whole number.");
      must(await db.from("creature_players").update({ name, duels_won: wins }).eq("id", player.id));
      await log("edit", player, { name: player.name, duelsWon: player.duels_won }, { name, duelsWon: wins });
      return json({ ok: true });
    }
    case "remove": {
      const player = await playerOf(db, body.player);
      const save = must(await db.from("creature_saves").select("*").eq("player_id", player.id).maybeSingle());
      // Logged first, with everything known: the row takes the copy and the gifts with it.
      await log("remove", player, { player, save }, null);
      must(await db.from("creature_players").delete().eq("id", player.id));
      return json({ ok: true });
    }
    case "cancel-session": {
      if (typeof body.session !== "string" || !UUID.test(body.session)) throw new Refused(400, "Which duel?");
      const duel = must(await db.from("creature_duels").select("kind, status").eq("id", body.session).maybeSingle());
      // What each game listens for: a running duel ends "done" without a winner, the rest "cancelled".
      const status = duel && duel.kind !== "trade" && duel.status === "active" ? "done" : "cancelled";
      const rows = duel && must(await db.from("creature_duels").update({ status, updated_at: new Date().toISOString() }).eq("id", body.session).eq("status", duel.status).in("status", ["pending", "active"]).select("*"));
      if (!rows?.length) throw new Refused(409, "That one is already over.");
      await log("cancel-session", null, rows[0], null);
      return json({ ok: true });
    }
    case "settings": {
      const read = readSettings(body.values);
      if ("error" in read) throw new Refused(400, read.error);
      const before = must(await db.from("creature_settings").select("values").eq("id", 1).single());
      must(await db.from("creature_settings").update({ values: read.values, updated_at: new Date().toISOString() }).eq("id", 1));
      await log("settings", null, before?.values ?? {}, read.values);
      return json({ ok: true, values: read.values });
    }
    case "log":
      return json({ log: must(await db.from("creature_admin_log").select("id, action, player_id, player_name, before, after, created_at").order("id", { ascending: false }).limit(200)) });
    default:
      throw new Refused(400, "What should happen?");
  }
});
