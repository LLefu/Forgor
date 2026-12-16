import { wildHeldItem } from "./items";
import type { Dex } from "../dex/client";
import type { ChainLink, NamedRef, Pokemon, Species } from "../dex/format";
import { makeCreature } from "./create";
import { TIERS, canAppearAt, encounterLevel, evolvesAtLevel, rollTier, tierOf, type Stage, type Tier } from "./encounters";
import { cryptoRng, pick, type OwnedCreature, type Rng } from "./rules";
import { isRegionalFormName, regionOfName, type RegionInfo } from "./regions";
import { findLink } from "./evolution";
import { NAME } from "../name";

/** How many creatures are looked at before settling for the nearest tier found. */
const MAX_TRIES = 80;

export interface WildEncounter {
  creature: OwnedCreature;
  tier: Tier;
}

async function stageOf(dex: Dex, s: Species): Promise<Stage> {
  if (!s.evolves_from_species) return 0;
  const parent = await dex.follow("pokemon-species", s.evolves_from_species);
  return parent.evolves_from_species ? 2 : 1;
}

/**
 * A species' variety for the week's regions (its regional form: a variety whose form is named after
 * one of them, like `puddlepup-highlands`), picked at random when it has several (the games' three
 * regional breeds). Null = it has none there.
 */
export async function regionalVariety(dex: Dex, species: Species, regions: readonly RegionInfo[], rng: Rng = cryptoRng): Promise<Pokemon | null> {
  if (!regions.length || species.varieties.length < 2) return null;
  const found: Pokemon[] = [];
  for (const v of species.varieties) {
    if (v.is_default) continue;
    const pokemon = await dex.follow("pokemon", v.pokemon).catch(() => null);
    const formRef = pokemon?.forms[0];
    const form = formRef ? await dex.follow("pokemon-form", formRef).catch(() => null) : null;
    if (pokemon && form && !form.is_battle_only && !form.is_mega && regions.some((r) => isRegionalFormName(form.form_name, r.name))) found.push(pokemon);
  }
  return found.length ? found[Math.min(found.length - 1, Math.floor(rng() * found.length))] : null;
}

/**
 * The regions a species only comes from by evolving, like a species only a regional form evolves
 * into, or evolutions only in a region: every current way into it needs a regional form or a
 * region. Null = it isn't tied to one (met anywhere).
 */
export function onlyInRegions(chain: ChainLink, speciesName: string, regions: readonly RegionInfo[]): Set<number> | null {
  const into = (link: ChainLink): ChainLink | null => (link.evolves_to.some((n) => n.species.name === speciesName) ? link : link.evolves_to.map(into).find(Boolean) ?? null);
  const parent = findLink(chain, speciesName) && into(chain);
  const ways = parent?.evolves_to.find((n) => n.species.name === speciesName)?.evolution_details.filter((d) => d.is_default !== false) ?? [];
  if (!ways.length) return null;
  const names = regions.map((r) => r.name);
  const out = new Set<number>();
  for (const d of ways) {
    const byRegion = d.region ? regions.find((r) => r.name === d.region!.name || d.region!.url.endsWith(`/${r.id}/`)) : null;
    const byForm = d.required_pokemon_form ? regions.find((r) => r.name === regionOfName(d.required_pokemon_form!.name, names)) : null;
    const r = byRegion ?? byForm;
    if (!r) return null;
    out.add(r.id);
  }
  return out;
}

/**
 * A wild creature for a team of these levels: a tier is rolled, then creatures
 * are drawn at random until one of that tier may appear at the level (each
 * draw reads a species; the whole list is never read). None of that tier after
 * `MAX_TRIES`: the nearest tier seen.
 *
 * `hiddenChance`: the chance it's in its hidden ability's slot (from your streak, `hiddenChance` in
 * encounters.ts). `pool`: the species of the week (regionState.ts `weekPool`), else every species.
 * `week`: the week's regions: a species with a form of one of them is met in it, and species that
 * only come from a region (`onlyInRegions`, among all `regions`) only show up in that region's week.
 */
export async function findWild(
  dex: Dex,
  teamLevels: number[],
  rng: Rng = cryptoRng,
  opts: { hiddenChance?: number; pool?: NamedRef[] | null; week?: readonly RegionInfo[]; regions?: readonly RegionInfo[] } = {},
): Promise<WildEncounter> {
  const all = opts.pool ?? (await dex.all("pokemon-species")).filter((r): r is NamedRef => !!r.name);
  if (!all.length) throw new Error(`The game's data has no ${NAME}.`);
  const level = encounterLevel(teamLevels, rng);
  const wanted = TIERS.indexOf(rollTier(rng));
  const seen = new Set<string>();
  let nearest: { species: Species; tier: number } | null = null;
  for (let i = 0; i < MAX_TRIES && seen.size < all.length; i++) {
    const ref = pick(rng, all);
    if (seen.has(ref.url)) continue;
    seen.add(ref.url);
    const species = await dex.follow("pokemon-species", ref).catch(() => null);
    if (!species) continue;
    const stage = await stageOf(dex, species).catch((): Stage => 0);
    const tier = tierOf(species, stage);
    if (!tier) continue;
    const t = TIERS.indexOf(tier);
    if (Math.abs(t - wanted) > (nearest ? Math.abs(nearest.tier - wanted) : Infinity)) continue;
    if (stage > 0) {
      const chain = species.evolution_chain ? await dex.follow("evolution-chain", species.evolution_chain).catch(() => null) : null;
      if (!canAppearAt(stage, chain ? evolvesAtLevel(chain.chain, species.name) : null, level)) continue;
      const only = chain ? onlyInRegions(chain.chain, species.name, opts.regions ?? []) : null;
      if (only && !(opts.week ?? []).some((r) => only.has(r.id))) continue;
    }
    if (t === wanted) {
      nearest = { species, tier: t };
      break;
    }
    if (!nearest || Math.abs(t - wanted) < Math.abs(nearest.tier - wanted)) nearest = { species, tier: t };
  }
  if (!nearest) throw new Error(`No ${NAME} in the game's data can appear in the wild (all legendary, or none at this level).`);
  const hidden = rng() < (opts.hiddenChance ?? 0);
  const variety = await regionalVariety(dex, nearest.species, opts.week ?? [], rng);
  const creature = await makeCreature(dex, nearest.species.id, level, "wild", rng, { hidden, variety });
  // What it holds, by the chances in its `held_items` (beating or catching it gets you that item).
  const pokemon = await dex.get("pokemon", creature.pokemonId).catch(() => null);
  creature.heldItem = pokemon ? wildHeldItem(pokemon.held_items, rng) : null;
  return { creature, tier: TIERS[nearest.tier] };
}
