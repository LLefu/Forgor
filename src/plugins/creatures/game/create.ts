import type { Dex } from "../dex/client";
import type { Nature } from "../dex/format";
import { movesAtLevel, newCreature, type OwnedCreature, type Rng } from "./rules";

/** Reads what a new creature needs from the API (species, its creature, growth rate, natures, its moves' PP) and makes one. */
export async function makeCreature(dex: Dex, speciesId: number, level: number, origin: OwnedCreature["origin"], rng?: Rng): Promise<OwnedCreature> {
  const species = await dex.get("pokemon-species", speciesId);
  const variety = species.varieties.find((v) => v.is_default) ?? species.varieties[0];
  if (!variety) throw new Error(`${species.name} has no varieties to make a creature from`);
  const [pokemon, growth, natures] = await Promise.all([
    dex.follow("pokemon", variety.pokemon),
    dex.follow("growth-rate", species.growth_rate),
    dex.all("nature").then((list) => Promise.all(list.map((n) => dex.follow("nature", n)))).catch((): Nature[] => []),
  ]);
  const pp = new Map<string, number | null>();
  const known = new Set(movesAtLevel(pokemon, level));
  await Promise.all(
    pokemon.moves
      .filter((m) => known.has(m.move.name))
      .map(async (m) => {
        const move = await dex.follow("move", m.move).catch(() => null);
        pp.set(m.move.name, move?.pp ?? null);
      }),
  );
  return newCreature({ species, pokemon, growth, natures, pp: (name) => pp.get(name), level, origin, rng });
}
