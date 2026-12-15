import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { lastUsedBox, type PlacedCreature } from "@/data/creatures";
import { PLUGIN } from "./state";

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
