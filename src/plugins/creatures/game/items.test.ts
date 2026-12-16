import { describe, expect, it } from "vitest";
import { applyUse, ballMultiplier, canBeSpecial, EVOLUTION_EXTRA_ITEMS, EVOLUTION_HELD_ITEMS, isEvolutionItem, coinsForWin, dailyPick, dayKey, DUEL_BERRIES, DUEL_PRIZES, duelPrizes, priceOf, itemUseOf, valuableCoins, wildHeldItem } from "./items";

const ref = (name: string) => ({ name, url: `https://x/api/v2/thing/${name}/` });
const mon = { hp: 10, status: "psn" as string | null, moves: [{ name: "tackle", pp: 3, maxPp: 35 }, { name: "growl", pp: 40, maxPp: 40 }], evs: { hp: 0, attack: 250, defense: 0, "special-attack": 0, "special-defense": 0, speed: 0 } };
const seq = (...xs: number[]) => () => xs.shift() ?? 0;

describe("using items", () => {
  it("heals, cures, revives and restores PP like the games", () => {
    expect(applyUse(mon, itemUseOf({ name: "potion" })!, "Kit", 40)).toMatchObject({ creature: { hp: 30, status: "psn" }, text: "Kit's HP was restored by 20 points." });
    expect(applyUse(mon, itemUseOf({ name: "full-restore" })!, "Kit", 40).creature).toMatchObject({ hp: 40, status: null });
    expect(applyUse(mon, itemUseOf({ name: "antidote" })!, "Kit", 40).creature.status).toBeNull();
    expect(() => applyUse(mon, itemUseOf({ name: "burn-heal" })!, "Kit", 40)).toThrow("won't have any effect");
    expect(() => applyUse(mon, itemUseOf({ name: "revive" })!, "Kit", 40)).toThrow("won't have any effect");
    expect(applyUse({ ...mon, hp: 0 }, itemUseOf({ name: "revive" })!, "Kit", 41).creature).toMatchObject({ hp: 20, status: null });
    expect(() => applyUse({ ...mon, hp: 0 }, itemUseOf({ name: "potion" })!, "Kit", 40)).toThrow();
    expect(applyUse(mon, itemUseOf({ name: "ether" })!, "Kit", 40, 0).creature.moves[0].pp).toBe(13);
    expect(() => applyUse(mon, itemUseOf({ name: "ether" })!, "Kit", 40, 1)).toThrow("won't have any effect");
    expect(applyUse(mon, itemUseOf({ name: "max-elixir" })!, "Kit", 40).creature.moves[0].pp).toBe(35);
  });

  it("berries work from the bag too", () => {
    expect(applyUse(mon, itemUseOf({ name: "oran-berry" })!, "Kit", 40).creature.hp).toBe(20);
    expect(applyUse(mon, itemUseOf({ name: "sitrus-berry" })!, "Kit", 40).creature.hp).toBe(20);
    expect(applyUse(mon, itemUseOf({ name: "pecha-berry" })!, "Kit", 40).creature.status).toBeNull();
    expect(applyUse(mon, itemUseOf({ name: "leppa-berry" })!, "Kit", 40, 0).creature.moves[0].pp).toBe(13);
  });

  it("valuables are worth a tenth of the games' sell price", () => {
    expect(valuableCoins({ name: "nugget", category: ref("loot") })).toBe(1000);
    expect(valuableCoins({ name: "heart-scale", category: ref("loot") })).toBe(10);
    expect(valuableCoins({ name: "odd-trinket", category: ref("loot") })).toBe(100);
    expect(valuableCoins({ name: "charcoal", category: ref("type-enhancement") })).toBeNull();
  });

  it("vitamins add effort up to the caps", () => {
    expect(applyUse(mon, itemUseOf({ name: "protein" })!, "Kit", 40).creature.evs.attack).toBe(252);
    expect(applyUse(mon, itemUseOf({ name: "carbos" })!, "Kit", 40).creature.evs.speed).toBe(10);
    expect(() => applyUse({ ...mon, evs: { ...mon.evs, attack: 252 } }, itemUseOf({ name: "protein" })!, "Kit", 40)).toThrow();
  });

  it("an API's own heal amount wins", () => {
    expect(itemUseOf({ name: "tonic", game: { heal_hp: 25 } })).toEqual({ kind: "heal", hp: 25, cure: false });
    expect(itemUseOf({ name: "charcoal" })).toBeNull();
  });
});

describe("balls", () => {
  const at = { types: ["water"], level: 10, turn: 1, caughtBefore: false, time: "day" as const };
  it("uses the games' multipliers", () => {
    expect(ballMultiplier({ name: "great-ball" }, at)).toBe(1.5);
    expect(ballMultiplier({ name: "net-ball" }, at)).toBe(3.5);
    expect(ballMultiplier({ name: "net-ball" }, { ...at, types: ["fire"] })).toBe(1);
    expect(ballMultiplier({ name: "nest-ball" }, at)).toBeCloseTo(3.1);
    expect(ballMultiplier({ name: "quick-ball" }, at)).toBe(5);
    expect(ballMultiplier({ name: "quick-ball" }, { ...at, turn: 2 })).toBe(1);
    expect(ballMultiplier({ name: "timer-ball" }, { ...at, turn: 11 })).toBe(4);
    expect(ballMultiplier({ name: "dusk-ball" }, { ...at, time: "night" as const })).toBe(3);
    expect(ballMultiplier({ name: "repeat-ball" }, { ...at, caughtBefore: true })).toBe(3.5);
    expect(ballMultiplier({ name: "snare", game: { catch_rate_multiplier: 2.5 } }, at)).toBe(2.5);
  });
});

