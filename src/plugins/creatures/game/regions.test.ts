import { describe, expect, it } from "vitest";
import { generationOfWeek, isRegionalFormName, regionOfName, weekEnds, weekOf, weekPlan } from "./regions";

const WEEKS = Array.from({ length: 9 }, (_, i) => ({ generation: { id: i + 1 } }));
const WEEK = 7 * 86_400_000;
const monday = Date.UTC(2026, 11, 21); // a Monday: the week the order starts

describe("the generation of the week", () => {
  it("changes on Monday 00:00 UTC", () => {
    expect(weekOf(new Date(monday))).toBe(weekOf(new Date(monday + WEEK - 1)));
    expect(weekOf(new Date(monday - 1))).toBe(weekOf(new Date(monday)) - 1);
    expect(weekEnds(new Date(monday + 3 * 86_400_000)).getTime()).toBe(monday + WEEK);
  });

  it("goes through the generations in order, one a week, from 21 December 2026", () => {
    const ids = Array.from({ length: 20 }, (_, i) => generationOfWeek(WEEKS, new Date(monday + i * WEEK + 3600_000))!.generation.id);
    expect(ids).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 1, 2, 3, 4, 5, 6, 7, 8, 9, 1, 2]);
    // Before the start (the game's first week, 14 December) it's the first generation too.
    expect(generationOfWeek(WEEKS, new Date(monday - WEEK + 3600_000))!.generation.id).toBe(1);
    expect(generationOfWeek(WEEKS, new Date(Date.UTC(2026, 11, 17, 12)))!.generation.id).toBe(1);
  });

  it("is the same for everyone, whatever order their list is in", () => {
    const at = new Date(monday + 3 * WEEK + 1000);
    expect(generationOfWeek([...WEEKS].reverse(), at)).toEqual(generationOfWeek(WEEKS, at));
  });

  it("has none without generations", () => {
    expect(generationOfWeek([], new Date())).toBeNull();
  });

  it("puts a region without a generation of its own with the generation of its games", () => {
    const gens = [
      { id: 8, name: "generation-viii", title: "Generation VIII", mainRegion: 8 },
      { id: 9, name: "generation-ix", title: "Generation IX", mainRegion: 10 },
    ];
    const regions = [
      { id: 9, name: "r9", title: "R9", generation: 8 },
      { id: 8, name: "r8", title: "R8", generation: 8 },
      { id: 10, name: "r10", title: "R10", generation: 9 },
      { id: 11, name: "r11", title: "R11", generation: null },
    ];
    const plan = weekPlan(gens, regions);
    expect(plan.map((w) => [w.generation.id, w.regions.map((r) => r.id)])).toEqual([
      [8, [8, 9]],
      [9, [10]],
    ]);
  });

  it("reads regional names", () => {
    expect(isRegionalFormName("moors", "moors")).toBe(true);
    expect(isRegionalFormName("mesa-combat-breed", "mesa")).toBe(true);
    expect(isRegionalFormName("moorish", "moors")).toBe(false);
    expect(isRegionalFormName("moors-cap", "moors")).toBe(false);
    expect(regionOfName("bullox-mesa-aqua-breed", ["moors", "mesa"])).toBe("mesa");
    expect(regionOfName("whiskit-moors", ["moors", "mesa"])).toBe("moors");
    expect(regionOfName("moors-thing", ["moors"])).toBeNull();
  });
});
