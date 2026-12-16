import type { Trainer } from "@/data/creatures";
import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { queryClient } from "@/app/queries";
import { flattenPc, splitPc } from "@/data/creatures";
import { buildDex } from "./dex/build";
import { createDex, httpSource, limitSource, memorySource, normalizeBase, type Dex } from "./dex/client";
import { STARTER, STARTER_BASE, STARTER_SPRITES } from "./dex/starter";

export const PLUGIN = "creatures";

/** Where the game reads its creatures. An empty base = the built-in starter set. */
export interface ApiSettings {
  base: string;
  /** Served as plain files: ask for `…/index.json`. */
  staticFiles: boolean;
}

const DEFAULT: ApiSettings = { base: "", staticFiles: false };

/** The Dex's lists: creatures (species), or moves, abilities and natures. */
export type DexSection = "creatures" | "moves" | "abilities" | "natures";

/**
 * `section`: which list the Dex shows; `entry`: the move, ability or nature open
 * there (its name). `selected`: the Dex's species; `generation`: the Dex's filter (a generation's
 * id as text, "none", or null = all). `mine`: the owned creature open on the
 * Team page.
 */
export const useCreatures = create<{
  loaded: boolean;
  api: ApiSettings;
  section: DexSection;
  entry: string | null;
  selected: number | null;
  generation: string | null;
  mine: string | null;
  /** The PC box shown on the Creatures page. */
  box: number;
  /** A Dex entry shown in the Creatures page's side panel instead of `mine` (a wild creature's). */
  peek: { url: string; id: number } | null;
  /** The side panel shown during a battle (it's hidden there until a name box's info button opens it). */
  asideOpen: boolean;
  /** The Dex, slid up over the team and PC on the Creatures page; its pick shows in the side panel. */
  dexOpen: boolean;
  /** The player list (players.ts), slid up over the team and PC like the Dex; never both. */
  playersOpen: boolean;
  /** The player shown in the side panel while the list is up. */
  player: string | null;
  /** Your bag (bag.ts) and the shop, slid up like the Dex; only one of these layers is up at a time. */
  bagOpen: boolean;
  shopOpen: boolean;
  /** The item picked in the bag or the shop (its number), shown in the side panel. */
  item: number | null;
  /** The bag opened from a creature's held item: the side panel keeps that creature, items drag (or click) onto it. */
  giving: string | null;
  /**
   * The daycare (daycare.ts), in the side panel: not a layer over the team and PC, since parents are
   * dragged in from there. Opening a layer closes it, and the other way round.
   */
  daycareOpen: boolean;
  /** A creature whose name the side panel should open for editing (the right-click menu's Rename). */
  renaming: string | null;
  /** Dev builds only: show the starter screen over an existing save (choosing there adds nothing, it just ends the preview). */
  starterPreview: boolean;
  /** You as a trainer (trainer.ts); null until you've chosen a name. */
  trainer: Trainer | null;
  trainerLoaded: boolean;
}>(() => ({
  loaded: false,
  api: DEFAULT,
  section: "creatures",
  entry: null,
  selected: null,
  generation: null,
  mine: null,
  box: 0,
  peek: null,
  asideOpen: false,
  dexOpen: false,
  playersOpen: false,
  player: null,
  bagOpen: false,
  shopOpen: false,
  item: null,
  giving: null,
  daycareOpen: false,
  renaming: null,
  starterPreview: false,
  trainer: null,
  trainerLoaded: false,
}));

