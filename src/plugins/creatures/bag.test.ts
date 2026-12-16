import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
vi.mock("@/data/pluginStorage", () => ({
  getPluginValue: async (_p: string, key: string, fallback: unknown) => (store.has(key) ? structuredClone(store.get(key)) : fallback),
  setPluginValue: async (_p: string, key: string, value: unknown) => void store.set(key, structuredClone(value)),
}));

const fresh = async () => {
  vi.resetModules();
  return import("./bag");
};

beforeEach(() => store.clear());

describe("the bag", () => {
  it("starts with a gift once, then keeps what's in it", async () => {
    const bag = await fresh();
    expect((await bag.loadBag()).items["poke-ball"]).toEqual({ id: 4, count: 10 });
    await bag.takeItem("poke-ball", 10);
    const again = await fresh();
    expect((await again.loadBag()).items["poke-ball"]).toBeUndefined();
  });

  it("buys with coins, and refuses what you can't pay or don't have", async () => {
    const bag = await fresh();
    await bag.loadBag();
    await bag.buy("great-ball", 3, 100, 3);
    expect(bag.useBag.getState().coins).toBe(200);
    expect(bag.countOf("great-ball")).toBe(3);
    await expect(bag.buy("great-ball", 3, 600, 1)).rejects.toThrow("enough coins");
    await expect(bag.takeItem("ultra-ball")).rejects.toThrow("don't have");
    expect(bag.useBag.getState().coins).toBe(200);
  });

  it("two quick changes both count", async () => {
    const bag = await fresh();
    await Promise.all([bag.addCoins(10), bag.addCoins(20), bag.addItem("charcoal", 226), bag.addItem("charcoal", 226)]);
    expect(bag.useBag.getState().coins).toBe(530);
    expect(bag.countOf("charcoal")).toBe(2);
  });

  it("pays the first three duels a day", async () => {
    const bag = await fresh();
    const day = new Date(2026, 11, 16, 12);
    expect(await bag.payDuel(true, day)).toBe(500);
    expect(await bag.payDuel(false, day)).toBe(100);
    expect(await bag.payDuel(true, day)).toBe(500);
    expect(await bag.payDuel(true, day)).toBe(0);
    expect(await bag.payDuel(true, new Date(2026, 11, 17, 9))).toBe(500);
  });

  it("drops what doesn't fit when read", async () => {
    const { readBag } = await fresh();
    expect(readBag({ coins: -5, items: { "Bad Name": { id: 1, count: 2 }, potion: { id: 17, count: 0 }, ether: { id: 38, count: 2 } } })).toEqual({
      coins: 0,
      items: { ether: { id: 38, count: 2 } },
      duels: { day: "", paid: 0 },
      ids: { ether: 38 },
    });
  });
});
