import { describe, expect, it } from "vitest";
import { buildDex } from "../dex/build";
import { createDex, memorySource } from "../dex/client";
import { STARTER, STARTER_BASE, STARTER_SPRITES } from "../dex/starter";
import { ENCOUNTER_EVERY, MAX_WAITING, TIERS, advance, canAppearAt, catchRateTier, encounterLevel, evolvesAtLevel, rollTier, tierOf, type Tier } from "./encounters";
import { seededRng } from "./rules";
import { findWild } from "./wild";

const dex = () => createDex({ base: STARTER_BASE, source: memorySource(buildDex(STARTER, { base: STARTER_BASE, spriteBase: STARTER_SPRITES })) });

describe("the encounter meter", () => {
  it("gives one encounter per hour of running time, added up across gaps", () => {
    let m = { seconds: 0, waiting: 0 };
    for (let i = 0; i < 59; i++) m = advance(m, 60, false);
    expect(m).toEqual({ seconds: 59 * 60, waiting: 0 });
    m = advance(m, 60, false);
    expect(m).toEqual({ seconds: 0, waiting: 1 });
  });

  it("doesn't count while locked or across sleep", () => {
    const m = { seconds: 100, waiting: 0 };
    expect(advance(m, 60, true)).toEqual(m);
    expect(advance(m, 60 * 60 * 8, false)).toEqual(m); // the lid was closed
    expect(advance(m, -5, false)).toEqual(m); // the clock went back
  });

  it("keeps at most eight waiting, and stops while full", () => {
    let m = { seconds: 0, waiting: MAX_WAITING - 1 };
    m = advance({ ...m, seconds: ENCOUNTER_EVERY - 30 }, 60, false);
    expect(m).toEqual({ seconds: 0, waiting: MAX_WAITING });
    expect(advance(m, 60, false)).toEqual(m);
  });
});

describe("which creature", () => {
  it("rolls tiers with PokéRogue's odds", () => {
    const rng = seededRng(7);
    const counts = Object.fromEntries(TIERS.map((t) => [t, 0])) as Record<Tier, number>;
    for (let i = 0; i < 100_000; i++) counts[rollTier(rng)]++;
    expect(counts.common / 1000).toBeCloseTo(69.5, 0);
    expect(counts.uncommon / 1000).toBeCloseTo(24.2, 0);
    expect(counts.rare / 1000).toBeGreaterThan(4.5);
    expect(counts["super-rare"]).toBeGreaterThan(800);
    expect(counts["ultra-rare"]).toBeGreaterThan(100);
  });

  it("takes the tier from the catch rate, rarer per evolution stage, never legendaries", () => {
    expect([255, 190, 120, 45, 25, 3].map(catchRateTier)).toEqual([0, 0, 1, 2, 3, 4]);
    const plain = { capture_rate: 255, is_legendary: false, is_mythical: false };
    expect(tierOf(plain, 0)).toBe("common");
    expect(tierOf(plain, 2)).toBe("rare");
    expect(tierOf({ ...plain, capture_rate: 3 }, 2)).toBe("ultra-rare");
    expect(tierOf({ ...plain, is_legendary: true }, 0)).toBeNull();
    expect(tierOf({ ...plain, is_mythical: true }, 0)).toBeNull();
  });

  it("lets evolved creatures appear from the level they evolve at", async () => {
    const chain = await dex().get("evolution-chain", 1);
    expect(evolvesAtLevel(chain.chain, "blazefox")).toBe(16);
    expect(evolvesAtLevel(chain.chain, "emberkit")).toBeNull();
    expect(canAppearAt(1, 16, 15)).toBe(false);
    expect(canAppearAt(1, 16, 16)).toBe(true);
    expect(canAppearAt(1, null, 24)).toBe(false); // an item evolution: from 25
    expect(canAppearAt(0, null, 2)).toBe(true);
  });

  it("is around the team's level", () => {
    const rng = seededRng(3);
    for (let i = 0; i < 200; i++) {
      const l = encounterLevel([10, 20], rng);
      expect(l).toBeGreaterThanOrEqual(12);
      expect(l).toBeLessThanOrEqual(16);
    }
    expect(encounterLevel([1], seededRng(1))).toBeGreaterThanOrEqual(2);
  });

  it("finds a wild creature in the API (low levels: only unevolved ones)", async () => {
    const d = dex();
    for (let seed = 1; seed <= 15; seed++) {
      const { creature, tier } = await findWild(d, [5], seededRng(seed));
      expect(["emberkit", "puddlepup", "sproutle"].map((n) => STARTER.creatures.find((c) => c.name === n)!.id)).toContain(creature.speciesId);
      expect(creature.origin).toBe("wild");
      expect(creature.level).toBeLessThanOrEqual(6);
      expect(tier).toBe("rare"); // the starter set's catch rates are all 45
    }
    // At level 30, evolved ones show up too (one tier rarer).
    const evolved = new Set<number>();
    for (let seed = 1; seed <= 40; seed++) evolved.add((await findWild(d, [31], seededRng(seed))).creature.speciesId);
    expect(evolved.size).toBeGreaterThan(3);
  });
});
