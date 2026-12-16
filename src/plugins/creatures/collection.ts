import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { queryClient } from "@/app/queries";
import { listOwned } from "@/data/creatures";
import { useEncounters } from "./encounterState";
import { PLUGIN } from "./state";
import { SAVE_KEY, idOf } from "./shared";

/** How the Dex names a species you haven't seen. */
export const UNKNOWN_NAME = "-----";

/**
 * The Dex as you've filled it in, like the games: a species is **seen** once you've met it (a wild
 * creature showing itself), **caught** once you've had it (a starter, a catch, an evolution).
 * Caught stays caught, also if it leaves you later. Species ids, plugin storage `dex`.
 *
 * `mode`: the Dex (only the Dex: a creature's info button always shows its whole entry) shows your collection (unseen = blank, seen = name, picture and types,
 * caught = everything), or everything the API has.
 */
export type DexMode = "collection" | "all";
export type Known = "unseen" | "seen" | "caught";

interface Saved {
  seen: number[];
  caught: number[];
  mode: DexMode;
}

export const useCollection = create<{ loaded: boolean; seen: Set<number>; caught: Set<number>; mode: DexMode }>(() => ({
  loaded: false,
  seen: new Set(),
  caught: new Set(),
  mode: "collection",
}));

const ids = (v: unknown) => (Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n) && n > 0) : []);

let loading: Promise<void> | null = null;
export function loadCollection() {
  loading ??= getPluginValue<Partial<Saved> | null>(PLUGIN, "dex", null).then(async (s) => {
    const caught = new Set(ids(s?.caught));
    // Saves from before the Dex kept a record: what you have counts as caught.
    for (const c of await listOwned()) if (!c.egg) caught.add(c.speciesId);
    useCollection.setState({
      loaded: true,
      caught,
      seen: new Set([...ids(s?.seen), ...caught]),
      mode: s?.mode === "all" ? "all" : "collection",
    });
    await save();
  });
  return loading;
}

function save() {
  const { seen, caught, mode } = useCollection.getState();
  return setPluginValue(PLUGIN, "dex", { seen: [...seen], caught: [...caught], mode });
}

function mark(species: number[], caught: boolean) {
  const s = useCollection.getState();
  if (!s.loaded) return;
  const fresh = species.filter((id) => id > 0 && !(caught ? s.caught : s.seen).has(id));
  if (!fresh.length) return;
  const seen = new Set([...s.seen, ...fresh]);
  useCollection.setState(caught ? { seen, caught: new Set([...s.caught, ...fresh]) } : { seen });
  void save();
}

export const markSeen = (...species: number[]) => mark(species, false);
export const markCaught = (...species: number[]) => mark(species, true);

export function setDexMode(mode: DexMode) {
  useCollection.setState({ mode });
  void save();
}

/** What the Dex may show of a species: everything in "all" mode, or with `full` (an info button's entry). */
export function useKnown(species: number | null | undefined, full = false): Known {
  return useCollection((s) => (full || s.mode === "all" ? "caught" : species == null ? "unseen" : s.caught.has(species) ? "caught" : s.seen.has(species) ? "seen" : "unseen"));
}

/**
 * Lists of creatures (a move's "learned by", an ability's holders) in collection mode: only the
 * ones you've seen. A creature link's id is its species' for the default form; other forms (PokeAPI
 * numbers them from 10001) don't match a species and stay hidden.
 */
export function useSeenOnly() {
  const all = useCollection((s) => s.mode === "all");
  const seen = useCollection((s) => s.seen);
  return <T extends { pokemon: { url: string } }>(links: T[]) => (all ? links : links.filter((l) => seen.has(idOf(l.pokemon.url))));
}

/**
 * Keeps the record (the plugin's `start`): every species in your save is caught (starter, catches,
 * evolutions, hatched eggs, whichever way it got there; an egg not yet), a wild creature that shows itself is seen.
 */
export function startCollection(): () => void {
  void loadCollection().then(() => markSeen(useEncounters.getState().current?.creature.speciesId ?? 0));
  const offSave = queryClient.getQueryCache().subscribe((e) => {
    if (e.type !== "updated" || e.action.type !== "success" || e.query.queryKey[0] !== SAVE_KEY[0]) return;
    const owned = e.query.state.data as { speciesId: number; egg?: unknown }[] | undefined;
    // An egg's species counts once it hatches.
    if (owned) markCaught(...owned.filter((c) => !c.egg).map((c) => c.speciesId));
  });
  const offWild = useEncounters.subscribe((s, before) => {
    const id = s.current?.creature.speciesId;
    if (id && id !== before.current?.creature.speciesId) markSeen(id);
  });
  return () => {
    offSave();
    offWild();
  };
}
