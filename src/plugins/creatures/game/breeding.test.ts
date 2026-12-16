import { describe, expect, it } from "vitest";
import type { ChainLink, Pokemon } from "../dex/format";
import { buildDex } from "../dex/build";
import { createDex, memorySource } from "../dex/client";
import { STARTER, STARTER_BASE, STARTER_SPRITES } from "../dex/starter";
import {
  type BreedParent,
  breedingRefusal,
  crackStage,
  eggIsDue,
  eggMovesOf,
  eggShinyOdds,
  eggForm,
  eggSpecies,
  formParent,
  hatchMinutes,
  hatchPace,
  inheritAbility,
  inheritBall,
  inheritIvs,
  inheritMoves,
  inheritNature,
  roles,
  DAYCARE_TIME,
  MASUDA_FACTOR,
} from "./breeding";
import { SHINY_ODDS, seededRng, type StatBlock } from "./rules";

const ref = (name: string) => ({ name, url: `https://x.invalid/${name}/` });
const stats = (n: number): StatBlock => ({ hp: n, attack: n, defense: n, "special-attack": n, "special-defense": n, speed: n });
const abilities = (normal: string[], hidden?: string): Pokemon["abilities"] => [
  ...normal.map((a, i) => ({ is_hidden: false, slot: i + 1, ability: ref(a) })),
  ...(hidden ? [{ is_hidden: true, slot: 3, ability: ref(hidden) }] : []),
];

function parent(over: Partial<BreedParent["creature"]> & { groups?: string[]; species?: string; speciesId?: number; abilities?: Pokemon["abilities"] } = {}): BreedParent {
  const { groups = ["field"], species = "emberkit", speciesId = 1, abilities: ab = abilities(["blaze", "flash-fire"], "keen-eye"), ...c } = over;
  return {
    creature: {
      id: crypto.randomUUID(),
      gender: "female",
      ivs: stats(10),
      nature: "steady",
      ability: "blaze",
      hiddenAbility: false,
      heldItem: null,
      ball: "poke-ball",
      moves: [],
      trainer: { id: "me", name: "Ash", number: 1 },
      speciesId,
      egg: null,
      ...c,
    },
    species: { id: speciesId, name: species, egg_groups: groups.map(ref) },
    abilities: ab,
  };
}

