// PokeAPI v2's JSON format, as checks. The game reads creature data from any
// API in this format (PokeAPI itself, or one of your own built the same way).
// Fields PokeAPI always returns are required; newer ones (cries, past_stats,
// most evolution conditions) are accepted when there and checked loosely.
// Extra fields are kept: an API may add its own (see `item.game`).
//
// No imports at runtime: scripts/creatures-dex.mjs runs these files in Node.

export class DexFormatError extends Error {
  readonly at: string;
  constructor(at: string, message: string) {
    super(`${at}: ${message}`);
    this.name = "DexFormatError";
    this.at = at;
  }
}

export type Check<T> = ((value: unknown, at: string) => T) & { optional?: true };

const fail = (at: string, message: string): never => {
  throw new DexFormatError(at, message);
};

const describe = (v: unknown) =>
  v === null ? "null" : v === undefined ? "nothing" : Array.isArray(v) ? "a list" : typeof v === "string" ? `"${v.slice(0, 40)}"` : typeof v === "object" ? "an object" : String(v);

export const int: Check<number> = (v, at) => (Number.isInteger(v) ? (v as number) : fail(at, `must be a whole number, got ${describe(v)}`));
export const num: Check<number> = (v, at) => (typeof v === "number" && Number.isFinite(v) ? v : fail(at, `must be a number, got ${describe(v)}`));
export const str: Check<string> = (v, at) => (typeof v === "string" ? v : fail(at, `must be text, got ${describe(v)}`));
export const bool: Check<boolean> = (v, at) => (typeof v === "boolean" ? v : fail(at, `must be true or false, got ${describe(v)}`));
export const anything: Check<unknown> = (v) => v;

/** An absolute http(s) address. */
export const url: Check<string> = (v, at) => {
  const s = str(v, at);
  if (!/^https?:\/\/[^/\s]+/i.test(s)) fail(at, `must be a full web address, got ${describe(v)}`);
  return s;
};

export const nullable = <T>(check: Check<T>): Check<T | null> => (v, at) => (v === null ? null : check(v, at));

export const optional = <T>(check: Check<T>): Check<T | undefined> => {
  const c: Check<T | undefined> = (v, at) => (v === undefined ? undefined : check(v, at));
  c.optional = true;
  return c;
};

export const list = <T>(check: Check<T>): Check<T[]> => (v, at) =>
  Array.isArray(v) ? v.map((item, i) => check(item, `${at}[${i}]`)) : fail(at, `must be a list, got ${describe(v)}`);

type Shape = Record<string, Check<unknown>>;
type Out<C> = C extends Check<infer T> ? T : never;
type Flat<T> = { [K in keyof T]: T[K] } & {};
type FromShape<S extends Shape> = Flat<
  { [K in keyof S as undefined extends Out<S[K]> ? never : K]: Out<S[K]> } & {
    [K in keyof S as undefined extends Out<S[K]> ? K : never]?: Out<S[K]>;
  }
>;

export const object = <S extends Shape>(shape: S): Check<FromShape<S>> => (v, at) => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return fail(at, `must be an object, got ${describe(v)}`);
  const input = v as Record<string, unknown>;
  const out: Record<string, unknown> = { ...input };
  for (const [key, check] of Object.entries(shape)) {
    const field = at ? `${at}.${key}` : key;
    if (input[key] === undefined && !check.optional) fail(field, "is missing");
    out[key] = check(input[key], field);
  }
  return out as FromShape<S>;
};

// ── Building blocks ────────────────────────────────────────────────────────

/** `{ name, url }`: how resources point at each other. */
export const ref = object({ name: str, url });
export type NamedRef = Out<typeof ref>;
/** `{ url }`: for resources without a name (evolution chains). */
export const apiRef = object({ url });
export type ApiRef = Out<typeof apiRef>;

const loose = list(anything);
const name = object({ name: str, language: ref });
const effect = object({ effect: str, short_effect: str, language: ref });
const description = object({ description: str, language: ref });

/** A page of a resource list: `GET {base}{kind}/?limit=&offset=`. */
export const namedList = object({ count: int, next: nullable(url), previous: nullable(url), results: list(ref) });
export type NamedList = Out<typeof namedList>;
/** Evolution chains are listed by address only. */
export const unnamedList = object({ count: int, next: nullable(url), previous: nullable(url), results: list(apiRef) });
export type UnnamedList = Out<typeof unnamedList>;

