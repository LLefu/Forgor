import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { generationOfWeek, weekOf } from "./game/regions";
import { weeksOf, type Week } from "./game/weeks";
import { dexFor, useCreatures, useDexKey } from "./state";

export { regionsOf, weekPool, type Week } from "./game/weeks";

/** The generation of the week at run time (the rules: game/regions.ts, the API's weeks: game/weeks.ts). */

/** This week's generation for the current API (null = the API has none). */
export async function currentWeek(at: Date = new Date()): Promise<Week | null> {
  return generationOfWeek(await weeksOf(dexFor(useCreatures.getState().api)), at);
}

/** The ids of this week's regions (region-only evolutions). */
export async function currentRegionIds(at: Date = new Date()): Promise<number[]> {
  return (await currentWeek(at))?.regions.map((r) => r.id) ?? [];
}

/** The week number, checked every minute (the generation changes on Monday 00:00 UTC). */
function useWeekNumber() {
  const [week, setWeek] = useState(() => weekOf(new Date()));
  useEffect(() => {
    const timer = window.setInterval(() => setWeek(weekOf(new Date())), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return week;
}

/** This week's generation and regions, for the banner. */
export function useWeek(): Week | null {
  const key = useDexKey();
  const week = useWeekNumber();
  const loaded = useCreatures((s) => s.loaded);
  const { data } = useQuery({ queryKey: [...key, "generation-of-week", week], queryFn: () => currentWeek(), enabled: loaded, staleTime: Infinity, retry: false });
  return data ?? null;
}
