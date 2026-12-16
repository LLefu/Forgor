import { describe, expect, it } from "vitest";
import { buildDex } from "../dex/build";
import { createDex, memorySource } from "../dex/client";
import { STARTER, STARTER_BASE, STARTER_SPRITES } from "../dex/starter";
import { makeCreature } from "./create";
import { MAX_SIZE, levelForXp, levelProgress, measure, movesAtLevel, natureMultiplier, rememberedMoves, seededRng, sizeFor, sizeLabel, statValue, statsOf, xpForLevel } from "./rules";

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

  it("are never forgotten: what it has known, or for a creature from before, its level's level-up moves", async () => {
    const blazefox = await dex().get("pokemon", 2);
    const four = ["tackle", "fire-fang", "quick-attack", "flamethrower"].map((name) => ({ name, pp: 10, maxPp: 10 }));
    expect(rememberedMoves({ knownMoves: ["growl", "tackle"], moves: four, level: 40 }, blazefox)).toEqual(["growl", "tackle", "fire-fang", "quick-attack", "flamethrower"]);
    const before = rememberedMoves({ knownMoves: null, moves: four, level: 40 }, blazefox);
    expect(before).toEqual(expect.arrayContaining(["ember", "growl", "tackle", "fire-fang", "quick-attack", "flamethrower"]));
    expect(new Set(before).size).toBe(before.length);
    // Nothing above its level.
    expect(rememberedMoves({ knownMoves: null, moves: four.slice(0, 1), level: 1 }, blazefox)).toEqual(["ember", "growl", "tackle"]);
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

describe("size", () => {
  it("is two dice: 0–255, mostly near the middle", () => {
    const rng = seededRng(3);
    const sizes = Array.from({ length: 2000 }, () => sizeFor(rng));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(MAX_SIZE);
    const middle = sizes.filter((s) => s >= 64 && s <= 191).length / sizes.length;
    expect(middle).toBeGreaterThan(0.7);
  });

  it("scales height ×0.8–1.2 and weight with its square", () => {
    const species = { height: 10, weight: 100 }; // 1 m, 10 kg
    expect(measure(species, 0)).toEqual({ height: 0.8, weight: 6.4 });
    expect(measure(species, MAX_SIZE)).toEqual({ height: 1.2, weight: 14.4 });
    expect(measure(species, 999)).toEqual(measure(species, MAX_SIZE));
    expect([0, 10, 128, 240, 255].map(sizeLabel)).toEqual(["Mini", "Small", "Average", "Big", "Jumbo"]);
  });
});

describe("hidden ability", () => {
  it("a creature in the hidden slot gets its species' hidden ability; others never do", async () => {
    const hidden = await makeCreature(dex(), 1, 10, "wild", seededRng(1), { hidden: true });
    expect(hidden).toMatchObject({ hiddenAbility: true, ability: "keen-eye" });
    for (let i = 0; i < 20; i++) {
      const plain = await makeCreature(dex(), 1, 10, "wild", seededRng(i));
      expect(plain.hiddenAbility).toBe(false);
      expect(plain.ability).not.toBe("keen-eye");
    }
  });
});
