import { describe, expect, it } from "vitest";
import { buildDex } from "../dex/build";
import { createDex, memorySource } from "../dex/client";
import { STARTER, STARTER_BASE, STARTER_SPRITES } from "../dex/starter";
import { makeCreature } from "./create";
import { levelForXp, levelProgress, movesAtLevel, natureMultiplier, seededRng, statValue, statsOf, xpForLevel } from "./rules";

const dex = () => createDex({ base: STARTER_BASE, source: memorySource(buildDex(STARTER, { base: STARTER_BASE, spriteBase: STARTER_SPRITES })) });

describe("stats", () => {
  it("follow the classic formula", () => {
    // Base 39 HP, IV 31, EV 0, level 5: floor((78 + 31) * 5 / 100) + 5 + 10 = 20
    expect(statValue("hp", 39, 31, 0, 5)).toBe(20);
    // Base 52 attack, IV 0, level 50, +10%: floor((floor(104 * 50 / 100) + 5) * 1.1) = 62
    expect(statValue("attack", 52, 0, 0, 50, 1.1)).toBe(62);
    // Effort values count a quarter: 252 EVs = +63 at level 100.
    expect(statValue("speed", 100, 31, 252, 100) - statValue("speed", 100, 31, 0, 100)).toBe(63);
    expect(statValue("hp", 1, 31, 252, 100)).toBe(1);
  });

  it("use the nature's raised and lowered stat", () => {
    const fierce = { increased_stat: { name: "attack", url: "" }, decreased_stat: { name: "defense", url: "" } };
    expect(natureMultiplier(fierce, "attack")).toBe(1.1);
    expect(natureMultiplier(fierce, "defense")).toBe(0.9);
    expect(natureMultiplier(fierce, "hp")).toBe(1);
    expect(natureMultiplier({ increased_stat: null, decreased_stat: null }, "speed")).toBe(1);
  });
});

describe("levels", () => {
  it("come from the growth rate's table", async () => {
    const growth = await dex().get("growth-rate", 1); // steady: x³
    expect(xpForLevel(growth, 1)).toBe(0);
    expect(xpForLevel(growth, 5)).toBe(125);
    expect(levelForXp(growth, 124)).toBe(4);
    expect(levelForXp(growth, 125)).toBe(5);
    expect(levelForXp(growth, 10 ** 9)).toBe(100);
    expect(levelProgress(growth, 125 + (216 - 125) / 2)).toBeCloseTo(0.5);
  });
});

describe("moves", () => {
  it("are the last four learned by that level", async () => {
    const blazefox = await dex().get("pokemon", 2);
    expect(movesAtLevel(blazefox, 1)).toEqual(["ember", "growl", "tackle"]);
    expect(movesAtLevel(blazefox, 5)).toEqual(["ember", "growl", "tackle"]);
    expect(movesAtLevel(blazefox, 40)).toEqual(["tackle", "fire-fang", "quick-attack", "flamethrower"]);
  });
});

describe("a new creature", () => {
  it("gets its level's XP, moves with their PP, a nature, an ability and full HP", async () => {
    const c = await makeCreature(dex(), 1, 5, "starter", seededRng(42));
    expect(c).toMatchObject({ speciesId: 1, pokemonId: 1, level: 5, xp: Math.floor((5 * 125) / 4), ability: "blaze", origin: "starter", nickname: null });
    expect(c.moves).toEqual([
      { name: "growl", pp: 40, maxPp: 40 },
      { name: "tackle", pp: 35, maxPp: 35 },
    ]);
    expect(STARTER.natures.map((n) => n.name)).toContain(c.nature);
    expect(Object.values(c.ivs).every((iv) => iv >= 0 && iv <= 31)).toBe(true);
    expect(Object.values(c.evs).every((v) => v === 0)).toBe(true);
    const pokemon = await dex().get("pokemon", 1);
    const nature = await dex().get("nature", STARTER.natures.findIndex((n) => n.name === c.nature) + 1);
    expect(c.hp).toBe(statsOf(pokemon, c, nature).hp);
  });

  it("is the same for the same seed and differs otherwise", async () => {
    const a = await makeCreature(dex(), 4, 5, "starter", seededRng(7));
    const b = await makeCreature(dex(), 4, 5, "starter", seededRng(7));
    const c = await makeCreature(dex(), 4, 5, "starter", seededRng(8));
    expect({ ...a, id: "", caughtAt: "" }).toEqual({ ...b, id: "", caughtAt: "" });
    expect(a.ivs).not.toEqual(c.ivs);
    expect(a.id).not.toBe(b.id);
  });
});
