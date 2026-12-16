// Short creature definitions → a complete API in PokeAPI's v2 format.
// One creature touches many files that must all point at each other
// (species, its creature, the evolution chain, moves, types, growth rate…);
// writing those by hand is where mistakes happen, so they're generated here.
// The result is a map of address → JSON: served from memory (the built-in
// starter set) or written to disk as static files (scripts/creatures-dex.mjs).

import { creatureCries, creatureSprites, itemSprite, typeSprites } from "./sprites.ts";

export const STATS = ["hp", "attack", "defense", "special-attack", "special-defense", "speed"] as const;
export type StatName = (typeof STATS)[number];

export interface GenerationDef {
  /** PokeAPI style: "generation-i". */
  name: string;
  /** Shown in the Dex: "Generation I". */
  title: string;
  /** The region it's set in (PokeAPI's `main_region`). */
  region: string;
}

export interface TypeDef {
  name: string;
  /** The generation it came in; default the first. */
  generation?: string;
  /** Takes double damage from moves of this type… the other way round is worked out. */
  strongAgainst?: string[];
  weakAgainst?: string[];
  noEffectOn?: string[];
}

export interface MoveDef {
  name: string;
  generation?: string;
  type: string;
  damageClass: "physical" | "special" | "status";
  power?: number | null;
  accuracy?: number | null;
  pp: number;
  priority?: number;
  /** PokeAPI's move-target names; default "selected-pokemon" (or "user" for moves that only raise your own stats). */
  target?: string;
  effect: string;
  effectChance?: number;
  ailment?: string;
  ailmentChance?: number;
  critRate?: number;
  drain?: number;
  healing?: number;
  flinchChance?: number;
  statChanges?: { stat: StatName | "accuracy" | "evasion"; change: number }[];
  statChance?: number;
}

export interface GrowthRateDef {
  name: string;
  /** Shown as text, like PokeAPI's `formula`. */
  formula: string;
  experience: (level: number) => number;
  description: string;
}

export interface ItemDef {
  name: string;
  /** Its number; default the next free one. Use PokeAPI's numbers (the game's shop names items by them). */
  id?: number;
  /** One of `categories`. */
  category: string;
  cost: number;
  effect: string;
  attributes?: string[];
  /** Kept in the item's `game` field (PokeAPI only has this as text). */
  catchRateMultiplier?: number;
  healHp?: number;
}

/** A kind of item, with the bag pocket its items go in (PokeAPI's `item-category`). */
export interface ItemCategoryDef {
  name: string;
  /** Its number; default the next free one. Use PokeAPI's numbers. */
  id?: number;
  /** PokeAPI's pockets: misc, medicine, pokeballs, machines, berries, mail, battle, key. */
  pocket: string;
}

export interface AbilityDef {
  name: string;
  generation?: string;
  effect: string;
}

export interface NatureDef {
  name: string;
  increased?: StatName;
  decreased?: StatName;
}

export interface CreatureDef {
  name: string;
  /** Its Dex number; default the next free one. */
  id?: number;
  /** The generation it belongs to; default the first. */
  generation?: string;
  genus: string;
  flavor: string;
  types: string[];
  stats: Record<StatName, number>;
  /** Effort values it gives when beaten; default 1 in its highest stat. */
  effort?: Partial<Record<StatName, number>>;
  baseExperience: number;
  captureRate: number;
  baseHappiness?: number;
  growthRate: string;
  abilities: string[];
  hiddenAbility?: string;
  /** In decimetres / hectograms, like PokeAPI. */
  height: number;
  weight: number;
  color: string;
  shape: string;
  eggGroups: string[];
  /** -1 = genderless, else chance of female in eighths. */
  genderRate?: number;
  legendary?: boolean;
  /** [level, move] learned by levelling up (level 1 = knows it from the start). */
  moves: [number, string][];
  /** Moves it can only get from a parent that knows them (PokeAPI's `egg` learn method). */
  eggMoves?: string[];
  /** Egg cycles to hatch (PokeAPI's `hatch_counter`); default 20. */
  hatchCounter?: number;
  evolvesTo?: { name: string; minLevel?: number; item?: string; minHappiness?: number }[];
  /** Items it may hold when met in the wild, with the chance in % (PokeAPI's 5 / 50 / 100). */
  heldItems?: { item: string; rarity: number }[];
  /**
   * Regional forms: a variety of its own (`<name>-<region>`, PokeAPI's naming), met in
   * the wild during that region's week. What isn't given is the base creature's. When the creature it
   * evolves into has a form of the same region, the regional form evolves into that one.
   */
  forms?: RegionalFormDef[];
}

