import { isTauri } from "./env";
import { STORE_KEY, STORE_URL } from "./store";

/**
 * Creatures duels (the built-in game), on the plugin store's Supabase project: tables
 * `creature_duels` / `creature_duel_events` (anyone reads), written through the edge function
 * `creatures-duel` with the player's key. Realtime brings who's online (presence on the channel
 * `creatures-lobby`) and the duels' changes at once; duelState.ts also polls, in case it can't connect.
 * The browser build (dev, e2e) uses an in-memory fake (`__wn.fakeDuels`) that tests play the other player through.
 */

export type DuelStatus = "pending" | "declined" | "cancelled" | "expired" | "active" | "done";
export type Presence = "online" | "away";

export interface DuelRow {
  id: string;
  challenger: string;
  opponent: string;
  api: string;
  status: DuelStatus;
  winner: string | null;
  createdAt: string;
  updatedAt: string;
}

export type DuelEventKind = "team" | "choice" | "turn";
export interface DuelEvent {
  id: number;
  duelId: string;
  sender: string;
  kind: DuelEventKind;
  body: unknown;
}

/** Who's calling: their id and the key the player list handed out. */
export interface Caller {
  id: string;
  key: string;
}

export interface Live {
  /** Your own status for the others. */
  setStatus(status: Presence): void;
  /** Turns of this duel come in through `onEvent` (null = none). */
  watch(duelId: string | null): void;
  stop(): void;
}

export interface LiveHandlers {
  presence(players: Record<string, Presence>): void;
  duel(row: DuelRow): void;
  event(event: DuelEvent): void;
}

export interface DuelsApi {
  challenge(me: Caller, opponent: string, api: string): Promise<DuelRow>;
  answer(me: Caller, duel: string, accept: boolean): Promise<void>;
  cancel(me: Caller, duel: string): Promise<void>;
  send(me: Caller, duel: string, kind: DuelEventKind, body: unknown): Promise<void>;
  end(me: Caller, duel: string, winner: "challenger" | "opponent" | null): Promise<void>;
  /** Your pending and active duels. */
  mine(player: string): Promise<DuelRow[]>;
  get(duel: string): Promise<DuelRow | null>;
  events(duel: string, after: number): Promise<DuelEvent[]>;
  connect(player: string, status: Presence, on: LiveHandlers): Live;
}

let api: DuelsApi | null = null;
export function duelsApi(): DuelsApi {
  api ??= isTauri() ? realDuels() : fakeDuels;
  return api;
}

// ---------------------------------------------------------------- Supabase

interface Row {
  id: string;
  challenger: string;
  opponent: string;
  api: string;
  status: DuelStatus;
  winner: string | null;
  created_at: string;
  updated_at: string;
}
interface EventRow {
  id: number;
  duel_id: string;
  sender: string;
  kind: DuelEventKind;
  body: unknown;
}

const fromRow = (r: Row): DuelRow => ({ id: r.id, challenger: r.challenger, opponent: r.opponent, api: r.api, status: r.status, winner: r.winner, createdAt: r.created_at, updatedAt: r.updated_at });
const fromEvent = (r: EventRow): DuelEvent => ({ id: r.id, duelId: r.duel_id, sender: r.sender, kind: r.kind, body: r.body });

async function call<T>(input: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(input, { ...init, headers: { apikey: STORE_KEY, ...init.headers } });
  } catch {
    throw new Error("Couldn't reach the duel server. Check your internet connection.");
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok) {
    if (res.status >= 500) throw new Error("Duels are unavailable right now. Try again later.");
    throw new Error(body?.error ?? body?.message ?? `The duel server answered ${res.status}.`);
  }
  return body as T;
}

