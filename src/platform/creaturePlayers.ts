import { isTauri, liveInBrowser } from "./env";
import { STORE_KEY, STORE_URL } from "./store";

/**
 * Creatures' player list (the built-in game), on the plugin store's Supabase project: table
 * `creature_players` (anyone may read it), written through the edge function `creatures-player`,
 * which hands out a player key on the first upload (kept in the keychain as `store:creatures-player`).
 * The browser build (dev, e2e) uses an in-memory fake (`__wn.fakePlayers`).
 */

/** A player's highest-level creature: ids and looks only, every client draws it from its own data. */
export interface BestCreature {
  speciesId: number;
  pokemonId: number;
  formId: number | null;
  gender: "male" | "female" | null;
  shiny: boolean;
  level: number;
  nickname: string | null;
}

export interface PlayerStats {
  battlesWon: number;
  duelsWon: number;
  caught: number;
  dexCaught: number;
  dexTotal: number;
  best: BestCreature | null;
}

export interface Player extends PlayerStats {
  id: string;
  name: string;
  number: number;
  updatedAt: string;
}

export interface PlayersApi {
  list(): Promise<Player[]>;
  /** Uploads your stats; answers a player key on the first upload of an id. */
  upload(me: { id: string; name: string; number: number }, stats: PlayerStats, key: string | null): Promise<{ playerKey?: string }>;
}

let api: PlayersApi | null = null;
export function playersApi(): PlayersApi {
  api ??= isTauri() || liveInBrowser() ? realPlayers() : fakePlayers;
  return api;
}

interface Row {
  id: string;
  name: string;
  number: number;
  battles_won: number;
  duels_won: number;
  caught: number;
  dex_caught: number;
  dex_total: number;
  best: BestCreature | null;
  updated_at: string;
}

async function call<T>(input: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(input, { ...init, headers: { apikey: STORE_KEY, ...init.headers } });
  } catch {
    throw new Error("Couldn't reach the player list. Check your internet connection.");
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok) {
    if (res.status >= 500) throw new Error("The player list is unavailable right now. Try again later.");
    throw new Error(body?.error ?? body?.message ?? `The player list answered ${res.status}.`);
  }
  return body as T;
}

function realPlayers(): PlayersApi {
  return {
    list: async () => (await call<Row[]>(`${STORE_URL}/rest/v1/creature_players?select=*&order=battles_won.desc,created_at.asc`)).map(fromRow),
    upload: (me, stats, key) =>
      call(`${STORE_URL}/functions/v1/creatures-player`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(key ? { "x-player-key": key } : {}) },
        body: JSON.stringify({ ...me, ...stats }),
      }),
  };
}

const fromRow = (r: Row): Player => ({
  id: r.id,
  name: r.name,
  number: r.number,
  battlesWon: r.battles_won,
  duelsWon: r.duels_won,
  caught: r.caught,
  dexCaught: r.dex_caught,
  dexTotal: r.dex_total,
  best: r.best,
  updatedAt: r.updated_at,
});

/** The browser build's list, behaving like the real one (keys included). e2e adds other players with `add`. */
export const fakePlayers = (() => {
  const players = new Map<string, { player: Player; key: string }>();
  return {
    uploads: 0,
    list: async () => [...players.values()].map((p) => ({ ...p.player })).sort((a, b) => b.battlesWon - a.battlesWon),
    async upload(me: { id: string; name: string; number: number }, stats: PlayerStats, key: string | null) {
      this.uploads++;
      const existing = players.get(me.id);
      if (existing && existing.key !== key) throw new Error("This player belongs to another computer.");
      const playerKey = existing?.key ?? `fck_fake_${Math.random().toString(36).slice(2)}`;
      const player = existing?.player ?? { id: me.id, name: me.name, number: me.number };
      players.set(me.id, { player: { ...player, ...stats, updatedAt: new Date().toISOString() } as Player, key: playerKey });
      return existing ? {} : { playerKey };
    },
    /** Another player, as their computer would have uploaded them. */
    add(player: Omit<Player, "updatedAt">) {
      players.set(player.id, { player: { ...player, updatedAt: new Date().toISOString() }, key: "someone-else" });
    },
    get(id: string) {
      return players.get(id)?.player ?? null;
    },
  };
})();
