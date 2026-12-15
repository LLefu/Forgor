import { beforeEach, describe, expect, it } from "vitest";
import { MemoryVault, SqlJsDriver } from "@/platform/memory";
import { setCtx } from "./context";
import { migrate } from "./schema";
import { addOwned, listOwned, moveOwned, resizeBoxes,
  updateOwned, setNickname, type OwnedCreature } from "./creatures";

beforeEach(async () => {
  const sql = await SqlJsDriver.create();
  setCtx({ sql, vault: new MemoryVault() });
  await migrate(sql);
});

const stats = { hp: 1, attack: 2, defense: 3, "special-attack": 4, "special-defense": 5, speed: 6 };
const creature = (id: string): OwnedCreature => ({
  id,
  speciesId: 1,
  pokemonId: 1,
  nickname: null,
  level: 5,
  xp: 156,
  nature: "fierce",
  ability: "blaze",
  gender: "female",
  shiny: false,
  ivs: stats,
  evs: { ...stats, hp: 0 },
  moves: [{ name: "tackle", pp: 35, maxPp: 35 }],
  hp: 20,
  status: null,
  caughtAt: "2026-12-15T10:00:00.000Z",
  origin: "starter",
});
const where = async () => Object.fromEntries((await listOwned()).map((c) => [c.id, c.at.place === "team" ? `t${c.at.slot}` : `b${c.at.box}:${c.at.slot}`]));

describe("the game's save", () => {
  it("keeps everything a creature owns", async () => {
    await addOwned(creature("a"));
    await setNickname("a", "  Sparky ");
    const [a] = await listOwned();
    expect(a).toEqual({ ...creature("a"), nickname: "Sparky", at: { place: "team", slot: 0 } });
  });

  it("fills the team first, then the boxes", async () => {
    for (let i = 0; i < 8; i++) await addOwned(creature(`c${i}`));
    expect(await where()).toEqual({ c0: "t0", c1: "t1", c2: "t2", c3: "t3", c4: "t4", c5: "t5", c6: "b0:0", c7: "b0:1" });
  });

  it("swaps with whoever is in the place, and keeps the team without gaps", async () => {
    for (let i = 0; i < 3; i++) await addOwned(creature(`c${i}`));
    await moveOwned("c0", { place: "box", box: 0, slot: 4 });
    expect(await where()).toEqual({ c1: "t0", c2: "t1", c0: "b0:4" });
    // Box → team slot taken: they swap.
    await moveOwned("c0", { place: "team", slot: 0 });
    expect(await where()).toEqual({ c0: "t0", c2: "t1", c1: "b0:4" });
    // Box → past the end of the team: joins at the end.
    await moveOwned("c1", { place: "team", slot: 5 });
    expect(await where()).toEqual({ c0: "t0", c2: "t1", c1: "t2" });
    // Within the team: reorders.
    await moveOwned("c1", { place: "team", slot: 0 });
    expect(await where()).toEqual({ c1: "t0", c0: "t1", c2: "t2" });
    // To another box.
    await moveOwned("c2", { place: "box", box: 2, slot: 29 });
    expect(await where()).toEqual({ c1: "t0", c0: "t1", c2: "b2:29" });
  });

  it("keeps at least one creature on the team and no more than six", async () => {
    await addOwned(creature("only"));
    await expect(moveOwned("only", { place: "box", box: 0, slot: 0 })).rejects.toThrow(/at least one/);
    for (let i = 0; i < 6; i++) await addOwned(creature(`c${i}`));
    await expect(moveOwned("c5", { place: "team", slot: 6 })).rejects.toThrow(/full/);
    await expect(moveOwned("c5", { place: "box", box: 0, slot: 60 })).rejects.toThrow(/doesn't exist/);
    await expect(moveOwned("c5", { place: "box", box: 0, slot: 10 }, 10)).rejects.toThrow(/doesn't exist/);
  });

  it("boxes of the size picked, and the PC keeps its order when that changes", async () => {
    for (let i = 0; i < 9; i++) await addOwned(creature(`c${i}`), 2);
    expect(await where()).toMatchObject({ c6: "b0:0", c7: "b0:1", c8: "b1:0" });
    await moveOwned("c8", { place: "box", box: 3, slot: 1 }, 2);
    // Boxes of 2 → 3: positions 0, 1 and 7 become box 0 slots 0–1 and box 2 slot 1.
    await resizeBoxes(2, 3);
    expect(await where()).toMatchObject({ c6: "b0:0", c7: "b0:1", c8: "b2:1" });
    await resizeBoxes(3, 60);
    expect(await where()).toMatchObject({ c6: "b0:0", c7: "b0:1", c8: "b0:7" });
  });

  it("writes back what a battle changes", async () => {
    await addOwned(creature("c1"));
    await updateOwned({ ...creature("c1"), speciesId: 2, pokemonId: 2, level: 16, xp: 3000, hp: 3, status: "brn", moves: [{ name: "ember", pp: 1, maxPp: 25 }] });
    const [c] = await listOwned();
    expect(c).toMatchObject({ speciesId: 2, pokemonId: 2, level: 16, xp: 3000, hp: 3, status: "brn", moves: [{ name: "ember", pp: 1, maxPp: 25 }], at: { place: "team", slot: 0 } });
  });
});