function realDuels(): DuelsApi {
  const fn = (me: Caller, action: string, args: Record<string, unknown>) =>
    call<Record<string, unknown>>(`${STORE_URL}/functions/v1/creatures-duel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-player-key": me.key },
      body: JSON.stringify({ action, player: me.id, ...args }),
    });
  const rest = (path: string) => call<unknown>(`${STORE_URL}/rest/v1/${path}`);
  return {
    challenge: async (me, opponent, a) => fromRow((await fn(me, "challenge", { opponent, api: a })).duel as Row),
    answer: async (me, duel, accept) => void (await fn(me, "answer", { duel, accept })),
    cancel: async (me, duel) => void (await fn(me, "cancel", { duel })),
    send: async (me, duel, kind, body) => void (await fn(me, "send", { duel, kind, body })),
    end: async (me, duel, winner) => void (await fn(me, "end", { duel, winner })),
    mine: async (player) => ((await rest(`creature_duels?select=*&status=in.(pending,active)&or=(challenger.eq.${player},opponent.eq.${player})&order=created_at.desc`)) as Row[]).map(fromRow),
    get: async (duel) => ((await rest(`creature_duels?select=*&id=eq.${duel}`)) as Row[]).map(fromRow)[0] ?? null,
    events: async (duel, after) => ((await rest(`creature_duel_events?select=*&duel_id=eq.${duel}&id=gt.${after}&order=id.asc`)) as EventRow[]).map(fromEvent),
    connect: (player, status, on) => connectRealtime(player, status, on),
  };
}

/** Presence and changes over Supabase Realtime (loaded only when used). */
function connectRealtime(player: string, first: Presence, on: LiveHandlers): Live {
  let status = first;
  let stopped = false;
  let client: import("@supabase/realtime-js").RealtimeClient | null = null;
  let lobby: import("@supabase/realtime-js").RealtimeChannel | null = null;
  let duelChannel: import("@supabase/realtime-js").RealtimeChannel | null = null;
  let watching: string | null = null;
  const ready = import("@supabase/realtime-js").then(({ RealtimeClient }) => {
    if (stopped) return;
    client = new RealtimeClient(`${STORE_URL.replace(/^http/, "ws")}/realtime/v1`, { params: { apikey: STORE_KEY } });
    lobby = client.channel("creatures-lobby", { config: { presence: { key: player } } });
    lobby
      .on("presence", { event: "sync" }, () => {
        const state = lobby!.presenceState<{ status?: Presence }>();
        const players: Record<string, Presence> = {};
        for (const [id, metas] of Object.entries(state)) players[id] = metas.some((m) => m.status === "online") ? "online" : "away";
        on.presence(players);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "creature_duels", filter: `opponent=eq.${player}` }, (p) => p.new && on.duel(fromRow(p.new as Row)))
      .on("postgres_changes", { event: "*", schema: "public", table: "creature_duels", filter: `challenger=eq.${player}` }, (p) => p.new && on.duel(fromRow(p.new as Row)))
      .subscribe((s) => {
        if (s === "SUBSCRIBED") void lobby?.track({ status });
      });
    watchDuel(watching);
  });
  const watchDuel = (duel: string | null) => {
    if (!client) return;
    if (duelChannel) void client.removeChannel(duelChannel);
    duelChannel = null;
    if (!duel) return;
    duelChannel = client
      .channel(`creatures-duel-${duel}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "creature_duel_events", filter: `duel_id=eq.${duel}` }, (p) => on.event(fromEvent(p.new as EventRow)))
      .subscribe();
  };
  ready.catch((e: unknown) => console.warn("[creatures] Realtime didn't start; duels poll instead", e));
  return {
    setStatus(next) {
      status = next;
      void lobby?.track({ status });
    },
    watch(duel) {
      watching = duel;
      watchDuel(duel);
    },
    stop() {
      stopped = true;
      void client?.removeAllChannels();
      client?.disconnect();
    },
  };
}

// ---------------------------------------------------------------- browser fake

type FakeLive = LiveHandlers & { player: string; watching: string | null };

/**
 * One in-memory server for this page, behaving like the real one. e2e plays the other player with
 * `online`, `challenge(from, to)`, `answer`, `send(from, …)` and reads `duels` / `eventsOf`.
 */
