import { describe, expect, it } from "vitest";
import type { PlacedCreature } from "@/data/creatures";
import { bestOf, readCounters } from "./players";

const c = (over: Partial<PlacedCreature>) =>
  ({ id: "x", speciesId: 1, pokemonId: 1, formId: null, gender: null, shiny: false, level: 5, nickname: null, caughtAt: "2026-12-01", at: { place: "box", box: 0, slot: 0 }, ...over }) as PlacedCreature;

describe("bestOf", () => {
  it("picks the highest level, then the team, then the oldest", () => {
    expect(bestOf([])).toBeNull();
    expect(bestOf([c({ id: "a", level: 5 }), c({ id: "b", level: 9, speciesId: 2, pokemonId: 2 })])?.speciesId).toBe(2);
    const team = c({ level: 9, speciesId: 3, pokemonId: 3, at: { place: "team", slot: 0 } });
    expect(bestOf([c({ level: 9, speciesId: 4, pokemonId: 4 }), team])?.speciesId).toBe(3);
    expect(bestOf([c({ level: 9, speciesId: 5, caughtAt: "2026-12-05" }), c({ level: 9, speciesId: 6, caughtAt: "2026-12-02" })])?.speciesId).toBe(6);
  });

  it("only passes ids and looks", () => {
    expect(bestOf([c({ nickname: "  Sparky ", gender: "female", shiny: true, formId: 10001 })])).toEqual({
      speciesId: 1,
      pokemonId: 1,
      formId: 10001,
      gender: "female",
      shiny: true,
      level: 5,
      nickname: "Sparky",
    });
  });
});

describe("readCounters", () => {
  it("cleans what's read", () => {
    expect(readCounters(null)).toBeNull();
    expect(readCounters({ battlesWon: 3, caught: -1 })).toEqual({ battlesWon: 3, caught: 0 });
  });
});
