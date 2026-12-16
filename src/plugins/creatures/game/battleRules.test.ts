import type { EvolutionDetail } from "../dex/format";
import { describe, expect, it } from "vitest";
import { buildDex } from "../dex/build";
import { createDex, memorySource } from "../dex/client";
import { STARTER, STARTER_BASE, STARTER_SPRITES } from "../dex/starter";
import {
  addEffort,
  catchValue,
  escapeChance,
  escapes,
  evolutionAt,
  healStep,
  movesLearnedBetween,
  throwBall,
  tradeEvolution,
  itemEvolution,
  xpGained,
} from "./battleRules";
import { seededRng, type StatBlock } from "./rules";

const dex = () => createDex({ base: STARTER_BASE, source: memorySource(buildDex(STARTER, { base: STARTER_BASE, spriteBase: STARTER_SPRITES })) });
const ZERO: StatBlock = { hp: 0, attack: 0, defense: 0, "special-attack": 0, "special-defense": 0, speed: 0 };

describe("escaping", () => {
  it("always works when you're as fast, a ghost or Run Away; never when trapped", () => {
    expect(escapeChance({ speed: 50, wildSpeed: 50, attempt: 1 })).toBe(1);
    expect(escapeChance({ speed: 10, wildSpeed: 50, attempt: 1, alwaysEscapes: true, trapped: true })).toBe(1);
    expect(escapeChance({ speed: 90, wildSpeed: 50, attempt: 1, trapped: true })).toBe(0);
  });

  it("uses Speed × 128 / the wild's Speed + 30 per earlier try, out of 256", () => {
    expect(escapeChance({ speed: 25, wildSpeed: 50, attempt: 1 })).toBe(64 / 256);
    expect(escapeChance({ speed: 25, wildSpeed: 50, attempt: 3 })).toBe(124 / 256);
    expect(escapeChance({ speed: 49, wildSpeed: 50, attempt: 5 })).toBe(245 / 256);
    expect(escapeChance({ speed: 49, wildSpeed: 50, attempt: 6 })).toBe(1);
  });

  it("rolls against that chance", () => {
    const rng = seededRng(3);
    let got = 0;
    for (let i = 0; i < 4000; i++) if (escapes({ speed: 25, wildSpeed: 50, attempt: 1 }, rng)) got++;
    expect(got / 4000).toBeCloseTo(0.25, 1);
  });
});

describe("experience and effort", () => {
  it("follows the scaled formula: more for beating a higher level, split between those who fought", () => {
    // b = 64, defeated level 5, own level 5: 64·5/5 · (20/20)^2.5 + 1 = 65.
    expect(xpGained({ baseExperience: 64, defeatedLevel: 5, level: 5, splitBetween: 1 })).toBe(65);
    expect(xpGained({ baseExperience: 64, defeatedLevel: 5, level: 5, splitBetween: 2 })).toBe(33);
    expect(xpGained({ baseExperience: 64, defeatedLevel: 10, level: 5, splitBetween: 1 })).toBeGreaterThan(128);
    expect(xpGained({ baseExperience: 64, defeatedLevel: 5, level: 30, splitBetween: 1 })).toBeLessThan(20);
    expect(xpGained({ baseExperience: 64, defeatedLevel: 5, level: 100, splitBetween: 1 })).toBe(0);
  });

  it("adds the defeated creature's effort, up to 252 a stat and 510 in all", () => {
    const yields = { stats: [{ base_stat: 1, effort: 2, stat: { name: "speed", url: "" } }, { base_stat: 1, effort: 1, stat: { name: "attack", url: "" } }] };
    expect(addEffort(ZERO, yields)).toMatchObject({ speed: 2, attack: 1 });
    expect(addEffort({ ...ZERO, speed: 251 }, yields).speed).toBe(252);
    expect(addEffort({ ...ZERO, hp: 252, defense: 252, speed: 5 }, yields)).toMatchObject({ attack: 1, speed: 5 }); // in stat order, like the games
  });
});