describe("who can breed", () => {
  it("needs a female and a male in a shared egg group", () => {
    expect(breedingRefusal(parent(), parent({ gender: "male" }))).toBeNull();
    expect(breedingRefusal(parent(), parent())).toMatch(/female and a male/);
    expect(breedingRefusal(parent(), parent({ gender: "male", groups: ["water"] }))).toMatch(/egg group/);
    expect(breedingRefusal(parent({ groups: ["water", "field"] }), parent({ gender: "male", groups: ["field"] }))).toBeNull();
  });

  it("Ditto goes with anything but Undiscovered and another Ditto; genderless only with Ditto", () => {
    const ditto = parent({ gender: null, groups: ["ditto"], species: "ditto", speciesId: 132 });
    expect(breedingRefusal(parent({ gender: null, groups: ["mineral"] }), ditto)).toBeNull();
    expect(breedingRefusal(parent({ gender: "male" }), ditto)).toBeNull();
    expect(breedingRefusal(ditto, { ...ditto })).toMatch(/Two/);
    expect(breedingRefusal(parent({ groups: ["no-eggs"] }), ditto)).toMatch(/can't have eggs/);
    expect(breedingRefusal(parent({ gender: null, groups: ["mineral"] }), parent({ gender: null, groups: ["mineral"] }))).toMatch(/without a gender/);
    expect(breedingRefusal(parent({ egg: { left: 1, total: 2 } }), parent({ gender: "male" }))).toMatch(/Eggs/);
  });

  it("the mother is the female, or the one that isn't Ditto", () => {
    const f = parent();
    const m = parent({ gender: "male" });
    expect(roles(m, f).mother).toBe(f);
    const ditto = parent({ gender: null, groups: ["ditto"], speciesId: 132 });
    expect(roles(ditto, m).mother).toBe(m);
  });
});

describe("what hatches", () => {
  const link = (name: string, next: ChainLink[] = [], baby = false): ChainLink => ({ is_baby: baby, species: ref(name), evolution_details: [], evolves_to: next });

  it("is the first of the mother's line; a baby needs its incense on a parent", () => {
    const chain = { chain: link("emberkit", [link("blazefox")]), baby_trigger_item: null };
    expect(eggSpecies(chain, "blazefox", []).name).toBe("emberkit");
    const babies = { chain: link("tiny", [link("marill", [link("azumarill")])], true), baby_trigger_item: ref("sea-incense") };
    expect(eggSpecies(babies, "azumarill", [null, null]).name).toBe("marill");
    expect(eggSpecies(babies, "azumarill", ["sea-incense", null]).name).toBe("tiny");
    expect(eggSpecies({ chain: link("a", [], true), baby_trigger_item: null }, "a", []).name).toBe("a");
  });

  it("passes three IVs, five with a Destiny Knot, a Power item's stat first", () => {
    const rng = seededRng(7);
    for (let i = 0; i < 50; i++) {
      const ivs = inheritIvs(rng, parent({ ivs: stats(31) }), parent({ gender: "male", ivs: stats(31) }));
      expect(Object.values(ivs).filter((v) => v === 31).length).toBeGreaterThanOrEqual(3);
    }
    let fives = 0;
    for (let i = 0; i < 50; i++) {
      const ivs = inheritIvs(rng, parent({ ivs: stats(31), heldItem: "destiny-knot" }), parent({ gender: "male", ivs: stats(31) }));
      if (Object.values(ivs).filter((v) => v === 31).length >= 5) fives++;
    }
    expect(fives).toBe(50);
    for (let i = 0; i < 30; i++) {
      const ivs = inheritIvs(rng, parent({ ivs: { ...stats(0), speed: 30 }, heldItem: "power-anklet" }), parent({ gender: "male" }));
      expect(ivs.speed).toBe(30);
    }
  });

  it("takes an Everstone holder's nature", () => {
    const rng = seededRng(1);
    expect(inheritNature(rng, parent({ nature: "fierce", heldItem: "everstone" }), parent({ gender: "male" }))).toBe("fierce");
    expect(inheritNature(rng, parent(), parent({ gender: "male" }))).toBeNull();
  });

  it("gets the mother's ability slot mostly, and her hidden one 60 % of the time", () => {
    const rng = seededRng(3);
    const child = abilities(["blaze", "flash-fire"], "keen-eye");
    let hidden = 0;
    let same = 0;
    for (let i = 0; i < 2000; i++) {
      if (inheritAbility(rng, parent({ hiddenAbility: true, ability: "keen-eye" }), child).hidden) hidden++;
      if (inheritAbility(rng, parent({ ability: "flash-fire" }), child).ability === "flash-fire") same++;
    }
    expect(hidden / 2000).toBeCloseTo(0.6, 1);
    expect(same / 2000).toBeCloseTo(0.8, 1);
    expect(inheritAbility(rng, parent(), abilities(["torrent"]))).toEqual({ ability: "torrent", hidden: false });
  });

  it("knows its level-1 moves, level-up moves both parents know and egg moves either knows", () => {
    const pokemon = { moves: [] as Pokemon["moves"] } as Pokemon;
    const learn = (name: string, method: string, level = 0) =>
      pokemon.moves.push({ move: ref(name), version_group_details: [{ level_learned_at: level, move_learn_method: ref(method), version_group: ref("g"), order: null }] });
    learn("tackle", "level-up", 1);
    learn("growl", "level-up", 1);
    learn("ember", "level-up", 7);
    learn("razor-leaf", "egg");
    learn("bite", "egg");
    const knows = (...names: string[]) => names.map((name) => ({ name, pp: 10, maxPp: 10 }));
    expect(eggMovesOf(pokemon)).toEqual(["razor-leaf", "bite"]);
    expect(inheritMoves(pokemon, parent({ moves: knows("ember") }), parent({ gender: "male", moves: knows("razor-leaf") }))).toEqual(["growl", "tackle", "razor-leaf"]);
    // growl, tackle (level 1, by name), ember (both know it), razor-leaf, bite: the newest four.
    expect(inheritMoves(pokemon, parent({ moves: knows("ember", "bite") }), parent({ gender: "male", moves: knows("ember", "razor-leaf") }))).toEqual(["tackle", "ember", "razor-leaf", "bite"]);
  });

  it("comes in the mother's ball, never a Master Ball", () => {
    const rng = seededRng(2);
    expect(inheritBall(rng, parent({ ball: "great-ball" }), parent({ gender: "male", speciesId: 4, species: "puddlepup" }))).toBe("great-ball");
    expect(inheritBall(rng, parent({ ball: "master-ball" }), parent({ gender: "male", speciesId: 4 }))).toBe("poke-ball");
    const ditto = parent({ gender: null, groups: ["ditto"], speciesId: 132, ball: "ultra-ball" });
    expect(inheritBall(rng, parent({ gender: "male", ball: "dusk-ball" }), ditto)).toBe("dusk-ball");
  });

  it("is 6× likelier shiny with a parent from another trainer", () => {
    expect(eggShinyOdds(parent(), parent({ gender: "male" }), "me")).toBe(1 / SHINY_ODDS);
    expect(eggShinyOdds(parent(), parent({ gender: "male", trainer: { id: "misty", name: "Misty", number: 2 } }), "me")).toBe(MASUDA_FACTOR / SHINY_ODDS);
  });
});

describe("eggs and the daycare's clock", () => {
  it("hatch after the hatch counter × 6 minutes in the team, twice as fast with Flame Body", () => {
    expect(hatchMinutes({ hatch_counter: 20 })).toBe(120);
    expect(hatchMinutes({ hatch_counter: null })).toBe(120);
    expect(hatchPace([{ ability: "blaze", egg: null }])).toBe(1);
    expect(hatchPace([{ ability: "flame-body", egg: null }])).toBe(2);
    expect(hatchPace([{ ability: "flame-body", egg: { left: 5, total: 10 } }])).toBe(1);
    expect(crackStage({ left: 120, total: 120 })).toBe(0);
    expect(crackStage({ left: 60, total: 120 })).toBe(1);
    expect(crackStage({ left: 10, total: 120 })).toBe(2);
    expect(crackStage({ left: 0, total: 120 })).toBe(3);
  });

  it("an egg is due four hours after the timer started", () => {
    const since = "2026-12-16T08:00:00.000Z";
    expect(eggIsDue(since, new Date(Date.parse(since) + DAYCARE_TIME - 1))).toBe(false);
    expect(eggIsDue(since, new Date(Date.parse(since) + DAYCARE_TIME))).toBe(true);
    expect(eggIsDue(null)).toBe(false);
  });

  it("the starter set has egg moves and hatch counters", async () => {
    const dex = createDex({ base: STARTER_BASE, source: memorySource(buildDex(STARTER, { base: STARTER_BASE, spriteBase: STARTER_SPRITES })) });
    const emberkit = await dex.get("pokemon", 1);
    expect(eggMovesOf(emberkit)).toEqual(["razor-leaf"]);
    expect((await dex.get("pokemon-species", 1)).hatch_counter).toBe(20);
    expect((await dex.get("item", 257)).name).toBe("destiny-knot");
  });
});

describe("regional forms", () => {
  const r = (name: string) => ({ name, url: `https://x.invalid/${name}/1/` });
  const way = (d: Record<string, unknown>) => ({ trigger: r("level-up"), item: null, gender: null, held_item: null, known_move: null, known_move_type: null, location: null, min_level: 28, min_happiness: null, min_beauty: null, min_affection: null, needs_overworld_rain: false, party_species: null, party_type: null, relative_physical_stats: null, time_of_day: "", trade_species: null, turn_upside_down: false, ...d });
  const node = (name: string, details: Record<string, unknown>[], next: ChainLink[] = []): ChainLink => ({ is_baby: false, species: r(name), evolution_details: details.map(way) as ChainLink["evolution_details"], evolves_to: next });
  const cats = node("whiskit", [], [node("sleekat", [{}, { required_pokemon_form: r("whiskit-isles"), evolved_pokemon_form: r("sleekat-isles"), region: r("isles") }]), node("ironpaw", [{ required_pokemon_form: r("whiskit-moors") }])]);

  it("pass on to the egg, walked back to its first stage", () => {
    expect(eggForm(cats, "ironpaw", "ironpaw", true, "whiskit")).toBe("whiskit-moors");
    expect(eggForm(cats, "sleekat", "sleekat-isles", false, "whiskit")).toBe("whiskit-isles");
    expect(eggForm(cats, "whiskit", "whiskit-moors", false, "whiskit")).toBe("whiskit-moors");
    expect(eggForm(cats, "sleekat", "sleekat", true, "whiskit")).toBeNull();
    expect(eggForm(cats, "sleekat", "sleekat-isles", false, "emberkit")).toBeNull();
  });

  it("come from an Everstone holder, else the mother", () => {
    const mother = parent({ gender: "female" });
    const father = parent({ gender: "male" });
    expect(formParent(mother, father)).toBe(mother);
    const stone = parent({ gender: "male", heldItem: "everstone" });
    expect(formParent(mother, stone)).toBe(stone);
    const ditto = parent({ gender: null, heldItem: "everstone", groups: ["ditto"], species: "blob" });
    expect(formParent(parent({ gender: "male" }), ditto).creature.gender).toBe("male");
  });
});
