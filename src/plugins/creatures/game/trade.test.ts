import { describe, expect, it } from "vitest";
import type { OwnedCreature } from "@/data/creatures";
import { agreement, arrived, checkCreature, checkOffer, isOutsider, offerIsEmpty, type TradeEvent } from "./trade";

const stats = (n: number) => ({ hp: n, attack: n, defense: n, "special-attack": n, "special-defense": n, speed: n });
const creature: OwnedCreature = {
  id: "11111111-1111-4111-8111-111111111111",
  speciesId: 1,
  pokemonId: 1,
  formId: null,
  nickname: "Sparky",
  level: 12,
  xp: 1500,
  nature: "hardy",
  ability: "blaze",
  gender: "male",
  shiny: false,
  ivs: stats(31),
  evs: stats(10),
  moves: [{ name: "tackle", pp: 30, maxPp: 35 }],
  hp: 30,
  status: null,
  size: 128,
  friendship: 220,
  ball: "poke-ball",
  hiddenAbility: false,
  trainer: { id: "22222222-2222-4222-8222-222222222222", name: "Misty", number: 42 },
  heldItem: null,
  egg: null,
  caughtAt: "2026-12-01T10:00:00.000Z",
  origin: "wild",
};

describe("trading", () => {
  it("takes a creature from another player only when every field makes sense", () => {
    expect(checkCreature(creature)).toEqual(creature);
    expect(checkCreature({ ...creature, extra: "dropped" })).toEqual(creature);
    expect(checkCreature({ ...creature, level: 101 })).toBeNull();
    expect(checkCreature({ ...creature, ivs: stats(32) })).toBeNull();
    expect(checkCreature({ ...creature, evs: stats(100) })).toBeNull(); // 600 > 510
    expect(checkCreature({ ...creature, moves: [] })).toBeNull();
    expect(checkCreature({ ...creature, moves: [{ name: "tackle", pp: 40, maxPp: 35 }] })).toBeNull();
    expect(checkCreature({ ...creature, trainer: null })).toBeNull();
    expect(checkCreature({ ...creature, status: "cursed" })).toBeNull();
    expect(checkCreature("a creature")).toBeNull();
  });

  it("takes offers of a creature, up to four item stacks and coins, any of them left out", () => {
    expect(checkOffer({ creature })).toMatchObject({ creature: { id: creature.id }, items: [], coins: 0 });
    const full = checkOffer({ creature: null, items: [{ name: "potion", id: 17, count: 3 }], coins: 500 })!;
    expect(full).toEqual({ creature: null, items: [{ name: "potion", id: 17, count: 3 }], coins: 500 });
    expect(offerIsEmpty(full)).toBe(false);
    expect(offerIsEmpty(checkOffer({ creature: null, items: [], coins: 0 })!)).toBe(true);
    const five = ["a", "b", "c", "d", "e"].map((name, i) => ({ name, id: i + 1, count: 1 }));
    expect(checkOffer({ creature: null, items: five, coins: 0 })).toBeNull();
    expect(checkOffer({ creature: null, items: [{ name: "potion", id: 17, count: 0 }], coins: 0 })).toBeNull();
    expect(checkOffer({ creature: null, items: [{ name: "potion", id: 17, count: 1 }, { name: "potion", id: 17, count: 1 }], coins: 0 })).toBeNull();
    expect(checkOffer({ creature: null, items: [], coins: -5 })).toBeNull();
    expect(checkOffer({ creature: { id: "nope" }, items: [], coins: 0 })).toBeNull();
  });

  it("is agreed when both said yes to the latest two offers", () => {
    const a = "a";
    const b = "b";
    const ev = (id: number, sender: string, kind: string, body: unknown): TradeEvent => ({ id, sender, kind, body });
    const offers = [ev(1, a, "offer", {}), ev(2, b, "offer", {})];
    expect(agreement(offers, a, b)).toBeNull();
    const yesA = ev(3, a, "confirm", { yes: true, mine: 1, theirs: 2 });
    expect(agreement([...offers, yesA], a, b)).toBeNull();
    const yesB = ev(4, b, "confirm", { yes: true, mine: 2, theirs: 1 });
    expect(agreement([...offers, yesA, yesB], a, b)).toEqual({ a: offers[0], b: offers[1] });
    // A new offer after the yeses: asked again.
    expect(agreement([...offers, yesA, yesB, ev(5, b, "offer", {})], a, b)).toBeNull();
    // No, after yes.
    expect(agreement([...offers, yesA, yesB, ev(5, a, "confirm", { yes: false, mine: 1, theirs: 2 })], a, b)).toBeNull();
    // Someone else's events don't count.
    expect(agreement([...offers, yesA, ev(4, "c", "confirm", { yes: true, mine: 2, theirs: 1 })], a, b)).toBeNull();
  });

  it("starts the arrival's friendship again at its species' base value; traded ones are outsiders", () => {
    expect(arrived(creature, 50)).toEqual({ ...creature, friendship: 50 });
    expect(isOutsider(creature, "22222222-2222-4222-8222-222222222222")).toBe(false);
    expect(isOutsider(creature, "33333333-3333-4333-8333-333333333333")).toBe(true);
  });
});