describe("growing", () => {
  it("learns the moves of the levels it passed", async () => {
    const emberkit = await dex().get("pokemon", 1);
    expect(movesLearnedBetween(emberkit, 5, 13, ["tackle", "growl"])).toEqual(["ember", "fire-fang"]);
    expect(movesLearnedBetween(emberkit, 7, 7, [])).toEqual([]);
  });

  it("evolves by level", async () => {
    const species = await dex().get("pokemon-species", 1);
    const chain = await dex().follow("evolution-chain", species.evolution_chain!);
    const at = (level: number) => ({ level, gender: "male" as const, friendship: 70, moves: [], moveTypes: [], time: "day" as const });
    expect(evolutionAt(chain.chain, "emberkit", at(15))).toBeNull();
    expect(evolutionAt(chain.chain, "emberkit", at(16))?.name).toBe("blazefox");
    expect(evolutionAt(chain.chain, "blazefox", at(50))).toBeNull();
  });

  it("evolves by friendship, time of day and a move's type; never by conditions the game doesn't have", () => {
    const none: EvolutionDetail = {
      trigger: { name: "level-up", url: "" },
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
    };
    const link = (name: string, details: Partial<EvolutionDetail>[]) => ({
      is_baby: false,
      species: { name, url: "" },
      evolution_details: details.map((d) => ({ ...none, ...d })),
      evolves_to: [],
    });
    const chain = {
      is_baby: false,
      species: { name: "base", url: "" },
      evolution_details: [],
      evolves_to: [
        link("by-day", [{ min_happiness: 160, time_of_day: "day" }]),
        link("by-night", [{ min_happiness: 160, time_of_day: "night" }]),
        link("by-fairy", [{ min_happiness: 160, known_move_type: { name: "fairy", url: "" } }]),
        link("by-affection", [{ min_affection: 2 }]),
        link("by-place", [{ min_happiness: 100, location: { name: "cave", url: "" } }]),
      ],
    };
    const c = { level: 10, gender: null, friendship: 159, moves: ["tackle"], moveTypes: ["normal"], time: "day" as const };
    expect(evolutionAt(chain, "base", c)).toBeNull();
    expect(evolutionAt(chain, "base", { ...c, friendship: 160 })?.name).toBe("by-day");
    expect(evolutionAt(chain, "base", { ...c, friendship: 200, time: "night" as const })?.name).toBe("by-night");
    expect(evolutionAt(chain, "base", { ...c, friendship: 160, time: "night" as const, moveTypes: ["fairy"] })?.name).toBe("by-night");
    // Night and the fairy line both fit: the first that fits wins, like the games' order.
    const noTime = { ...chain, evolves_to: chain.evolves_to.slice(2) };
    expect(evolutionAt(noTime, "base", { ...c, friendship: 160, moveTypes: ["fairy"] })?.name).toBe("by-fairy");
    expect(evolutionAt(noTime, "base", { ...c, friendship: 255 })).toBeNull();
    // Holding an item at night (a fang): any level-up, and the item is used up.
    const fang = { ...chain, evolves_to: [link("by-fang", [{ held_item: { name: "razor-fang", url: "" }, time_of_day: "night" }])] };
    expect(evolutionAt(fang, "base", { ...c, time: "night" as const })).toBeNull();
    expect(evolutionAt(fang, "base", { ...c, held: "razor-fang" })).toBeNull();
    expect(evolutionAt(fang, "base", { ...c, time: "night" as const, held: "razor-fang" })).toMatchObject({ name: "by-fang", usedItem: "razor-fang" });
  });
});

