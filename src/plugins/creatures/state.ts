import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { queryClient } from "@/app/queries";
import { DEFAULT_BOX_SIZE, clampBoxSize, listOwned, resizeBoxes } from "@/data/creatures";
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
 * Team page; `box`: the PC box shown there; `boxSize`: slots per PC box (plugin storage `boxSize`).
 */
export const useCreatures = create<{
  loaded: boolean;
  api: ApiSettings;
  section: DexSection;
  entry: string | null;
  selected: number | null;
  generation: string | null;
  mine: string | null;
  box: number;
  boxSize: number;
}>(() => ({
  loaded: false,
  api: DEFAULT,
  section: "creatures",
  entry: null,
  selected: null,
  generation: null,
  mine: null,
  box: 0,
  boxSize: DEFAULT_BOX_SIZE,
}));

let loading: Promise<void> | null = null;
export function loadCreatures() {
  loading ??= Promise.all([getPluginValue<Partial<ApiSettings>>(PLUGIN, "api", DEFAULT), getPluginValue<number | null>(PLUGIN, "boxSize", null)]).then(async ([saved, size]) => {
    if (size === null) {
      // Saves from before the setting had boxes of 30.
      if ((await listOwned()).some((c) => c.at.place === "box")) await resizeBoxes(30, DEFAULT_BOX_SIZE);
      await setPluginValue(PLUGIN, "boxSize", DEFAULT_BOX_SIZE);
    }
    useCreatures.setState({
      loaded: true,
      api: { base: typeof saved.base === "string" ? saved.base : "", staticFiles: saved.staticFiles === true },
      boxSize: clampBoxSize(size ?? DEFAULT_BOX_SIZE),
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

/** Slots per PC box: the PC is laid out again in boxes of the new size, in the same order. */
export async function setBoxSize(n: number) {
  const from = useCreatures.getState().boxSize;
  const to = clampBoxSize(n);
  if (to === from) return;
  await resizeBoxes(from, to);
  await setPluginValue(PLUGIN, "boxSize", to);
  useCreatures.setState({ boxSize: to, box: 0 });
  await queryClient.invalidateQueries({ queryKey: ["creatures-save"] });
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

/** Whether a picture loads (images can't be HEAD-requested across sites, but they can be loaded). */
export const imageExists = (address: string) =>
  new Promise<boolean>((done) => {
    const img = new Image();
    const timer = setTimeout(() => done(false), 15_000);
    img.onload = () => (clearTimeout(timer), done(true));
    img.onerror = () => (clearTimeout(timer), done(false));
    img.src = address;
  });
