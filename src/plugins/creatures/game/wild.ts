import { wildHeldItem } from "./items";
import type { Dex } from "../dex/client";
import type { NamedRef, Species } from "../dex/format";
import { makeCreature } from "./create";
import { TIERS, canAppearAt, encounterLevel, evolvesAtLevel, rollTier, tierOf, type Stage, type Tier } from "./encounters";
import { cryptoRng, pick, type OwnedCreature, type Rng } from "./rules";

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
 * A wild creature for a team of these levels: a tier is rolled, then creatures
 * are drawn at random until one of that tier may appear at the level (each
 * draw reads a species; the whole list is never read). None of that tier after
 * `MAX_TRIES`: the nearest tier seen.
 */
/** `hiddenChance`: the chance it's in its hidden ability's slot (from your streak, `hiddenChance` in encounters.ts). */
export async function findWild(dex: Dex, teamLevels: number[], rng: Rng = cryptoRng, opts: { hiddenChance?: number } = {}): Promise<WildEncounter> {
  const all = (await dex.all("pokemon-species")).filter((r): r is NamedRef => !!r.name);
  if (!all.length) throw new Error("The API has no creatures.");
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
    }
    if (t === wanted) {
      nearest = { species, tier: t };
      break;
    }
    if (!nearest || Math.abs(t - wanted) < Math.abs(nearest.tier - wanted)) nearest = { species, tier: t };
  }
  if (!nearest) throw new Error("No creature in the API can appear in the wild (all legendary, or none at this level).");
  const hidden = rng() < (opts.hiddenChance ?? 0);
  const creature = await makeCreature(dex, nearest.species.id, level, "wild", rng, { hidden });
  // What it holds, by the chances in its `held_items` (beating or catching it gets you that item).
  const pokemon = await dex.get("pokemon", creature.pokemonId).catch(() => null);
  creature.heldItem = pokemon ? wildHeldItem(pokemon.held_items, rng) : null;
  return { creature, tier: TIERS[nearest.tier] };
}
