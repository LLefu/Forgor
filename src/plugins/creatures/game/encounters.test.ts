import { describe, expect, it } from "vitest";
import { buildDex } from "../dex/build";
import { createDex, memorySource } from "../dex/client";
import { STARTER, STARTER_BASE, STARTER_SPRITES } from "../dex/starter";
import { DROP_SIZE, MAX_WAITING, TIERS, canAppearAt, collectDrops, dropsBetween, hiddenChance, catchRateTier, encounterLevel, evolvesAtLevel, rollTier, tierOf, type Tier } from "./encounters";
import { seededRng } from "./rules";
import { findWild } from "./wild";

const dex = () => createDex({ base: STARTER_BASE, source: memorySource(buildDex(STARTER, { base: STARTER_BASE, spriteBase: STARTER_SPRITES })) });

describe("the drops", () => {
  // Mon 15 Dec 2026 … (local time).
  const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m);

  it("come at 8:45, 12:00 and 16:30 on workdays", () => {
    expect(dropsBetween(at(15, 0), at(15, 23, 59)).map((d) => [d.getHours(), d.getMinutes()])).toEqual([
      [8, 45],
      [12, 0],
      [16, 30],
    ]);
    // A drop exactly at the last check was handed out then; one exactly now arrives.
    expect(dropsBetween(at(15, 8, 45), at(15, 12))).toEqual([at(15, 12)]);
    // Saturday and Sunday: none.
    expect(dropsBetween(at(19, 0), at(20, 23))).toEqual([]);
  });

  it("hand out what passed while Forgor was closed, up to fifteen waiting", () => {
    // Friday evening to Monday 9:00: Monday's first drop only.
    expect(collectDrops({ checkedTo: at(18, 18).toISOString(), waiting: 2 }, at(21, 9))).toEqual({
      schedule: { checkedTo: at(21, 9).toISOString(), waiting: 2 + DROP_SIZE },
      drops: 1,
    });
    // A whole week away: still fifteen at most.
    expect(collectDrops({ checkedTo: at(14, 7).toISOString(), waiting: 0 }, at(22, 17)).schedule.waiting).toBe(MAX_WAITING);
  });

  it("start from now on a new save, and don't go back when the clock does", () => {
    expect(collectDrops({ checkedTo: null, waiting: 0 }, at(15, 17))).toEqual({ schedule: { checkedTo: at(15, 17).toISOString(), waiting: 0 }, drops: 0 });
    expect(collectDrops({ checkedTo: at(15, 17).toISOString(), waiting: 3 }, at(15, 9)).drops).toBe(0);
  });
});

describe("the streak", () => {
  it("gives a chance of the hidden ability from 15 in a row, more every 15", () => {
    expect([0, 14, 15, 29, 30, 44, 45, 300].map(hiddenChance)).toEqual([0, 0, 0.05, 0.05, 0.1, 0.1, 0.15, 0.15]);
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
