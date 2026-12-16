import type { Dex } from "../dex/client";
import type { NamedRef } from "../dex/format";
import { isCostume, regionOfName, weekPlan, type RegionInfo, type WeekInfo } from "./regions";

/**
 * The API's weeks (the generation of the week, game/regions.ts): its generations with their regions,
 * read once per API, and each week's wild pool. Only reads the Dex.
 */

/** A week: its generation, its regions and the species it introduced. */
export interface Week extends WeekInfo {
  species: NamedRef[];
}

const titleOf = (r: { name: string; names: { name: string; language: { name: string } }[] }) =>
  r.names.find((n) => n.language.name === "en")?.name ?? r.name.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const idOf = (url: string) => Number(url.match(/(\d+)\/?$/)?.[1] ?? NaN);

const plans = new WeakMap<Dex, Promise<Week[]>>();

/** The API's weeks, by generation id. An API without generations has none (every species, no regional forms). */
export function weeksOf(dex: Dex): Promise<Week[]> {
  let plan = plans.get(dex);
  if (!plan) {
    plan = (async () => {
      const [genRefs, regionRefs] = await Promise.all([dex.all("generation").catch(() => []), dex.all("region").catch(() => [])]);
      const [gens, regions] = await Promise.all([
        Promise.all(genRefs.map((g) => dex.follow("generation", g).catch(() => null))),
        Promise.all(regionRefs.map((r) => dex.follow("region", r).catch(() => null))),
      ]);
      const found = gens.filter((g): g is NonNullable<typeof g> => !!g && g.pokemon_species.length > 0);
      // A region's generation: its main one, else (with a Pokédex) the one its games are in.
      const placed = await Promise.all(
        regions.flatMap((r) => {
          if (!r) return [];
          const games = r.version_groups?.[0];
          const generation = r.main_generation
            ? Promise.resolve(idOf(r.main_generation.url))
            : r.pokedexes?.length && games
              ? dex.follow("version-group", games).then((v) => idOf(v.generation.url)).catch(() => null)
              : Promise.resolve(null);
          return [generation.then((g) => ({ id: r.id, name: r.name, title: titleOf(r), generation: g }))];
        }),
      );
      const plan = weekPlan(
        found.map((g) => ({ id: g.id, name: g.name, title: titleOf(g), mainRegion: g.main_region ? idOf(g.main_region.url) : null })),
        placed,
      );
      const species = new Map(found.map((g) => [g.id, g.pokemon_species]));
      return plan.map((w) => ({ ...w, species: species.get(w.generation.id) ?? [] }));
    })();
    plans.set(dex, plan);
    plan.catch(() => plans.delete(dex));
  }
  return plan;
}

/** Every region in the schedule (for region-only species: which region they need). */
export async function regionsOf(dex: Dex): Promise<RegionInfo[]> {
  return (await weeksOf(dex)).flatMap((w) => w.regions);
}

const pools = new WeakMap<Dex, Map<number, Promise<NamedRef[]>>>();

/**
 * The species met in the wild this week: the generation's own, plus every species with a regional
 * form of the week's regions (found by its pokemon's name, `<species>-<region>…`; `regionalVariety`
 * checks the form when it's met). Null week = every species.
 */
export async function weekPool(dex: Dex, week: Week | null): Promise<NamedRef[] | null> {
  if (!week) return null;
  let byWeek = pools.get(dex);
  if (!byWeek) pools.set(dex, (byWeek = new Map()));
  const cache = byWeek;
  let pool = cache.get(week.generation.id);
  if (!pool) {
    pool = (async () => {
      const names = week.regions.map((r) => r.name);
      const candidates = names.length ? (await dex.all("pokemon").catch(() => [])).filter((p) => p.name && !isCostume(p.name) && regionOfName(p.name, names)) : [];
      const regional = await Promise.all(candidates.map((p) => dex.follow("pokemon", p).then((x) => x.species).catch(() => null)));
      const out = new Map<string, NamedRef>();
      for (const s of [...week.species, ...regional]) if (s) out.set(s.url, s);
      return [...out.values()];
    })();
    cache.set(week.generation.id, pool);
    pool.catch(() => cache.delete(week.generation.id));
  }
  return pool;
}