/** Every layer that slides up over the team and PC, closed (only one is up at a time). */
export const NO_LAYER = { dexOpen: false, playersOpen: false, bagOpen: false, shopOpen: false, giving: null, daycareOpen: false } as const;
/** The daycare in the side panel (the team and PC stay to drag parents from). */
export const openDaycare = () => useCreatures.setState({ ...NO_LAYER, daycareOpen: true, peek: null });
export const closeDaycare = () => useCreatures.setState({ daycareOpen: false });
/** Your creature in the Creatures page's side panel. */
export const showOwned = (id: string) => useCreatures.setState({ mine: id, peek: null, asideOpen: true, ...NO_LAYER });
/** A species' Dex entry in the side panel (a wild creature's), from its species link. */
export const showDexEntry = (link: { url: string; id: number }) => useCreatures.setState({ peek: link, asideOpen: true, ...NO_LAYER });
/** Opens the bag or the shop over the team and PC (nothing picked). */
export const openBag = () => useCreatures.setState({ ...NO_LAYER, bagOpen: true, item: null });
export const openShop = () => useCreatures.setState({ ...NO_LAYER, shopOpen: true, item: null });
export const closeBag = () => useCreatures.setState({ bagOpen: false, shopOpen: false, item: null, giving: null });
/** Opens the bag to give a creature something to hold (from its held item): the side panel keeps showing it. */
export const openBagFor = (id: string) => useCreatures.setState({ ...NO_LAYER, bagOpen: true, item: null, giving: id, mine: id, peek: null });
export const closeAside = () => useCreatures.setState({ peek: null, asideOpen: false });

let loading: Promise<void> | null = null;
export function loadCreatures() {
  loading ??= Promise.all([
    getPluginValue<Partial<ApiSettings>>(PLUGIN, "api", DEFAULT),
    getPluginValue<number | null>(PLUGIN, "boxSize", null),
    getPluginValue<boolean>(PLUGIN, "pcFlat", false),
    getPluginValue<boolean>(PLUGIN, "pcBoxes", false),
  ]).then(async ([saved, size, flat, boxed]) => {
    if (!flat) {
      // The PC first had boxes: of the size the player set, else 30 (before that setting). Made one list…
      await flattenPc(typeof size === "number" && size > 0 ? size : 30);
      await setPluginValue(PLUGIN, "pcFlat", true);
    }
    if (!boxed) {
      // …and since Dec 2026 named boxes again (of 60 since 15 Dec; boxes made with 30 keep their creatures and get the rest empty): the list is split into them, in order.
      await splitPc();
      await setPluginValue(PLUGIN, "pcBoxes", true);
    }
    if (!flat || !boxed) await queryClient.invalidateQueries({ queryKey: ["creatures-save"] });
    await import("./trainer").then((m) => m.loadTrainer());
    useCreatures.setState({
      loaded: true,
      api: { base: typeof saved.base === "string" ? saved.base : "", staticFiles: saved.staticFiles === true },
    });
  });
  return loading;
}

export async function setApi(change: Partial<ApiSettings>) {
  const api = { ...useCreatures.getState().api, ...change };
  if (api.base.trim()) api.base = normalizeBase(api.base);
  useCreatures.setState({ api, selected: null, generation: null, entry: null });
  await setPluginValue(PLUGIN, "api", api);
  await queryClient.invalidateQueries({ queryKey: [PLUGIN] });
}

const dexes = new Map<string, Dex>();
let starter: Dex | null = null;

/** The Dex for these settings (one per address, so its cache is kept). */
export function dexFor(api: ApiSettings): Dex {
  if (!api.base.trim()) {
    starter ??= createDex({ base: STARTER_BASE, source: memorySource(buildDex(STARTER, { base: STARTER_BASE, spriteBase: STARTER_SPRITES })) });
    return starter;
  }
  const key = `${api.base} ${api.staticFiles}`;
  let dex = dexes.get(key);
  if (!dex) dexes.set(key, (dex = createDex({ base: api.base, staticFiles: api.staticFiles, source: limitSource(httpSource(), 8) })));
  return dex;
}

export const useDex = () => dexFor(useCreatures((s) => s.api));
/** Query keys start with this, so changing the address starts afresh. */
export const useDexKey = () => {
  const api = useCreatures((s) => s.api);
  return [PLUGIN, api.base || "starter", api.staticFiles] as const;
};
