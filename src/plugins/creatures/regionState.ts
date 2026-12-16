import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Dex } from "./dex/client";
import { regionOfWeek, weekOf, type RegionInfo } from "./game/regions";
import { dexFor, useCreatures, useDexKey } from "./state";

/**
 * The region of the week at run time (the rules: game/regions.ts): the API's regions with a main
 * generation (spin-off regions like a colosseum's aren't in the rotation), read once per API.
 */

const lists = new WeakMap<Dex, Promise<RegionInfo[]>>();

/** The API's regions in the rotation, by id. An API without regions has none (no region, no regional forms). */
export function regionsOf(dex: Dex): Promise<RegionInfo[]> {
  let list = lists.get(dex);
  if (!list) {
    list = (async () => {
      const refs = await dex.all("region").catch(() => []);
      const regions = await Promise.all(refs.map((r) => dex.follow("region", r).catch(() => null)));
      return regions
        .filter((r): r is NonNullable<typeof r> => !!r && !!r.main_generation)
        .map((r) => ({ id: r.id, name: r.name, title: r.names.find((n) => n.language.name === "en")?.name ?? r.name.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) }))
        .sort((a, b) => a.id - b.id);
    })();
    lists.set(dex, list);
    list.catch(() => lists.delete(dex));
  }
  return list;
}

/** This week's region for the current API (null = the API has none). */
export async function currentRegion(at: Date = new Date()): Promise<RegionInfo | null> {
  return regionOfWeek(await regionsOf(dexFor(useCreatures.getState().api)), at);
}

/** The week number, checked every minute (the region changes on Monday 00:00 UTC). */
function useWeek() {
  const [week, setWeek] = useState(() => weekOf(new Date()));
  useEffect(() => {
    const timer = window.setInterval(() => setWeek(weekOf(new Date())), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return week;
}

/** This week's region, for the banner. */
export function useRegion(): RegionInfo | null {
  const key = useDexKey();
  const week = useWeek();
  const loaded = useCreatures((s) => s.loaded);
  const { data } = useQuery({ queryKey: [...key, "region-of-week", week], queryFn: () => currentRegion(), enabled: loaded, staleTime: Infinity, retry: false });
  return data ?? null;
}