// ── Resources ──────────────────────────────────────────────────────────────

const spriteUrl = nullable(str);
const spriteSet = object({
  front_default: spriteUrl,
  back_default: spriteUrl,
  front_shiny: spriteUrl,
  back_shiny: spriteUrl,
  front_female: spriteUrl,
  back_female: spriteUrl,
  front_shiny_female: spriteUrl,
  back_shiny_female: spriteUrl,
  other: optional(
    object({
      "official-artwork": optional(object({ front_default: spriteUrl, front_shiny: optional(spriteUrl) })),
      home: optional(object({ front_default: spriteUrl, front_shiny: optional(spriteUrl), front_female: optional(spriteUrl), front_shiny_female: optional(spriteUrl) })),
      showdown: optional(object({ front_default: spriteUrl, back_default: optional(spriteUrl) })),
      dream_world: optional(object({ front_default: spriteUrl })),
    }),
  ),
  versions: optional(anything),
});
export type Sprites = Out<typeof spriteSet>;

export const pokemon = object({
  id: int,
  name: str,
  base_experience: nullable(int),
  height: int,
  weight: int,
  is_default: bool,
  order: int,
  abilities: list(object({ is_hidden: bool, slot: int, ability: nullable(ref) })),
  forms: list(ref),
  game_indices: loose,
  /** What it may hold when met in the wild, with the chance (%) per game. */
  held_items: list(object({ item: ref, version_details: list(object({ rarity: int, version: ref })) })),
  location_area_encounters: str,
  moves: list(
    object({
      move: ref,
      version_group_details: list(
        object({ level_learned_at: int, move_learn_method: ref, version_group: ref, order: optional(nullable(int)) }),
      ),
    }),
  ),
  species: ref,
  sprites: spriteSet,
  cries: optional(object({ latest: nullable(str), legacy: nullable(str) })),
  stats: list(object({ base_stat: int, effort: int, stat: ref })),
  types: list(object({ slot: int, type: ref })),
  past_types: loose,
  past_abilities: optional(loose),
  past_stats: optional(loose),
});
export type Pokemon = Out<typeof pokemon>;

/** A form of a variety (letters, colours, patterns…); the default form looks like its variety. */
export const pokemonForm = object({
  id: int,
  name: str,
  order: int,
  form_order: int,
  is_default: bool,
  is_battle_only: bool,
  is_mega: bool,
  form_name: str,
  pokemon: ref,
  sprites: object({ front_default: spriteUrl, back_default: spriteUrl, front_shiny: spriteUrl, back_shiny: spriteUrl }),
  types: optional(loose),
  version_group: nullable(ref),
  names: list(name),
  form_names: list(name),
});
export type PokemonForm = Out<typeof pokemonForm>;

export const species = object({
  id: int,
  name: str,
  order: int,
  gender_rate: int,
  capture_rate: int,
  base_happiness: nullable(int),
  is_baby: bool,
  is_legendary: bool,
  is_mythical: bool,
  hatch_counter: nullable(int),
  has_gender_differences: bool,
  forms_switchable: bool,
  growth_rate: ref,
  pokedex_numbers: loose,
  egg_groups: list(ref),
  color: ref,
  shape: nullable(ref),
  evolves_from_species: nullable(ref),
  evolution_chain: nullable(apiRef),
  habitat: nullable(ref),
  generation: ref,
  names: list(name),
  pal_park_encounters: loose,
  form_descriptions: loose,
  flavor_text_entries: list(object({ flavor_text: str, language: ref, version: optional(nullable(ref)) })),
  genera: list(object({ genus: str, language: ref })),
  varieties: list(object({ is_default: bool, pokemon: ref })),
});
export type Species = Out<typeof species>;

