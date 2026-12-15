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

  it("evolves by level only (other conditions don't happen yet)", async () => {
    const species = await dex().get("pokemon-species", 1);
    const chain = await dex().follow("evolution-chain", species.evolution_chain!);
    expect(evolutionAt(chain.chain, "emberkit", 15, "male")).toBeNull();
    expect(evolutionAt(chain.chain, "emberkit", 16, "male")?.name).toBe("blazefox");
    expect(evolutionAt(chain.chain, "blazefox", 50, "male")).toBeNull();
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
