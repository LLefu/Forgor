import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { listOwned, type PlacedCreature } from "@/data/creatures";
import { secrets } from "@/platform/secrets";
import { playersApi, type BestCreature, type Player, type PlayerStats } from "@/platform/creaturePlayers";
import { dexFor, NO_LAYER, PLUGIN, useCreatures } from "./state";
import { loadCollection, useCollection } from "./collection";

/**
 * Multiplayer, step 1: the player list. Every trainer's stats are uploaded to the shared list
 * (platform/creaturePlayers.ts) at start, after every battle and every `SYNC_EVERY`; the list is
 * read when it's opened. Your own counters (battles won, creatures caught) are kept in plugin
 * storage `stats`: the save can't tell them (a creature that evolved, or left, is still a catch).
 */

export const SYNC_EVERY = 15 * 60_000;
const KEY_NAME = "store:creatures-player";

/** Your player key (null before the first upload). */
export const playerKey = () => secrets().get(KEY_NAME);

export interface Counters {
  battlesWon: number;
  caught: number;
}

export function readCounters(v: unknown): Counters | null {
  if (!v || typeof v !== "object") return null;
  const c = v as Partial<Counters>;
  const n = (x: unknown) => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : 0);
  return { battlesWon: n(c.battlesWon), caught: n(c.caught) };
}

/** Saves from before the counters: the creatures caught in the wild that you still have. */
async function loadCounters(): Promise<Counters> {
  const saved = readCounters(await getPluginValue<unknown>(PLUGIN, "stats", null));
  if (saved) return saved;
  const start = { battlesWon: 0, caught: (await listOwned()).filter((c) => c.origin === "wild").length };
  await setPluginValue(PLUGIN, "stats", start);
  return start;
}

let counting: Promise<unknown> = Promise.resolve();
/** Counts a battle's end: won (beaten or caught) and caught. One at a time, so two quick ends both count. */
export function countBattle(result: { won: boolean; caught: boolean }) {
  counting = counting.then(async () => {
    const c = await loadCounters();
    await setPluginValue(PLUGIN, "stats", { battlesWon: c.battlesWon + (result.won ? 1 : 0), caught: c.caught + (result.caught ? 1 : 0) });
  });
  return counting;
}

/** Your highest-level creature (team before PC, then the one you've had longest). */
export function bestOf(owned: PlacedCreature[]): BestCreature | null {
  const order = (c: PlacedCreature) => (c.at.place === "team" ? 0 : 1);
  const best = owned.filter((c) => !c.egg).sort((a, b) => b.level - a.level || order(a) - order(b) || a.caughtAt.localeCompare(b.caughtAt))[0];
  if (!best) return null;
  return {
    speciesId: best.speciesId,
    pokemonId: best.pokemonId,
    formId: best.formId ?? null,
    gender: best.gender === "male" || best.gender === "female" ? best.gender : null,
    shiny: best.shiny,
    level: best.level,
    nickname: best.nickname?.trim() || null,
  };
}

/** The Dex's size: the API's species. */
async function dexTotal(): Promise<number> {
  try {
    return (await dexFor(useCreatures.getState().api).all("pokemon-species")).length;
  } catch {
    return 0;
  }
}

export async function myStats(): Promise<PlayerStats> {
  const [counters, owned, total] = await Promise.all([loadCounters(), listOwned(), dexTotal(), loadCollection()]);
  return {
    battlesWon: counters.battlesWon,
    duelsWon: 0,
    caught: counters.caught,
    dexCaught: useCollection.getState().caught.size,
    dexTotal: total,
    best: bestOf(owned),
  };
}

/** The list as last read (null = not yet). Open/picked are in `useCreatures` (`playersOpen`, `player`). */
export const usePlayers = create<{ players: Player[] | null; loading: boolean; error: string | null }>(() => ({
  players: null,
  loading: false,
  error: null,
}));

let syncing: Promise<void> | null = null;
let again = false;
/** Uploads your stats (nothing before you're a trainer). Calls meanwhile run once more after it. */
export function syncPlayer(): Promise<void> {
  if (syncing) {
    again = true;
    return syncing;
  }
  syncing = (async () => {
    try {
      do {
        again = false;
        const me = useCreatures.getState().trainer;
        if (!me) return;
        const stats = await myStats();
        const key = await secrets().get(KEY_NAME);
        const answer = await playersApi().upload(me, stats, key);
        if (answer.playerKey) await secrets().set(KEY_NAME, answer.playerKey);
        // Your own row follows at once when the list is open.
        usePlayers.setState((s) => ({
          players: s.players && (s.players.some((p) => p.id === me.id) ? s.players.map((p) => (p.id === me.id ? { ...p, ...stats } : p)) : s.players),
        }));
      } while (again);
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}

/** Fetches the list (opening it, or its refresh button). */
export async function loadPlayers() {
  usePlayers.setState({ loading: true, error: null });
  try {
    await syncPlayer().catch((e: unknown) => console.warn("Couldn't upload your Creatures stats", e));
    usePlayers.setState({ players: await playersApi().list(), loading: false });
  } catch (e) {
    usePlayers.setState({ loading: false, error: e instanceof Error ? e.message : String(e) });
  }
}

export const openPlayers = () => {
  useCreatures.setState({ ...NO_LAYER, playersOpen: true, player: null });
  void loadPlayers();
};
export const closePlayers = () => useCreatures.setState({ playersOpen: false });

/** The plugin's `start`: upload now, then every `SYNC_EVERY`. Fails quietly (a console warning): it's a game. */
export function startPlayers(): () => void {
  // Counters first, so a save from before them counts its catches before the next battle adds one.
  void loadCounters().catch(() => {});
  const sync = () => void syncPlayer().catch((e: unknown) => console.warn("Couldn't upload your Creatures stats", e));
  // After the trainer is known (loadCreatures loads it); becoming one syncs by itself.
  const off = useCreatures.subscribe((s, before) => {
    if (s.trainer && s.trainer.id !== before.trainer?.id) sync();
  });
  if (useCreatures.getState().trainer) sync();
  const timer = window.setInterval(sync, SYNC_EVERY);
  return () => {
    off();
    window.clearInterval(timer);
  };
}