const evolutionDetail = object({
  trigger: ref,
  item: nullable(ref),
  gender: nullable(int),
  held_item: nullable(ref),
  known_move: nullable(ref),
  known_move_type: nullable(ref),
  location: nullable(ref),
  min_level: nullable(int),
  min_happiness: nullable(int),
  min_beauty: nullable(int),
  min_affection: nullable(int),
  needs_overworld_rain: bool,
  party_species: nullable(ref),
  party_type: nullable(ref),
  relative_physical_stats: nullable(int),
  time_of_day: str,
  trade_species: nullable(ref),
  turn_upside_down: bool,
  // Newer fields (PokeAPI added them in 2025): checked when there.
  /** False = the same evolution as it worked in another game (PokeAPI lists every game's way): skipped. */
  is_default: optional(bool),
  /** Only in this region (the region of the week: game/regions.ts). */
  region: optional(nullable(ref)),
  /** Only from this form (a pokemon or pokemon-form name); none = only from the species' default variety. */
  required_pokemon_form: optional(nullable(ref)),
  /** Into this form (a variety's pokemon name or a pokemon-form name). */
  evolved_pokemon_form: optional(nullable(ref)),
  used_move: optional(nullable(ref)),
  min_move_count: optional(nullable(int)),
  min_steps: optional(nullable(int)),
  min_damage_taken: optional(nullable(int)),
  needs_multiplayer: optional(bool),
  /** A chance fixed per creature (the games' encryption constant): `{ percentage_chance: 1 }` = 1 in 100. */
  condition_expression: optional(nullable(object({ percentage_chance: optional(nullable(num)) }))),
  /** Only creatures with one of these natures (two forms split by nature). */
  allowed_natures: optional(nullable(list(ref))),
});
export type EvolutionDetail = Out<typeof evolutionDetail>;

export interface ChainLink {
  is_baby: boolean;
  species: NamedRef;
  evolution_details: EvolutionDetail[];
  evolves_to: ChainLink[];
}
const chainLink: Check<ChainLink> = (v, at) =>
  object({ is_baby: bool, species: ref, evolution_details: list(evolutionDetail), evolves_to: list(chainLink) })(v, at) as ChainLink;

export const evolutionChain = object({ id: int, baby_trigger_item: nullable(ref), chain: chainLink });
export type EvolutionChain = Out<typeof evolutionChain>;

export const move = object({
  id: int,
  name: str,
  accuracy: nullable(int),
  effect_chance: nullable(int),
  pp: nullable(int),
  priority: int,
  power: nullable(int),
  contest_combos: nullable(anything),
  contest_type: nullable(ref),
  contest_effect: nullable(apiRef),
  damage_class: ref,
  effect_entries: list(effect),
  effect_changes: loose,
  generation: ref,
  meta: nullable(
    object({
      ailment: ref,
      category: ref,
      min_hits: nullable(int),
      max_hits: nullable(int),
      min_turns: nullable(int),
      max_turns: nullable(int),
      drain: int,
      healing: int,
      crit_rate: int,
      ailment_chance: int,
      flinch_chance: int,
      stat_chance: int,
    }),
  ),
  names: list(name),
  past_values: loose,
  stat_changes: list(object({ change: int, stat: ref })),
  super_contest_effect: nullable(apiRef),
  target: ref,
  type: ref,
  machines: loose,
  flavor_text_entries: loose,
  learned_by_pokemon: list(ref),
});
export type Move = Out<typeof move>;

export const type = object({
  id: int,
  name: str,
  damage_relations: object({
    no_damage_to: list(ref),
    half_damage_to: list(ref),
    double_damage_to: list(ref),
    no_damage_from: list(ref),
    half_damage_from: list(ref),
    double_damage_from: list(ref),
  }),
  past_damage_relations: loose,
  game_indices: loose,
  generation: ref,
  move_damage_class: nullable(ref),
  names: list(name),
  pokemon: list(object({ slot: int, pokemon: ref })),
  moves: list(ref),
  sprites: optional(anything),
});
export type Type = Out<typeof type>;

export const growthRate = object({
  id: int,
  name: str,
  formula: str,
  descriptions: list(description),
  levels: list(object({ level: int, experience: int })),
  pokemon_species: list(ref),
});
export type GrowthRate = Out<typeof growthRate>;

export const stat = object({
  id: int,
  name: str,
  game_index: int,
  is_battle_only: bool,
  affecting_moves: anything,
  affecting_natures: anything,
  affecting_items: optional(loose),
  characteristics: loose,
  move_damage_class: nullable(ref),
  names: list(name),
});
export type Stat = Out<typeof stat>;