export const fakeDuels = (() => {
  const duels = new Map<string, DuelRow>();
  const events: DuelEvent[] = [];
  const presence: Record<string, Presence> = {};
  const lives = new Set<FakeLive>();
  let nextEvent = 1;
  const now = () => new Date().toISOString();
  const tellPresence = () => lives.forEach((l) => l.presence({ ...presence }));
  const tellDuel = (d: DuelRow) => lives.forEach((l) => (d.challenger === l.player || d.opponent === l.player) && l.duel({ ...d }));
  const busy = (id: string) => [...duels.values()].some((d) => (d.status === "pending" || d.status === "active") && (d.challenger === id || d.opponent === id));
  const need = (id: string) => {
    const d = duels.get(id);
    if (!d) throw new Error("That duel doesn't exist.");
    return d;
  };
  const set = (d: DuelRow, status: DuelStatus, winner: string | null = d.winner) => {
    Object.assign(d, { status, winner, updatedAt: now() });
    tellDuel(d);
  };
  const challenge = (from: string, to: string, a = "") => {
    if (from === to) throw new Error("Who do you want to duel?");
    if (busy(from) || busy(to)) throw new Error("One of you is already in a duel or has a challenge waiting.");
    const d: DuelRow = { id: crypto.randomUUID(), challenger: from, opponent: to, api: a, status: "pending", winner: null, createdAt: now(), updatedAt: now() };
    duels.set(d.id, d);
    tellDuel(d);
    return { ...d };
  };
  const answer = (by: string, id: string, accept: boolean) => {
    const d = need(id);
    if (d.opponent !== by) throw new Error("That challenge isn't for you.");
    if (d.status !== "pending") throw new Error("That duel has moved on.");
    set(d, accept ? "active" : "declined");
  };
  const send = (by: string, id: string, kind: DuelEventKind, body: unknown) => {
    const d = need(id);
    if (d.status !== "active") throw new Error("That duel is over.");
    const host = d.challenger === by;
    if (kind === "turn" ? !host : host) throw new Error("That can't be sent.");
    const e: DuelEvent = { id: nextEvent++, duelId: id, sender: by, kind, body: JSON.parse(JSON.stringify(body)) };
    events.push(e);
    lives.forEach((l) => l.watching === id && l.event(e));
  };
  const end = (by: string, id: string, winner: "challenger" | "opponent" | null) => {
    const d = need(id);
    if (d.status === "done") return;
    if (d.status !== "active") throw new Error("That duel has moved on.");
    if (d.opponent === by && winner === "opponent") throw new Error("The challenger's game says who won.");
    set(d, "done", winner === "challenger" ? d.challenger : winner === "opponent" ? d.opponent : null);
  };
  const api: DuelsApi = {
    challenge: async (me, opponent, a) => challenge(me.id, opponent, a),
    answer: async (me, duel, accept) => answer(me.id, duel, accept),
    cancel: async (me, duel) => {
      const d = need(duel);
      if (d.challenger === me.id && d.status === "pending") set(d, "cancelled");
    },
    send: async (me, duel, kind, body) => send(me.id, duel, kind, body),
    end: async (me, duel, winner) => end(me.id, duel, winner),
    mine: async (player) => [...duels.values()].filter((d) => (d.status === "pending" || d.status === "active") && (d.challenger === player || d.opponent === player)).map((d) => ({ ...d })),
    get: async (duel) => (duels.has(duel) ? { ...duels.get(duel)! } : null),
    events: async (duel, after) => events.filter((e) => e.duelId === duel && e.id > after),
    connect(player, status, on) {
      const live: FakeLive = { ...on, player, watching: null };
      lives.add(live);
      presence[player] = status;
      queueMicrotask(tellPresence);
      return {
        setStatus(next) {
          presence[player] = next;
          tellPresence();
        },
        watch(duel) {
          live.watching = duel;
        },
        stop() {
          lives.delete(live);
          delete presence[player];
          tellPresence();
        },
      };
    },
  };
  return {
    ...api,
    /** Tests: another player's status (null = gone). */
    online(player: string, status: Presence | null) {
      if (status) presence[player] = status;
      else delete presence[player];
      tellPresence();
    },
    /** Tests: the other player's side of things. */
    challengeAs: (from: string, to: string) => challenge(from, to),
    answerAs: (by: string, duel: string, accept: boolean) => answer(by, duel, accept),
    sendAs: (by: string, duel: string, kind: DuelEventKind, body: unknown) => send(by, duel, kind, body),
    endAs: (by: string, duel: string, winner: "challenger" | "opponent" | null) => end(by, duel, winner),
    duels: () => [...duels.values()].map((d) => ({ ...d })),
    eventsOf: (duel: string) => events.filter((e) => e.duelId === duel),
    presence: () => ({ ...presence }),
  };
})();