describe("wild held items", () => {
  const held = [
    { item: ref("oran-berry"), version_details: [{ rarity: 5, version: ref("a") }, { rarity: 50, version: ref("b") }] },
    { item: ref("charcoal"), version_details: [{ rarity: 5, version: ref("a") }] },
  ];
  it("rolls the best chance of any game, on one die", () => {
    expect(wildHeldItem(held, seq(0.2))).toBe("oran-berry");
    expect(wildHeldItem(held, seq(0.52))).toBe("charcoal");
    expect(wildHeldItem(held, seq(0.6))).toBeNull();
    expect(wildHeldItem([], seq(0))).toBeNull();
  });
});

describe("coins and the shop", () => {
  it("pays level × 10", () => expect(coinsForWin(23)).toBe(230));

  it("prices: the game's own, then the API's, then by category", () => {
    expect(priceOf({ name: "poke-ball", category: ref("standard-balls") })).toBe(200);
    expect(priceOf({ name: "net-ball", category: ref("special-balls"), prices: [{ purchase_price: 0 }, { purchase_price: 1000 }] })).toBe(1000);
    expect(priceOf({ name: "moon-stone", category: ref("evolution"), prices: [] })).toBe(3000);
    // An evolution item PokeAPI files elsewhere is priced as one.
    expect(priceOf({ id: EVOLUTION_EXTRA_ITEMS[0], name: "cuff", category: ref("collectibles"), prices: [] })).toBe(3000);
  });

  it("today's special is the same all day and changes with the day", () => {
    const pool = ["fire-stone", "net-ball", "zinc", "moon-stone", "dusk-ball"].map(ref);
    expect(dailyPick(pool, "2026-12-16")).toEqual(dailyPick([...pool].reverse(), "2026-12-16"));
    const days = new Set(Array.from({ length: 20 }, (_, i) => dailyPick(pool, `2026-12-${10 + i}`)?.name));
    expect(days.size).toBeGreaterThan(1);
    expect(dailyPick([], "x")).toBeNull();
    // The evolution item is a slot of its own: not always the same pick as the special's.
    const slots = Array.from({ length: 20 }, (_, i) => `2026-12-${10 + i}`).filter((d) => dailyPick(pool, d)?.name !== dailyPick(pool, d, "evolution")?.name);
    expect(slots.length).toBeGreaterThan(0);
    expect(dayKey(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  it("only items the game can use are specials", () => {
    // Evolution items have a special of their own.
    expect(canBeSpecial({ name: "fire-stone", category: ref("evolution") })).toBe(false);
    expect(canBeSpecial({ name: "dream-ball", category: ref("special-balls") })).toBe(false);
    expect(canBeSpecial({ name: "master-ball", category: ref("standard-balls") })).toBe(false);
    expect(canBeSpecial({ name: "zinc", category: ref("vitamins") })).toBe(true);
    expect(canBeSpecial({ name: "ability-capsule", category: ref("vitamins") })).toBe(false);
  });

  it("evolution items: the category, and the ones filed elsewhere", () => {
    expect(isEvolutionItem({ category: ref("evolution") })).toBe(true);
    for (const id of EVOLUTION_EXTRA_ITEMS) expect(isEvolutionItem({ id, category: ref("collectibles") })).toBe(true);
    // Held ones have other uses (holding): not "only for evolving".
    expect(isEvolutionItem({ id: EVOLUTION_HELD_ITEMS[0], category: ref("held-items") })).toBe(false);
    expect(isEvolutionItem({ id: 1, category: ref("standard-balls") })).toBe(false);
  });
});

describe("duel prizes", () => {
  it("only sometimes, a held item for a win and a berry for a loss", () => {
    expect(duelPrizes(true, () => 0.6)).toEqual([]);
    expect(duelPrizes(false, () => 0.4)).toEqual([]);
    expect(duelPrizes(true, () => 0.1)).toHaveLength(DUEL_PRIZES.length);
    expect(duelPrizes(false, () => 0.1).every((p) => p.name.endsWith("-berry"))).toBe(true);
  });

  it("no number or name twice, and heavier ones tend to come first", () => {
    for (const pool of [DUEL_PRIZES, DUEL_BERRIES]) {
      expect(new Set(pool.map((p) => p.id)).size).toBe(pool.length);
      expect(new Set(pool.map((p) => p.name)).size).toBe(pool.length);
    }
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const firsts = new Map<string, number>();
    let rolls = 0;
    while (rolls < 4000) {
      const order = duelPrizes(true, rand);
      if (!order.length) continue;
      rolls++;
      firsts.set(order[0].name, (firsts.get(order[0].name) ?? 0) + 1);
    }
    const strong = ["life-orb", "choice-band", "choice-specs", "choice-scarf"].reduce((a, n) => a + (firsts.get(n) ?? 0), 0) / rolls;
    expect(strong).toBeGreaterThan(0.06);
    expect(strong).toBeLessThan(0.2);
    expect(firsts.get("leftovers") ?? 0).toBeGreaterThan(firsts.get("charcoal") ?? 0);
  });
});