export interface RegionalFormDef {
  /** A region of one of the generations. */
  region: string;
  types?: string[];
  stats?: Record<StatName, number>;
  abilities?: string[];
  hiddenAbility?: string;
  moves?: [number, string][];
}

export interface DexDefinition {
  /** In order; every species, move, type and ability belongs to one (default the first). */
  generations: GenerationDef[];
  types: TypeDef[];
  moves: MoveDef[];
  growthRates: GrowthRateDef[];
  itemCategories: ItemCategoryDef[];
  items: ItemDef[];
  abilities: AbilityDef[];
  natures: NatureDef[];
  creatures: CreatureDef[];
}

export interface BuildOptions {
  /** The API's address, e.g. `https://example.com/api/v2/`. */
  base: string;
  /** Where the `sprites/…` folders live (your copy of PokeAPI's sprites layout). */
  spriteBase: string;
  /** Where the `cries/…` folders live; none = no cries. */
  criesBase?: string;
}

const title = (name: string) => name.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** Builds every file. Throws when the definition points at something it doesn't define. */
export function buildDex(def: DexDefinition, options: BuildOptions): Map<string, unknown> {
  const base = options.base.endsWith("/") ? options.base : `${options.base}/`;
  const files = new Map<string, unknown>();
  /** kind → name → id, in order of first use. */
  const ids = new Map<string, Map<string, number>>();
  const idOf = (kind: string, name: string, fixed?: number) => {
    let m = ids.get(kind);
    if (!m) ids.set(kind, (m = new Map()));
    if (!m.has(name)) {
      const taken = [...m.values()];
      if (fixed !== undefined && taken.includes(fixed)) throw new Error(`${name}: number ${fixed} is used twice`);
      m.set(name, fixed ?? Math.max(0, ...taken) + 1);
    }
    return m.get(name)!;
  };
  const ref = (kind: string, name: string) => ({ name, url: `${base}${kind}/${idOf(kind, name)}/` });
  const address = (kind: string, name: string) => `${base}${kind}/${idOf(kind, name)}/`;
  const en = () => ref("language", "en");
  const names = (name: string) => [{ name: title(name), language: en() }];
  const need = (kind: string, name: string, known: Set<string>, where: string) => {
    if (!known.has(name)) throw new Error(`${where}: unknown ${kind} "${name}"`);
  };

  // Fix ids first, in definition order (so ids follow the order you wrote things in).
  if (!def.generations.length) throw new Error("define at least one generation");
  def.generations.forEach((g) => (idOf("generation", g.name), idOf("region", g.region)));
  STATS.forEach((s) => idOf("stat", s));
  ["accuracy", "evasion"].forEach((s) => idOf("stat", s));
  ["status", "physical", "special"].forEach((c) => idOf("move-damage-class", c));
  ["level-up", "trade", "use-item"].forEach((t) => idOf("evolution-trigger", t));
  idOf("move-learn-method", "level-up");
  idOf("move-learn-method", "egg");
  def.types.forEach((t) => idOf("type", t.name));
  def.moves.forEach((m) => idOf("move", m.name));
  def.growthRates.forEach((g) => idOf("growth-rate", g.name));
  def.itemCategories.filter((c) => c.id !== undefined).forEach((c) => idOf("item-category", c.name, c.id));
  def.itemCategories.forEach((c) => idOf("item-category", c.name));
  def.items.filter((i) => i.id !== undefined).forEach((i) => idOf("item", i.name, i.id));
  def.items.forEach((i) => idOf("item", i.name));
  def.abilities.forEach((a) => idOf("ability", a.name));
  def.natures.forEach((n) => idOf("nature", n.name));
  // Creatures with a fixed number first, the rest after the highest number so far.
  for (const c of [...def.creatures.filter((c) => c.id !== undefined), ...def.creatures.filter((c) => c.id === undefined)]) {
    idOf("pokemon-species", c.name, c.id);
    idOf("pokemon", c.name, c.id ?? idOf("pokemon-species", c.name));
  }

  const known = {
    type: new Set(def.types.map((t) => t.name)),
    move: new Set(def.moves.map((m) => m.name)),
    growth: new Set(def.growthRates.map((g) => g.name)),
    item: new Set(def.items.map((i) => i.name)),
    category: new Set(def.itemCategories.map((c) => c.name)),
    ability: new Set(def.abilities.map((a) => a.name)),
    creature: new Set(def.creatures.map((c) => c.name)),
  };

  const knownGenerations = new Set(def.generations.map((g) => g.name));
  const knownRegions = new Set(def.generations.map((g) => g.region));
  // Regional forms: their varieties' numbers after 10000, like PokeAPI's.
  let nextForm = 10001;
  for (const c of def.creatures) {
    for (const f of c.forms ?? []) {
      idOf("pokemon", `${c.name}-${f.region}`, nextForm);
      idOf("pokemon-form", `${c.name}-${f.region}`, nextForm++);
    }
  }
  const genOf = (name: string | undefined, where: string) => {
    const g = name ?? def.generations[0].name;
    need("generation", g, knownGenerations, where);
    return ref("generation", g);
  };
  const generation = genOf(undefined, "first generation");
  const versionGroup = ref("version-group", "forgor");
  const version = ref("version", "forgor");
  const levelUp = ref("move-learn-method", "level-up");
  const eggMethod = ref("move-learn-method", "egg");

  // Who learns what, who evolves how: needed on the moves, abilities, triggers.
  const learnedBy = new Map<string, string[]>();
  const evolvedBy = new Map<string, string[]>();
  const parentOf = new Map<string, string>();
  for (const c of def.creatures) {
    c.types.forEach((t) => need("type", t, known.type, c.name));
    need("growth rate", c.growthRate, known.growth, c.name);
    [...c.abilities, ...(c.hiddenAbility ? [c.hiddenAbility] : [])].forEach((a) => need("ability", a, known.ability, c.name));
    for (const m of [...c.moves.map(([, m]) => m), ...(c.eggMoves ?? [])]) {
      need("move", m, known.move, c.name);
      learnedBy.set(m, [...new Set([...(learnedBy.get(m) ?? []), c.name])]);
    }
    for (const h of c.heldItems ?? []) need("item", h.item, known.item, c.name);
    for (const f of c.forms ?? []) {
      const where = `${c.name}-${f.region}`;
      need("region", f.region, knownRegions, where);
      (f.types ?? []).forEach((t) => need("type", t, known.type, where));
      [...(f.abilities ?? []), ...(f.hiddenAbility ? [f.hiddenAbility] : [])].forEach((a) => need("ability", a, known.ability, where));
      for (const [, m] of f.moves ?? []) {
        need("move", m, known.move, where);
        learnedBy.set(m, [...new Set([...(learnedBy.get(m) ?? []), where])]);
      }
    }
    for (const e of c.evolvesTo ?? []) {
      need("creature", e.name, known.creature, c.name);
      if (e.item) need("item", e.item, known.item, c.name);
      if (parentOf.has(e.name)) throw new Error(`${e.name} evolves from both ${parentOf.get(e.name)} and ${c.name}`);
      parentOf.set(e.name, c.name);
      const trigger = e.item ? "use-item" : "level-up";
      evolvedBy.set(trigger, [...(evolvedBy.get(trigger) ?? []), e.name]);
    }
  }
  for (const m of def.moves) need("type", m.type, known.type, m.name);

  // ── Stats, natures ──
  const natureEffect = (stat: string) => ({
    increase: def.natures.filter((n) => n.increased === stat).map((n) => ref("nature", n.name)),
    decrease: def.natures.filter((n) => n.decreased === stat).map((n) => ref("nature", n.name)),
  });
  const moveEffect = (stat: string) => {
    const pick = (up: boolean) =>
      def.moves.flatMap((m) => (m.statChanges ?? []).filter((s) => s.stat === stat && s.change > 0 === up).map((s) => ({ change: s.change, move: ref("move", m.name) })));
    return { increase: pick(true), decrease: pick(false) };
  };
  for (const s of [...STATS, "accuracy", "evasion"]) {
    files.set(address("stat", s), {
      id: idOf("stat", s),
      name: s,
      game_index: idOf("stat", s),
      is_battle_only: s === "accuracy" || s === "evasion",
      affecting_moves: moveEffect(s),
      affecting_natures: natureEffect(s),
      affecting_items: [],
      characteristics: [],
      move_damage_class: s === "attack" || s === "defense" ? ref("move-damage-class", "physical") : s === "special-attack" || s === "special-defense" ? ref("move-damage-class", "special") : null,
      names: names(s),
    });
  }
  for (const n of def.natures) {
    files.set(address("nature", n.name), {
      id: idOf("nature", n.name),
      name: n.name,
      increased_stat: n.increased && n.increased !== n.decreased ? ref("stat", n.increased) : null,
      decreased_stat: n.decreased && n.increased !== n.decreased ? ref("stat", n.decreased) : null,
      likes_flavor: null,
      hates_flavor: null,
      pokeathlon_stat_changes: [],
      move_battle_style_preferences: [],
      names: names(n.name),
    });
  }

  // ── Types: the chart from what each type says it beats ──
  const rel = (pick: (t: TypeDef) => string[] | undefined) => (name: string) => (def.types.find((t) => t.name === name) && pick(def.types.find((t) => t.name === name)!)) ?? [];
  const strong = rel((t) => t.strongAgainst);
  const weak = rel((t) => t.weakAgainst);
  const none = rel((t) => t.noEffectOn);
  for (const t of def.types) {
    [...(t.strongAgainst ?? []), ...(t.weakAgainst ?? []), ...(t.noEffectOn ?? [])].forEach((o) => need("type", o, known.type, t.name));
    const from = (pick: (n: string) => string[]) => def.types.filter((o) => pick(o.name).includes(t.name)).map((o) => ref("type", o.name));
    files.set(address("type", t.name), {
      id: idOf("type", t.name),
      name: t.name,
      damage_relations: {
        no_damage_to: none(t.name).map((n) => ref("type", n)),
        half_damage_to: weak(t.name).map((n) => ref("type", n)),
        double_damage_to: strong(t.name).map((n) => ref("type", n)),
        no_damage_from: from(none),
        half_damage_from: from(weak),
        double_damage_from: from(strong),
      },
      past_damage_relations: [],
      game_indices: [],
      generation: genOf(t.generation, t.name),
      move_damage_class: null,
      names: names(t.name),
      pokemon: def.creatures.flatMap((c) => (c.types.includes(t.name) ? [{ slot: c.types.indexOf(t.name) + 1, pokemon: ref("pokemon", c.name) }] : [])),
      moves: def.moves.filter((m) => m.type === t.name).map((m) => ref("move", m.name)),
      sprites: typeSprites(options.spriteBase, def.generations[0].name, "forgor", idOf("type", t.name)),
    });
  }

  // ── Moves ──
  for (const m of def.moves) {
    const damaging = m.damageClass !== "status";
    const raises = (m.statChanges ?? []).some((s) => s.change > 0);
    const lowers = (m.statChanges ?? []).some((s) => s.change < 0);
    const category = damaging
      ? m.ailment
        ? "damage-ailment"
        : m.drain
          ? "damage-heal"
          : lowers
            ? "damage-lower"
            : raises
              ? "damage-raise"
              : "damage"
      : m.ailment
        ? "ailment"
        : m.healing
          ? "heal"
          : raises
            ? "net-good-stats"
            : "net-good-stats";
    files.set(address("move", m.name), {
      id: idOf("move", m.name),
      name: m.name,
      accuracy: m.accuracy ?? null,
      effect_chance: m.effectChance ?? null,
      pp: m.pp,
      priority: m.priority ?? 0,
      power: damaging ? (m.power ?? null) : null,
      contest_combos: null,
      contest_type: null,
      contest_effect: null,
      damage_class: ref("move-damage-class", m.damageClass),
      effect_entries: [{ effect: m.effect, short_effect: m.effect, language: en() }],
      effect_changes: [],
      generation: genOf(m.generation, m.name),
      meta: {
        ailment: ref("move-ailment", m.ailment ?? "none"),
        category: ref("move-category", category),
        min_hits: null,
        max_hits: null,
        min_turns: null,
        max_turns: null,
        drain: m.drain ?? 0,
        healing: m.healing ?? 0,
        crit_rate: m.critRate ?? 0,
        ailment_chance: m.ailmentChance ?? 0,
        flinch_chance: m.flinchChance ?? 0,
        stat_chance: m.statChance ?? 0,
      },
      names: names(m.name),
      past_values: [],
      stat_changes: (m.statChanges ?? []).map((s) => ({ change: s.change, stat: ref("stat", s.stat) })),
      super_contest_effect: null,
      target: ref("move-target", m.target ?? (!damaging && raises && !lowers ? "user" : "selected-pokemon")),
      type: ref("type", m.type),
      machines: [],
      flavor_text_entries: [{ flavor_text: m.effect, language: en(), version_group: versionGroup }],
      learned_by_pokemon: (learnedBy.get(m.name) ?? []).map((c) => ref("pokemon", c)),
    });
  }

  // ── Growth rates ──
  for (const g of def.growthRates) {
    files.set(address("growth-rate", g.name), {
      id: idOf("growth-rate", g.name),
      name: g.name,
      formula: g.formula,
      descriptions: [{ description: g.description, language: en() }],
      levels: Array.from({ length: 100 }, (_, i) => ({ level: i + 1, experience: i === 0 ? 0 : Math.floor(g.experience(i + 1)) })),
      pokemon_species: def.creatures.filter((c) => c.growthRate === g.name).map((c) => ref("pokemon-species", c.name)),
    });
  }

  // ── Items, abilities ──
  for (const c of def.itemCategories) {
    files.set(address("item-category", c.name), {
      id: idOf("item-category", c.name),
      name: c.name,
      items: def.items.filter((i) => i.category === c.name).map((i) => ref("item", i.name)),
      names: names(c.name),
      pocket: ref("item-pocket", c.pocket),
    });
  }
  for (const i of def.items) {
    need("item category", i.category, known.category, i.name);
    const game = { ...(i.catchRateMultiplier !== undefined ? { catch_rate_multiplier: i.catchRateMultiplier } : {}), ...(i.healHp !== undefined ? { heal_hp: i.healHp } : {}) };
    files.set(address("item", i.name), {
      id: idOf("item", i.name),
      name: i.name,
      prices: [{ purchase_price: i.cost, sell_price: Math.floor(i.cost / 2), currency: ref("currency", "coin"), version_group: versionGroup }],
      fling_power: null,
      fling_effect: null,
      attributes: (i.attributes ?? ["countable", "consumable"]).map((a) => ref("item-attribute", a)),
      category: ref("item-category", i.category),
      effect_entries: [{ effect: i.effect, short_effect: i.effect, language: en() }],
      flavor_text_entries: [{ text: i.effect, language: en(), version_group: versionGroup }],
      game_indices: [],
      // The games write the basic ball with an accent (like game/items.ts#label).
      names: [{ name: i.name === "poke-ball" ? "Poké Ball" : title(i.name), language: en() }],
      held_by_pokemon: def.creatures.flatMap((c) =>
        (c.heldItems ?? []).filter((h) => h.item === i.name).map((h) => ({ pokemon: ref("pokemon", c.name), version_details: [{ rarity: h.rarity, version }] })),
      ),
      sprites: { default: itemSprite(options.spriteBase, i.name) },
      baby_trigger_for: null,
      machines: [],
      ...(Object.keys(game).length ? { game } : {}),
    });
  }
  for (const a of def.abilities) {
    files.set(address("ability", a.name), {
      id: idOf("ability", a.name),
      name: a.name,
      is_main_series: true,
      generation: genOf(a.generation, a.name),
      names: names(a.name),
      effect_entries: [{ effect: a.effect, short_effect: a.effect, language: en() }],
      effect_changes: [],
      flavor_text_entries: [{ flavor_text: a.effect, language: en(), version_group: versionGroup }],
      pokemon: def.creatures.flatMap((c) => {
        const slot = c.abilities.indexOf(a.name);
        if (slot >= 0) return [{ is_hidden: false, slot: slot + 1, pokemon: ref("pokemon", c.name) }];
        return c.hiddenAbility === a.name ? [{ is_hidden: true, slot: 3, pokemon: ref("pokemon", c.name) }] : [];
      }),
    });
  }

  // ── Evolution chains: one per line, from each creature nothing evolves into ──
  const byName = new Map(def.creatures.map((c) => [c.name, c]));
  const chainOf = new Map<string, number>();
  const formRef = (name: string | null) => (name ? { name, url: address("pokemon-form", name) } : null);
  const detail = (e: NonNullable<CreatureDef["evolvesTo"]>[number], from: string | null = null, into: string | null = null) => ({
    item: e.item ? ref("item", e.item) : null,
    trigger: ref("evolution-trigger", e.item ? "use-item" : "level-up"),
    gender: null,
    held_item: null,
    known_move: null,
    known_move_type: null,
    location: null,
    min_level: e.item ? null : (e.minLevel ?? null),
    min_happiness: e.minHappiness ?? null,
    min_beauty: null,
    min_affection: null,
    needs_overworld_rain: false,
    party_species: null,
    party_type: null,
    relative_physical_stats: null,
    time_of_day: "",
    trade_species: null,
    turn_upside_down: false,
    version_group: versionGroup,
    is_default: true,
    near_special_rock: false,
    needs_multiplayer: false,
    region: null,
    required_pokemon_form: formRef(from),
    evolved_pokemon_form: formRef(into),
    used_move: null,
    min_move_count: null,
    min_steps: null,
    min_damage_taken: null,
    allowed_natures: null,
    condition_expression: null,
  });
  type Link = { is_baby: boolean; species: { name: string; url: string }; evolution_details: unknown[]; evolves_to: Link[] };
  const link = (name: string, how: unknown[], chainId: number, seen: Set<string>): Link => {
    if (seen.has(name)) throw new Error(`${name} evolves in a circle`);
    seen.add(name);
    chainOf.set(name, chainId);
    return {
      is_baby: false,
      species: ref("pokemon-species", name),
      evolution_details: how,
      evolves_to: (byName.get(name)!.evolvesTo ?? []).map((e) => {
        // A regional form evolves into the same region's form of what it evolves into.
        const regional = (byName.get(name)!.forms ?? []).filter((f) => byName.get(e.name)?.forms?.some((g) => g.region === f.region));
        return link(e.name, [detail(e), ...regional.map((f) => detail(e, `${name}-${f.region}`, `${e.name}-${f.region}`))], chainId, seen);
      }),
    };
  };
  const roots = def.creatures.filter((c) => !parentOf.has(c.name));
  roots.forEach((root, i) => {
    const id = i + 1;
    files.set(`${base}evolution-chain/${id}/`, { id, baby_trigger_item: null, chain: link(root.name, [], id, new Set()) });
  });
  const unreached = def.creatures.find((c) => !chainOf.has(c.name));
  if (unreached) throw new Error(`${unreached.name} evolves in a circle`);

  // ── Creatures and their species ──
  for (const c of def.creatures) {
    // The creature itself, then its regional forms (a variety each, with the base's data where they don't say otherwise).
    const shapes = [
      { name: c.name, formName: "", isDefault: true, types: c.types, stats: c.stats, abilities: c.abilities, hiddenAbility: c.hiddenAbility, moves: c.moves },
      ...(c.forms ?? []).map((f) => ({
        name: `${c.name}-${f.region}`,
        formName: f.region,
        isDefault: false,
        types: f.types ?? c.types,
        stats: f.stats ?? c.stats,
        abilities: f.abilities ?? c.abilities,
        hiddenAbility: f.hiddenAbility ?? c.hiddenAbility,
        moves: f.moves ?? c.moves,
      })),
    ];
    for (const v of shapes) {
      const id = idOf("pokemon", v.name);
      const top = STATS.reduce((a, s) => (v.stats[s] > v.stats[a] ? s : a), STATS[0]);
      const effort = c.effort ?? { [top]: 1 };
      const byMove = new Map<string, number[]>();
      for (const [level, m] of v.moves) byMove.set(m, [...(byMove.get(m) ?? []), level]);
      files.set(address("pokemon", v.name), {
        id,
        name: v.name,
        base_experience: c.baseExperience,
        height: c.height,
        weight: c.weight,
        is_default: v.isDefault,
        order: id,
        abilities: [
          ...v.abilities.map((a, i) => ({ is_hidden: false, slot: i + 1, ability: ref("ability", a) })),
          ...(v.hiddenAbility ? [{ is_hidden: true, slot: 3, ability: ref("ability", v.hiddenAbility) }] : []),
        ],
        forms: [ref("pokemon-form", v.name)],
        game_indices: [],
        held_items: (c.heldItems ?? []).map((h) => ({ item: ref("item", h.item), version_details: [{ rarity: h.rarity, version }] })),
        location_area_encounters: `${base}pokemon/${id}/encounters`,
        moves: [...new Set([...byMove.keys(), ...(c.eggMoves ?? [])])].map((m) => ({
          move: ref("move", m),
          version_group_details: [
            ...(byMove.get(m) ?? []).map((level) => ({ level_learned_at: level, move_learn_method: levelUp, version_group: versionGroup, order: null })),
            ...(c.eggMoves?.includes(m) ? [{ level_learned_at: 0, move_learn_method: eggMethod, version_group: versionGroup, order: null }] : []),
          ],
        })),
        species: ref("pokemon-species", c.name),
        sprites: creatureSprites(options.spriteBase, id, { female: false }),
        cries: options.criesBase ? creatureCries(options.criesBase, id) : { latest: null, legacy: null },
        stats: STATS.map((s) => ({ base_stat: v.stats[s], effort: effort[s] ?? 0, stat: ref("stat", s) })),
        types: v.types.map((t, i) => ({ slot: i + 1, type: ref("type", t) })),
        past_types: [],
        past_abilities: [],
        past_stats: [],
      });
      const sprites = creatureSprites(options.spriteBase, id, { female: false });
      files.set(address("pokemon-form", v.name), {
        id: idOf("pokemon-form", v.name),
        name: v.name,
        order: id,
        form_order: 1,
        is_default: true,
        is_battle_only: false,
        is_mega: false,
        form_name: v.formName,
        pokemon: ref("pokemon", v.name),
        sprites: { front_default: sprites.front_default, back_default: sprites.back_default, front_shiny: sprites.front_shiny, back_shiny: sprites.back_shiny },
        types: v.types.map((t, i) => ({ slot: i + 1, type: ref("type", t) })),
        version_group: versionGroup,
        names: v.formName ? [{ name: `${title(v.formName)} ${title(c.name)}`, language: en() }] : [],
        form_names: v.formName ? [{ name: `${title(v.formName)} Form`, language: en() }] : [],
      });
    }
    const id = idOf("pokemon", c.name);
    const parent = parentOf.get(c.name);
    files.set(address("pokemon-species", c.name), {
      id: idOf("pokemon-species", c.name),
      name: c.name,
      order: id,
      gender_rate: c.genderRate ?? 4,
      capture_rate: c.captureRate,
      base_happiness: c.baseHappiness ?? 50,
      is_baby: false,
      is_legendary: !!c.legendary,
      is_mythical: false,
      hatch_counter: c.hatchCounter ?? 20,
      has_gender_differences: false,
      forms_switchable: false,
      growth_rate: ref("growth-rate", c.growthRate),
      pokedex_numbers: [{ entry_number: id, pokedex: ref("pokedex", "national") }],
      egg_groups: c.eggGroups.map((g) => ref("egg-group", g)),
      color: ref("pokemon-color", c.color),
      shape: ref("pokemon-shape", c.shape),
      evolves_from_species: parent ? ref("pokemon-species", parent) : null,
      evolution_chain: { url: `${base}evolution-chain/${chainOf.get(c.name)}/` },
      habitat: null,
      generation: genOf(c.generation, c.name),
      names: names(c.name),
      pal_park_encounters: [],
      form_descriptions: [],
      flavor_text_entries: [{ flavor_text: c.flavor, language: en(), version }],
      genera: [{ genus: c.genus, language: en() }],
      varieties: [{ is_default: true, pokemon: ref("pokemon", c.name) }, ...(c.forms ?? []).map((f) => ({ is_default: false, pokemon: ref("pokemon", `${c.name}-${f.region}`) }))],
    });
  }

  // ── Generations ──
  const inGen = <T extends { name: string; generation?: string }>(list: T[], g: string) => list.filter((x) => (x.generation ?? def.generations[0].name) === g);
  for (const g of def.generations) {
    files.set(address("generation", g.name), {
      id: idOf("generation", g.name),
      name: g.name,
      abilities: inGen(def.abilities, g.name).map((a) => ref("ability", a.name)),
      main_region: ref("region", g.region),
      moves: inGen(def.moves, g.name).map((m) => ref("move", m.name)),
      names: [{ name: g.title, language: en() }],
      pokemon_species: inGen(def.creatures, g.name).map((c) => ref("pokemon-species", c.name)),
      types: inGen(def.types, g.name).map((t) => ref("type", t.name)),
      version_groups: [versionGroup],
    });
    files.set(address("region", g.region), {
      id: idOf("region", g.region),
      name: g.region,
      locations: [],
      main_generation: ref("generation", g.name),
      names: names(g.region),
      pokedexes: [ref("pokedex", "national")],
      version_groups: [versionGroup],
    });
  }

  // ── The small lookups the game reads ──
  for (const cls of ["status", "physical", "special"]) {
    files.set(address("move-damage-class", cls), {
      id: idOf("move-damage-class", cls),
      name: cls,
      descriptions: [{ description: cls === "status" ? "No damage" : cls === "physical" ? "Physical damage, from attack against defense" : "Special damage, from special attack against special defense", language: en() }],
      moves: def.moves.filter((m) => m.damageClass === cls).map((m) => ref("move", m.name)),
      names: names(cls),
    });
  }
  files.set(address("move-learn-method", "level-up"), {
    id: idOf("move-learn-method", "level-up"),
    name: "level-up",
    names: names("level-up"),
    descriptions: [{ description: "Learned when it reaches a level.", language: en() }],
    version_groups: [versionGroup],
  });
  files.set(address("move-learn-method", "egg"), {
    id: idOf("move-learn-method", "egg"),
    name: "egg",
    names: names("egg"),
    descriptions: [{ description: "Known when it hatches, if a parent knew it.", language: en() }],
    version_groups: [versionGroup],
  });
  for (const t of ["level-up", "trade", "use-item"]) {
    files.set(address("evolution-trigger", t), {
      id: idOf("evolution-trigger", t),
      name: t,
      names: names(t),
      pokemon_species: (evolvedBy.get(t) ?? []).map((c) => ref("pokemon-species", c)),
    });
  }
  files.set(address("version-group", "forgor"), {
    id: 1,
    name: "forgor",
    order: 1,
    generation,
    move_learn_methods: [levelUp, eggMethod],
    pokedexes: [ref("pokedex", "national")],
    regions: [],
    versions: [version],
  });
  files.set(address("language", "en"), { id: idOf("language", "en"), name: "en", official: true, iso639: "en", iso3166: "us", names: [{ name: "English", language: en() }] });

  // Everything else that is pointed at (colours, shapes, move targets…) gets a small file, so no link is dead.
  for (const [kind, m] of ids) {
    for (const [n, id] of m) {
      const at = `${base}${kind}/${id}/`;
      if (!files.has(at)) files.set(at, { id, name: n, names: names(n) });
    }
  }

  // ── Lists, whole (pokeapi.co pages them; the memory source does that too) ──
  const kinds = new Map<string, { name?: string; url: string; id: number }[]>();
  for (const at of files.keys()) {
    const m = at.slice(base.length).match(/^([a-z0-9-]+)\/(\d+)\/$/);
    if (!m) continue;
    const entry = files.get(at) as { name?: string };
    kinds.set(m[1], [...(kinds.get(m[1]) ?? []), { ...(m[1] === "evolution-chain" ? {} : { name: entry.name }), url: at, id: Number(m[2]) }]);
  }
  for (const [kind, entries] of kinds) {
    const results = entries.sort((a, b) => a.id - b.id).map(({ name, url }) => (name === undefined ? { url } : { name, url }));
    files.set(`${base}${kind}/`, { count: results.length, next: null, previous: null, results });
  }
  return files;
}
