import { describe, expect, it } from "vitest";
import { SECONDS_PER_STEP, addBattle, addSteps, emptyBattleTally, readTally } from "./tally";

describe("the tally", () => {
  it("adds a battle: moves, beaten species, damage and recoil", () => {
    const t = addBattle(null, { ...emptyBattleTally(), damage: 12, recoil: 3, moves: { tackle: 2 }, defeated: ["a", "a"] });
    expect(t).toEqual({ damage: 12, recoil: 3, moves: { tackle: 2 }, defeated: { a: 2 } });
    expect(addBattle(t, { ...emptyBattleTally(), damage: 5, moves: { tackle: 1 }, defeated: ["b"] })).toEqual({ damage: 17, recoil: 3, moves: { tackle: 3 }, defeated: { a: 2, b: 1 } });
  });

  it("fainting starts damage and recoil again", () => {
    expect(addBattle({ damage: 40, recoil: 9, steps: 5 }, { ...emptyBattleTally(), damage: 10, fainted: true })).toEqual({ steps: 5 });
  });

  it("counts steps from running time", () => {
    expect(addSteps(null, 60)).toEqual({ steps: 60 / SECONDS_PER_STEP });
    expect(addSteps({ steps: 20 }, 60)?.steps).toBe(40);
  });

  it("reads only numbers and known shapes", () => {
    expect(readTally({ steps: 3, damage: "x", moves: { tackle: 2, "BAD KEY": 1 }, defeated: [1] })).toEqual({ steps: 3, moves: { tackle: 2 } });
    expect(readTally(null)).toBeNull();
    expect(readTally({})).toBeNull();
  });
});
