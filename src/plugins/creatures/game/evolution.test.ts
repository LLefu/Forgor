import { describe, expect, it } from "vitest";
import type { ChainLink, EvolutionDetail } from "../dex/format";
import { EVOLVE_COINS, battleEvolution, evolutionAt, formBefore, itemEvolution, rollOf, shedSpecies, tradeEvolution, type EvolveCheck } from "./evolution";

const ref = (name: string, id = 1) => ({ name, url: `https://x.invalid/${name}/${id}/` });
const detail = (d: Partial<EvolutionDetail> & { trigger?: EvolutionDetail["trigger"] }): EvolutionDetail => ({
  trigger: ref("level-up"),
  item: null,
  gender: null,
  held_item: null,
  known_move: null,
  known_move_type: null,
  location: null,
  min_level: null,
  min_happiness: null,
  min_beauty: null,
  min_affection: null,
  needs_overworld_rain: false,
  party_species: null,
  party_type: null,
  relative_physical_stats: null,
  time_of_day: "",
  trade_species: null,
  turn_upside_down: false,
  ...d,
});
const link = (name: string, details: Partial<EvolutionDetail>[] = [], next: ChainLink[] = []): ChainLink => ({
  is_baby: false,
  species: ref(name),
  evolution_details: details.map(detail),
  evolves_to: next,
});
const base: EvolveCheck = { level: 30, gender: "male", friendship: 70, moves: [], moveTypes: [], time: "day" };
const moors = { names: ["whiskit-moors"], isDefault: false };

/** A cat line like the games': the plain one, a regional one evolving into its own species, another region's own way. */
const cats = link("whiskit", [], [
  link("sleekat", [
    { min_level: 28 },
    { min_happiness: 160, required_pokemon_form: ref("whiskit-isles"), evolved_pokemon_form: ref("sleekat-isles"), region: ref("isles", 7) },
  ]),
  link("ironpaw", [{ min_level: 28, required_pokemon_form: ref("whiskit-moors") }]),
]);

describe("forms and regions", () => {
  it("the default variety takes the plain way, a regional form only its own", () => {
    expect(evolutionAt(cats, "whiskit", base)).toMatchObject({ name: "sleekat", form: null });
    expect(evolutionAt(cats, "whiskit", { ...base, form: moors })).toMatchObject({ name: "ironpaw" });
  });

  it("a region's way only in its week, and into its form", () => {
    const isles = { ...base, friendship: 200, form: { names: ["whiskit-isles"], isDefault: false } };
    expect(evolutionAt(cats, "whiskit", isles)).toBeNull();
    expect(evolutionAt(cats, "whiskit", { ...isles, regions: [7] })).toMatchObject({ name: "sleekat", form: "sleekat-isles" });
  });

  it("a region's way wins over the plain one in its week", () => {
    const spark = link("sparkmouse", [], [link("sparkling", [{ min_level: 1 }], [link("sparkcat", [{ trigger: ref("use-item"), item: ref("thunder-stone") }, { trigger: ref("use-item"), item: ref("thunder-stone"), region: ref("isles", 7), evolved_pokemon_form: ref("sparkcat-isles") }])])]);
    expect(itemEvolution(spark, "sparkling", "thunder-stone", { gender: "male", time: "day" })).toMatchObject({ form: null });
    expect(itemEvolution(spark, "sparkling", "thunder-stone", { gender: "male", time: "day", regions: [7] })).toMatchObject({ form: "sparkcat-isles" });
  });

  it("skips other games' ways", () => {
    const old = link("a", [], [link("b", [{ min_level: 10, is_default: false }])]);
    expect(evolutionAt(old, "a", base)).toBeNull();
  });

  it("breeding walks a form back: Ironpaw's egg is a Moors Whiskit, an Isles Sleekat's an Isles one", () => {
    expect(formBefore(cats, "ironpaw", "ironpaw", true)).toBe("whiskit-moors");
    expect(formBefore(cats, "sleekat", "sleekat-isles", false)).toBe("whiskit-isles");
    expect(formBefore(cats, "sleekat", "sleekat", true)).toBeNull();
  });
});

