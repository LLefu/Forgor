import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { arrangeBox, lastUsedBox, removeEmptyBox, swapBoxes, type PlacedCreature } from "@/data/creatures";
import type { Dex } from "./dex/client";
import { PLUGIN, useCreatures } from "./state";

/**
 * The PC's boxes' names (plugin storage `boxes`, by box number; the save only knows numbers).
 * You start with the "Main box" and add more with +. A creature that doesn't fit any more goes into
 * the next box up, which shows with its default name until named.
 */
export const useBoxNames = create<{ loaded: boolean; names: string[] }>(() => ({ loaded: false, names: [] }));

export const defaultBoxName = (box: number) => (box === 0 ? "Main box" : `Box #${box + 1}`);
export const MAX_BOX_NAME = 24;

let loading: Promise<void> | null = null;
export function loadBoxNames() {
  loading ??= getPluginValue<unknown>(PLUGIN, "boxes", []).then((v) => {
    const names = Array.isArray(v) ? v.map((n, i) => (typeof n === "string" && n.trim() ? n.trim().slice(0, MAX_BOX_NAME) : defaultBoxName(i))) : [];
    useBoxNames.setState({ loaded: true, names });
  });
  return loading;
}

/** Every box there is: the named ones, and any the save fills beyond them; at least the Main box. */
export function boxList(names: string[], owned: PlacedCreature[]): string[] {
  const count = Math.max(1, names.length, lastUsedBox(owned) + 1);
  return Array.from({ length: count }, (_, i) => names[i] ?? defaultBoxName(i));
}

/** Adds a box after the last one there is; returns its number. */
export async function addBox(name: string, owned: PlacedCreature[]): Promise<number> {
  await loadBoxNames();
  const list = boxList(useBoxNames.getState().names, owned);
  const names = [...list, name.trim().slice(0, MAX_BOX_NAME) || defaultBoxName(list.length)];
  useBoxNames.setState({ names });
  await setPluginValue(PLUGIN, "boxes", names);
  return names.length - 1;
}

async function saveNames(names: string[]) {
  useBoxNames.setState({ names });
  await setPluginValue(PLUGIN, "boxes", names);
}

/** Renames a box (empty = its default name again). */
export async function renameBox(box: number, name: string, owned: PlacedCreature[]) {
  await loadBoxNames();
  const names = boxList(useBoxNames.getState().names, owned);
  if (box < 0 || box >= names.length) return;
  names[box] = name.trim().slice(0, MAX_BOX_NAME) || defaultBoxName(box);
  await saveNames(names);
}

/** Moves a box one place up (-1) or down (+1); its creatures go with it, and the PC keeps showing it. */
export async function moveBox(box: number, by: -1 | 1, owned: PlacedCreature[]) {
  await loadBoxNames();
  const names = boxList(useBoxNames.getState().names, owned);
  const to = box + by;
  if (to < 0 || to >= names.length) return;
  await swapBoxes(box, to);
  [names[box], names[to]] = [names[to], names[box]];
  await saveNames(names);
  const shown = useCreatures.getState().box;
  if (shown === box || shown === to) useCreatures.setState({ box: shown === box ? to : box });
}

/** Removes an empty box (never the last one); the boxes after it move up. */
export async function deleteBox(box: number, owned: PlacedCreature[]) {
  await loadBoxNames();
  const names = boxList(useBoxNames.getState().names, owned);
  if (names.length <= 1) throw new Error("The PC needs at least one box.");
  if (owned.some((c) => c.at.place === "box" && c.at.box === box)) throw new Error("Only an empty box can be removed.");
  await removeEmptyBox(box);
  names.splice(box, 1);
  await saveNames(names);
  const shown = useCreatures.getState().box;
  if (shown >= box && shown > 0) useCreatures.setState({ box: shown - 1 });
}

export type BoxSort = "number" | "level" | "type";

/** What a sort needs to know of one creature: its Dex number, level and first type's number (PokeAPI's type order). */
export interface SortKey {
  id: string;
  egg: boolean;
  number: number;
  level: number;
  type: number;
}

/**
 * The order a box gets (pure): by Dex number (then highest level), by level (highest first, then
 * number) or by type (the API's type order of its first type, then number). Eggs go last.
 */
export function sortOrder(keys: SortKey[], by: BoxSort): string[] {
  const cmp: Record<BoxSort, (a: SortKey, b: SortKey) => number> = {
    number: (a, b) => a.number - b.number || b.level - a.level,
    level: (a, b) => b.level - a.level || a.number - b.number,
    type: (a, b) => a.type - b.type || a.number - b.number || b.level - a.level,
  };
  return [...keys].sort((a, b) => Number(a.egg) - Number(b.egg) || (a.egg ? 0 : cmp[by](a, b)) || a.id.localeCompare(b.id)).map((k) => k.id);
}

/** Sorts one PC box: its creatures fill it from the first slot in that order. */
export async function sortBox(box: number, by: BoxSort, owned: PlacedCreature[], dex: Dex) {
  const inBox = owned.filter((c) => c.at.place === "box" && c.at.box === box);
  const typeOf = async (c: PlacedCreature) => {
    if (by !== "type" || c.egg) return 0;
    const p = await dex.get("pokemon", c.pokemonId).catch(() => null);
    const first = p?.types.slice().sort((a, b) => a.slot - b.slot)[0]?.type;
    return first ? Number(first.url.replace(/\/(index\.json)?$/, "").split("/").pop()) || 999 : 999;
  };
  const keys = await Promise.all(inBox.map(async (c) => ({ id: c.id, egg: !!c.egg, number: c.speciesId, level: c.level, type: await typeOf(c) })));
  await arrangeBox(box, sortOrder(keys, by));
}
