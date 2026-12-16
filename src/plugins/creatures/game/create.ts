import type { Dex } from "../dex/client";
import type { Nature, Pokemon, Species } from "../dex/format";
import { cryptoRng, movesAtLevel, newCreature, type OwnedCreature, type Rng } from "./rules";
import { A_NAME } from "../name";

/** Reads what a new creature needs from the API (species, its creature, growth rate, natures, its moves' PP) and makes one. */
export async function makeCreature(dex: Dex, speciesId: number, level: number, origin: OwnedCreature["origin"], rng?: Rng, opts: { hidden?: boolean; variety?: Pokemon | null; formId?: number | null } = {}): Promise<OwnedCreature> {
  const species = await dex.get("pokemon-species", speciesId);
  const variety = species.varieties.find((v) => v.is_default) ?? species.varieties[0];
  if (!variety) throw new Error(`${species.name} has no varieties to make ${A_NAME} from`);
  const [pokemon, growth, natures] = await Promise.all([
    // A regional form (or another variety) when asked for one.
    opts.variety ?? dex.follow("pokemon", variety.pokemon),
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
  const formId = opts.formId !== undefined ? opts.formId : await pickForm(dex, pokemon, rng ?? cryptoRng);
  return newCreature({ species, pokemon, growth, natures, pp: (name) => pp.get(name), level, origin, rng, formId, hidden: opts.hidden });
}

/**
 * A variety with several forms (letters, colours, patterns) is met in any of them, at random; ones
 * that only exist in battle (and megas) aren't. Null = the default form (the only one for most).
 */
export async function pickForm(dex: Dex, pokemon: Pokemon, rng: Rng = cryptoRng): Promise<number | null> {
  if (pokemon.forms.length < 2) return null;
  const forms = (await Promise.all(pokemon.forms.map((f) => dex.follow("pokemon-form", f).catch(() => null)))).filter(
    (f): f is NonNullable<typeof f> => !!f && !f.is_battle_only && !f.is_mega,
  );
  if (!forms.length) return null;
  const form = forms[Math.min(forms.length - 1, Math.floor(rng() * forms.length))];
  return form.is_default ? null : form.id;
}

/**
 * A species' variety and form by name (what an evolution or an egg names: `tidehound-highlands`, a variety;
 * or a form of the default variety by its pokemon-form name), else its default variety. Null = no varieties.
 */
export async function formTarget(dex: Dex, species: Species, form: string | null | undefined): Promise<{ pokemon: Pokemon; formId: number | null } | null> {
  const def = species.varieties.find((v) => v.is_default) ?? species.varieties[0];
  if (!def) return null;
  const named = form ? species.varieties.find((v) => v.pokemon.name === form) : null;
  if (named) return { pokemon: await dex.follow("pokemon", named.pokemon), formId: null };
  const pokemon = await dex.follow("pokemon", def.pokemon);
  const ref = form ? pokemon.forms.find((x) => x.name === form) : null;
  const shape = ref ? await dex.follow("pokemon-form", ref).catch(() => null) : null;
  return { pokemon, formId: shape && !shape.is_default ? shape.id : null };
}
