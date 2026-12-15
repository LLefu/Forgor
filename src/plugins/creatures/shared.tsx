import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import type { NamedRef, Species } from "./dex/format";
import { queryClient } from "@/app/queries";
import { useUI } from "@/app/store";
import { pluginView } from "../host";
import { listOwned, type OwnedCreature } from "@/data/creatures";
import { PLUGIN, useCreatures, useDex, useDexKey, type DexSection } from "./state";

export const idOf = (url: string) => Number(url.replace(/\/(index\.json)?$/, "").split("/").pop());
export const title = (name: string) => name.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
export const english = <T extends { language: NamedRef }>(entries: T[]) => entries.find((e) => e.language.name === "en") ?? entries[0];
export const number = (id: number) => `#${String(id).padStart(3, "0")}`;
export const speciesName = (s: Species) => english(s.names)?.name ?? title(s.name);

/** A colour per type name, the same everywhere (the API has no colours). */
export function typeHue(name: string) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
export function TypeChip({ name, small }: { name: string; small?: boolean }) {
  const hue = typeHue(name);
  return (
    <span
      className={cn("inline-flex items-center rounded-md font-medium text-white", small ? "px-1.5 py-px text-[10px]" : "px-2 py-0.5 text-xs")}
      style={{ background: `hsl(${hue} 50% 42%)` }}
      data-testid="type-chip"
    >
      {title(name)}
    </span>
  );
}

// ── Reading the API ─────────────────────────────────────────────────────────

export function useSpecies(link: { url: string } | null) {
  const dex = useDex();
  const key = useDexKey();
  return useQuery({ queryKey: [...key, "pokemon-species", link?.url], queryFn: () => dex.follow("pokemon-species", link!), enabled: !!link, staleTime: Infinity, retry: false });
}
export function useResource<K extends "pokemon" | "move" | "ability" | "type" | "growth-rate" | "evolution-chain" | "generation" | "nature">(kind: K, link: { url: string } | null | undefined) {
  const dex = useDex();
  const key = useDexKey();
  return useQuery({ queryKey: [...key, kind, link?.url], queryFn: () => dex.follow(kind, link!), enabled: !!link, staleTime: Infinity, retry: false });
}
export const defaultVariety = (s: Species | undefined) => s && (s.varieties.find((v) => v.is_default) ?? s.varieties[0])?.pokemon;


/** By number (an owned creature's species / variety). Waits for the API settings, or it would read the starter set first. */
export function useSpeciesById(id: number | undefined) {
  const dex = useDex();
  const key = useDexKey();
  const loaded = useCreatures((s) => s.loaded);
  return useQuery({ queryKey: [...key, "pokemon-species", "id", id], queryFn: () => dex.get("pokemon-species", id!), enabled: loaded && id !== undefined, staleTime: Infinity, retry: false });
}
export function usePokemonById(id: number | undefined) {
  const dex = useDex();
  const key = useDexKey();
  const loaded = useCreatures((s) => s.loaded);
  return useQuery({ queryKey: [...key, "pokemon", "id", id], queryFn: () => dex.get("pokemon", id!), enabled: loaded && id !== undefined, staleTime: Infinity, retry: false });
}

// ── The save ────────────────────────────────────────────────────────────────

export const SAVE_KEY = ["creatures-save"];
/** Your creatures (team first), shared by the Team page and the sidebar. */
export const useSave = () => useQuery({ queryKey: SAVE_KEY, queryFn: listOwned });
export const refreshSave = () => queryClient.invalidateQueries({ queryKey: SAVE_KEY });

/** An owned creature's small picture: the shiny one when it is shiny. */
export const spriteOf = (shiny: boolean, sprites: { front_default: string | null; front_shiny: string | null } | undefined) =>
  sprites && ((shiny && sprites.front_shiny) || sprites.front_default);

/** Its nickname, else its species' name (the number while that loads). */
export const shownName = (c: Pick<OwnedCreature, "nickname" | "speciesId">, species: Species | undefined) => c.nickname ?? (species ? speciesName(species) : number(c.speciesId));

// ── Opening the Dex ─────────────────────────────────────────────────────────

/** An entry in the Dex: a creature (species number), or a move, ability or nature by name. */
export type DexTarget = { species: number } | { section: Exclude<DexSection, "creatures">; name: string };

/** Shows an entry in the Dex (the page itself, when it is already open). */
export function showInDex(target: DexTarget) {
  useCreatures.setState("species" in target ? { section: "creatures", selected: target.species, generation: null } : { section: target.section, entry: target.name });
}

/** Opens the Dex in this tab (Back returns), on an entry when given. */
export function openDex(target?: DexTarget) {
  if (target) showInDex(target);
  useUI.getState().openInTab(pluginView(PLUGIN, "dex"));
}