export const nature = object({
  id: int,
  name: str,
  decreased_stat: nullable(ref),
  increased_stat: nullable(ref),
  likes_flavor: nullable(ref),
  hates_flavor: nullable(ref),
  pokeathlon_stat_changes: loose,
  move_battle_style_preferences: loose,
  names: list(name),
});
export type Nature = Out<typeof nature>;

export const item = object({
  id: int,
  name: str,
  prices: optional(loose),
  cost: optional(int),
  fling_power: nullable(int),
  fling_effect: nullable(ref),
  attributes: list(ref),
  category: ref,
  effect_entries: list(effect),
  flavor_text_entries: loose,
  game_indices: loose,
  names: list(name),
  held_by_pokemon: loose,
  sprites: object({ default: nullable(str) }),
  baby_trigger_for: nullable(apiRef),
  machines: loose,
  /** Not in PokeAPI: numbers the game needs that PokeAPI only has as prose. */
  game: optional(object({ catch_rate_multiplier: optional(num), heal_hp: optional(int) })),
});
export type Item = Out<typeof item>;

/** A kind of item (balls, healing, evolution…), and the bag pocket its items go in. */
export const itemCategory = object({ id: int, name: str, items: list(ref), names: list(name), pocket: ref });
export type ItemCategory = Out<typeof itemCategory>;

export const ability = object({
  id: int,
  name: str,
  is_main_series: bool,
  generation: ref,
  names: list(name),
  effect_entries: list(effect),
  effect_changes: loose,
  flavor_text_entries: loose,
  pokemon: list(object({ is_hidden: bool, slot: int, pokemon: ref })),
});
export type Ability = Out<typeof ability>;

/**
 * A region (the generation of the week: game/regions.ts). One without a main generation goes with
 * the generation of its games (`version_groups`) when it has a Pokédex; else (a spin-off's) it isn't used.
 */
export const region = object({
  id: int,
  name: str,
  names: list(name),
  main_generation: nullable(ref),
  pokedexes: optional(list(ref)),
  version_groups: optional(list(ref)),
});
export type Region = Out<typeof region>;

/** A group of species (and the moves, types and abilities it introduced): how the Dex is grouped. */
export const generation = object({
  id: int,
  name: str,
  abilities: list(ref),
  main_region: nullable(ref),
  moves: list(ref),
  names: list(name),
  pokemon_species: list(ref),
  types: list(ref),
  version_groups: list(ref),
});
export type Generation = Out<typeof generation>;

export const moveDamageClass = object({ id: int, name: str, descriptions: list(description), moves: list(ref), names: list(name) });
export const moveLearnMethod = object({ id: int, name: str, names: list(name), descriptions: list(description), version_groups: list(ref) });
export const evolutionTrigger = object({ id: int, name: str, names: list(name), pokemon_species: list(ref) });
export const versionGroup = object({
  id: int,
  name: str,
  order: int,
  generation: ref,
  move_learn_methods: list(ref),
  pokedexes: list(ref),
  regions: list(ref),
  versions: list(ref),
});
export const language = object({ id: int, name: str, official: bool, iso639: str, iso3166: str, names: list(name) });

/** Every resource the game reads, by its path segment in the API. */
export const RESOURCES = {
  pokemon,
  "pokemon-species": species,
  "pokemon-form": pokemonForm,
  "evolution-chain": evolutionChain,
  move,
  type,
  "growth-rate": growthRate,
  stat,
  nature,
  item,
  "item-category": itemCategory,
  ability,
  generation,
  region,
  "move-damage-class": moveDamageClass,
  "move-learn-method": moveLearnMethod,
  "evolution-trigger": evolutionTrigger,
  "version-group": versionGroup,
  language,
} as const;

export type Kind = keyof typeof RESOURCES;
export type ResourceOf<K extends Kind> = Out<(typeof RESOURCES)[K]>;
export const KINDS = Object.keys(RESOURCES) as Kind[];
export const isKind = (k: string): k is Kind => k in RESOURCES;

/** Checks a resource; errors name the address and field ("…/move/12/: power must be…"). */
export function parseResource<K extends Kind>(kind: K, value: unknown, address: string): ResourceOf<K> {
  return (RESOURCES[kind] as Check<ResourceOf<K>>)(value, address);
}

export function parseList(kind: Kind, value: unknown, address: string): NamedList | UnnamedList {
  return kind === "evolution-chain" ? unnamedList(value, address) : namedList(value, address);
}