describe("trading", () => {
  const detail = (d: Partial<EvolutionDetail>): EvolutionDetail => ({
    trigger: { name: "trade", url: "" },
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
  const line = (from: string, into: string, d: Partial<EvolutionDetail>) => ({
    is_baby: false,
    species: { name: from, url: "" },
    evolution_details: [],
    evolves_to: [{ is_baby: false, species: { name: into, url: "" }, evolution_details: [detail(d)], evolves_to: [] }],
  });

  it("evolves by trading, for a particular partner, or holding an item (used up)", () => {
    expect(tradeEvolution(line("rocky", "boulder", {}), "rocky", "anyone")?.name).toBe("boulder");
    expect(tradeEvolution(line("rocky", "boulder", {}), "boulder", "anyone")).toBeNull();
    const pair = line("snail", "knight", { trade_species: { name: "beetle", url: "" } });
    expect(tradeEvolution(pair, "snail", "beetle")?.name).toBe("knight");
    expect(tradeEvolution(pair, "snail", "rocky")).toBeNull();
    const scale = line("scaly", "shiny", { held_item: { name: "prism-scale", url: "" } });
    expect(tradeEvolution(scale, "scaly", "x")).toBeNull();
    expect(tradeEvolution(scale, "scaly", "x", "charcoal")).toBeNull();
    expect(tradeEvolution(scale, "scaly", "x", "prism-scale")).toMatchObject({ name: "shiny", url: "", usedItem: "prism-scale" });
    // An Everstone keeps it as it is.
    expect(tradeEvolution(line("rocky", "boulder", {}), "rocky", "x", "everstone")).toBeNull();
    // A level-up evolution isn't a trade one.
    expect(tradeEvolution(line("kit", "fox", { trigger: { name: "level-up", url: "" }, min_level: 16 }), "kit", "x")).toBeNull();
  });

  it("evolves by using an item on it (a stone), when its conditions fit", () => {
    const stone = line("sprout", "grove", { trigger: { name: "use-item", url: "" }, item: { name: "leaf-stone", url: "" } });
    expect(itemEvolution(stone, "sprout", "leaf-stone", { gender: null, time: "day" as const })?.name).toBe("grove");
    expect(itemEvolution(stone, "sprout", "fire-stone", { gender: null, time: "day" as const })).toBeNull();
    const female = line("kit", "queen", { trigger: { name: "use-item", url: "" }, item: { name: "moon-stone", url: "" }, gender: 1 });
    expect(itemEvolution(female, "kit", "moon-stone", { gender: "male", time: "day" as const })).toBeNull();
    expect(itemEvolution(female, "kit", "moon-stone", { gender: "female", time: "day" as const })?.name).toBe("queen");
  });

  it("gives creatures from another trainer 1.5× experience", () => {
    const x = { baseExperience: 64, defeatedLevel: 10, level: 10, splitBetween: 1 };
    expect(xpGained({ ...x, outsider: true })).toBe(Math.floor(xpGained(x) * 1.5));
  });
});

describe("catching", () => {
  it("is easier at low HP, asleep and at low levels", () => {
    const base = { maxHp: 100, hp: 100, captureRate: 45, level: 20, status: null } as const;
    expect(catchValue(base)).toBe(15);
    expect(catchValue({ ...base, hp: 1 })).toBeCloseTo(44.7, 1);
    expect(catchValue({ ...base, status: "slp" })).toBe(37.5);
    expect(catchValue({ ...base, level: 5 })).toBeCloseTo(15 * 2.6);
  });

  it("always catches from 255 on, and about as often as the formula says otherwise", () => {
    const rng = seededRng(9);
    expect(throwBall({ maxHp: 10, hp: 1, captureRate: 255, level: 20, status: null }, rng).caught).toBe(true);
    // X = 15: Y = 65536 / (255/15)^(3/16) ≈ 38,537; four checks ≈ (Y/65536)^4 ≈ 12%.
    let caught = 0;
    for (let i = 0; i < 4000; i++) if (throwBall({ maxHp: 100, hp: 100, captureRate: 45, level: 20, status: null }, rng).caught) caught++;
    expect(caught / 4000).toBeCloseTo(0.12, 1);
  });
});

describe("healing", () => {
  it("goes from nothing to full in an hour of running time", () => {
    expect(healStep(60, 0, 60)).toBe(1);
    expect(healStep(60, 0, 1800)).toBe(30);
    expect(healStep(60, 50, 3600)).toBe(60);
    expect(healStep(60, 60, 60)).toBe(60);
  });
});