describe("level-up conditions", () => {
  it("someone in the team of a species or type", () => {
    const l = link("a", [], [link("b", [{ min_level: 20, party_species: ref("remo") }]), link("c", [{ min_level: 20, party_type: ref("dark") }])]);
    expect(evolutionAt(l, "a", base)).toBeNull();
    expect(evolutionAt(l, "a", { ...base, party: { species: ["remo"], types: [] } })).toMatchObject({ name: "b" });
    expect(evolutionAt(l, "a", { ...base, party: { species: [], types: ["dark"] } })).toMatchObject({ name: "c" });
  });

  it("Attack against Defense picks one of three", () => {
    const l = link("a", [], [link("hi", [{ min_level: 20, relative_physical_stats: 1 }]), link("lo", [{ min_level: 20, relative_physical_stats: -1 }]), link("eq", [{ min_level: 20, relative_physical_stats: 0 }])]);
    expect(evolutionAt(l, "a", { ...base, stats: { attack: 50, defense: 40 } })?.name).toBe("hi");
    expect(evolutionAt(l, "a", { ...base, stats: { attack: 40, defense: 50 } })?.name).toBe("lo");
    expect(evolutionAt(l, "a", { ...base, stats: { attack: 45, defense: 45 } })?.name).toBe("eq");
    expect(evolutionAt(l, "a", base)).toBeNull();
  });

  it("steps, a duel's level-up and a level-up in battle", () => {
    const l = link("a", [], [link("walk", [{ min_steps: 1000 }])]);
    expect(evolutionAt(l, "a", { ...base, tally: { steps: 999 } })).toBeNull();
    expect(evolutionAt(l, "a", { ...base, tally: { steps: 1000 } })?.name).toBe("walk");
    const duel = link("a", [], [link("b", [{ min_level: 38, needs_multiplayer: true }])]);
    expect(evolutionAt(duel, "a", { ...base, level: 38 })).toBeNull();
    expect(evolutionAt(duel, "a", { ...base, level: 38, multiplayer: true })?.name).toBe("b");
    const fight = link("a", [], [link("b", [{ trigger: ref("in-battle-level-up"), min_level: 25 }])]);
    expect(evolutionAt(fight, "a", base)).toBeNull();
    expect(evolutionAt(fight, "a", { ...base, inBattle: true })?.name).toBe("b");
  });

  it("splits a fixed chance by the creature's roll (99 to 1)", () => {
    const l = link("a", [], [link("two", [{ min_level: 25, condition_expression: { percentage_chance: 99 } }]), link("three", [{ min_level: 25, condition_expression: { percentage_chance: 1 } }])]);
    expect(evolutionAt(l, "a", { ...base, roll: 0 })?.name).toBe("three");
    expect(evolutionAt(l, "a", { ...base, roll: 1 })?.name).toBe("two");
    expect(evolutionAt(l, "a", { ...base, roll: 99 })?.name).toBe("two");
    expect(rollOf("x")).toBe(rollOf("x"));
    expect(rollOf("abc")).toBeGreaterThanOrEqual(0);
  });

  it("two forms split by nature", () => {
    const l = link("spark", [], [
      link("rocker", [
        { min_level: 30, allowed_natures: [ref("hardy"), ref("jolly")], evolved_pokemon_form: ref("rocker-amped") },
        { min_level: 30, allowed_natures: [ref("bold"), ref("calm")], evolved_pokemon_form: ref("rocker-low-key") },
      ]),
    ]);
    expect(evolutionAt(l, "spark", { ...base, nature: "jolly" })?.form).toBe("rocker-amped");
    expect(evolutionAt(l, "spark", { ...base, nature: "calm" })?.form).toBe("rocker-low-key");
    // A nature neither lists (or none known): no evolution, never a guessed form.
    expect(evolutionAt(l, "spark", { ...base, nature: "lonely" })).toBeNull();
    expect(evolutionAt(l, "spark", base)).toBeNull();
  });

  it("the full moon at night", () => {
    const l = link("a", [], [link("b", [{ min_level: 10, time_of_day: "full-moon" }])]);
    const full = new Date(Date.UTC(2025, 0, 13, 22, 27));
    expect(evolutionAt(l, "a", { ...base, time: "night", at: full })?.name).toBe("b");
    expect(evolutionAt(l, "a", { ...base, time: "day", at: full })).toBeNull();
    expect(evolutionAt(l, "a", { ...base, time: "night", at: new Date(Date.UTC(2025, 0, 29, 12)) })).toBeNull();
  });

  it("counted ways: a move used, recoil, three of its kind beaten, 999 coins", () => {
    const l = link("a", [], [
      link("m", [{ trigger: ref("use-move"), used_move: ref("barb-barrage"), min_move_count: 20 }]),
      link("r", [{ trigger: ref("recoil-damage"), min_damage_taken: 294 }]),
    ]);
    expect(evolutionAt(l, "a", { ...base, tally: { moves: { "barb-barrage": 19 } } })).toBeNull();
    expect(evolutionAt(l, "a", { ...base, tally: { moves: { "barb-barrage": 20 } } })?.name).toBe("m");
    expect(evolutionAt(l, "a", { ...base, tally: { recoil: 300 } })?.name).toBe("r");
    const blade = link("a", [], [link("b", [{ trigger: ref("three-defeated-bisharp") }])]);
    expect(evolutionAt(blade, "a", { ...base, tally: { defeated: { a: 2 } } })).toBeNull();
    expect(evolutionAt(blade, "a", { ...base, tally: { defeated: { a: 3 } } })?.name).toBe("b");
    const coins = link("a", [], [link("b", [{ trigger: ref("gimmighoul-coins") }])]);
    expect(evolutionAt(coins, "a", { ...base, coins: EVOLVE_COINS - 1 })).toBeNull();
    expect(evolutionAt(coins, "a", { ...base, coins: EVOLVE_COINS })).toMatchObject({ name: "b", coins: EVOLVE_COINS });
  });

  it("a plain level-up way needs some condition", () => {
    expect(evolutionAt(link("a", [], [link("b", [{}])]), "a", base)).toBeNull();
  });
});

describe("after a battle, trades and shedding", () => {
  it("three critical hits in one battle; damage taken without fainting", () => {
    const l = link("a", [], [link("crit", [{ trigger: ref("three-critical-hits") }]), link("hurt", [{ trigger: ref("take-damage"), min_damage_taken: 49 }])]);
    expect(battleEvolution(l, "a", base, 2)).toBeNull();
    expect(battleEvolution(l, "a", base, 3)?.name).toBe("crit");
    expect(battleEvolution(l, "a", { ...base, tally: { damage: 49 } }, 0)?.name).toBe("hurt");
  });

  it("trades keep form rules", () => {
    const l = link("a", [], [link("b", [{ trigger: ref("trade") }])]);
    expect(tradeEvolution(l, "a", null)).toMatchObject({ name: "b" });
    expect(tradeEvolution(l, "a", null, null, { form: moors })).toBeNull();
  });

  it("the shed species", () => {
    const l = link("a", [], [link("b", [{ min_level: 20 }]), link("shell", [{ trigger: ref("shed") }])]);
    expect(shedSpecies(l, "a")?.name).toBe("shell");
    expect(evolutionAt(l, "a", base)?.name).toBe("b");
  });
});
