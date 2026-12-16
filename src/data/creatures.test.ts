import { beforeEach, describe, expect, it } from "vitest";
import { MemoryVault, SqlJsDriver } from "@/platform/memory";
import { setCtx } from "./context";
import { migrate } from "./schema";
import { addOwned, hatchOwned, releaseOwned, setEggLeft, tradeOwned, firstFreePc, flattenPc, lastUsedBox, listOwned, moveOwned, splitPc,
  updateOwned, setNickname, setMoves, setTally, arrangeBox, swapBoxes, removeEmptyBox, type OwnedCreature } from "./creatures";

let sql: SqlJsDriver;
beforeEach(async () => {
  sql = await SqlJsDriver.create();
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
  size: 128,
  friendship: 70,
  ball: "poke-ball",
  formId: null,
  hiddenAbility: false,
  trainer: { id: "t1", name: "Ash", number: 123 },
  heldItem: null,
  egg: null,
  caughtAt: "2026-12-15T10:00:00.000Z",
  origin: "starter",
});
const where = async () => Object.fromEntries((await listOwned()).map((c) => [c.id, c.at.place === "team" ? `t${c.at.slot}` : c.at.place === "daycare" ? `d${c.at.slot}` : `b${c.at.box}:${c.at.slot}`]));

describe("the game's save", () => {
  it("trades: the arrival takes the given creature's place; a known id gets a new one", async () => {
    for (let i = 0; i < 3; i++) await addOwned(creature(`c${i}`));
    expect(await tradeOwned("c1", { ...creature("in"), nickname: "New" })).toEqual({ place: "team", slot: 1 });
    expect(await where()).toEqual({ c0: "t0", in: "t1", c2: "t2" });
    // The given one is gone already: the first free place.
    await tradeOwned("gone", creature("in2"));
    expect((await where()).in2).toBe("t3");
    // An id the save has: it gets a new one.
    await tradeOwned("c0", creature("c2"));
    const owned = await listOwned();
    expect(owned).toHaveLength(4);
    expect(owned[0].id).not.toBe("c2");
  });

  it("keeps everything a creature owns", async () => {
    await addOwned(creature("a"));
    await setNickname("a", "  Sparky ");
    const [a] = await listOwned();
    expect(a).toEqual({ ...creature("a"), nickname: "Sparky", knownMoves: ["tackle"], tally: null, at: { place: "team", slot: 0 } });
  });

  it("keeps a creature's tally (what evolutions count)", async () => {
    await addOwned({ ...creature("a"), tally: { steps: 40 } });
    expect((await listOwned())[0].tally).toEqual({ steps: 40 });
    await setTally("a", { steps: 60, moves: { tackle: 3 }, defeated: { emberkit: 1 } });
    expect((await listOwned())[0].tally).toEqual({ steps: 60, moves: { tackle: 3 }, defeated: { emberkit: 1 } });
    await setTally("a", null);
    expect((await listOwned())[0].tally ?? null).toBeNull();
  });

  it("fills the team first, then the PC", async () => {
    for (let i = 0; i < 8; i++) await addOwned(creature(`c${i}`));
    expect(await where()).toEqual({ c0: "t0", c1: "t1", c2: "t2", c3: "t3", c4: "t4", c5: "t5", c6: "b0:0", c7: "b0:1" });
  });

  it("swaps with whoever is in the place, and keeps the team without gaps", async () => {
    for (let i = 0; i < 3; i++) await addOwned(creature(`c${i}`));
    await moveOwned("c0", { place: "box", box: 0, slot: 4 });
    expect(await where()).toEqual({ c1: "t0", c2: "t1", c0: "b0:4" });
    // PC → team slot taken: they swap.
    await moveOwned("c0", { place: "team", slot: 0 });
    expect(await where()).toEqual({ c0: "t0", c2: "t1", c1: "b0:4" });
    // PC → past the end of the team: joins at the end.
    await moveOwned("c1", { place: "team", slot: 5 });
    expect(await where()).toEqual({ c0: "t0", c2: "t1", c1: "t2" });
    // Within the team: reorders.
    await moveOwned("c1", { place: "team", slot: 0 });
    expect(await where()).toEqual({ c1: "t0", c0: "t1", c2: "t2" });
    // Into another box.
    await moveOwned("c2", { place: "box", box: 3, slot: 29 });
    expect(await where()).toEqual({ c1: "t0", c0: "t1", c2: "b3:29" });
  });

  it("keeps at least one creature on the team and no more than six", async () => {
    await addOwned(creature("only"));
    await expect(moveOwned("only", { place: "box", box: 0, slot: 0 })).rejects.toThrow(/at least one/);
    for (let i = 0; i < 6; i++) await addOwned(creature(`c${i}`));
    await expect(moveOwned("c5", { place: "team", slot: 6 })).rejects.toThrow(/full/);
    await expect(moveOwned("c5", { place: "box", box: 0, slot: -1 })).rejects.toThrow(/doesn't exist/);
    await expect(moveOwned("c5", { place: "box", box: 0, slot: 60 })).rejects.toThrow(/doesn't exist/);
    await expect(moveOwned("c5", { place: "box", box: -1, slot: 0 })).rejects.toThrow(/doesn't exist/);
  });

  it("PC boxes: free slots fill the gaps first, a full box goes on in the next", async () => {
    for (let i = 0; i < 9; i++) await addOwned(creature(`c${i}`));
    await moveOwned("c7", { place: "box", box: 1, slot: 10 });
    expect(await where()).toMatchObject({ c6: "b0:0", c7: "b1:10", c8: "b0:2" });
    let owned = await listOwned();
    expect(firstFreePc(owned)).toEqual({ place: "box", box: 0, slot: 1 });
    expect(firstFreePc(owned, 1)).toEqual({ place: "box", box: 1, slot: 0 });
    expect(lastUsedBox(owned)).toBe(1);
    await addOwned(creature("c9"));
    expect(await where()).toMatchObject({ c9: "b0:1" });
    // Box 0 full: the next one goes in box 1.
    for (let i = 10; i < 68; i++) await addOwned(creature(`c${i}`));
    owned = await listOwned();
    expect(owned.filter((c) => c.at.place === "box" && c.at.box === 0)).toHaveLength(60);
    expect(await where()).toMatchObject({ c67: "b1:0" });
  });

  it("splits a save from when the PC was one list into boxes of 60, keeping the order", async () => {
    for (let i = 0; i < 9; i++) await addOwned(creature(`c${i}`));
    const { ctx } = await import("./context");
    await ctx().sql.execute(`UPDATE game_creatures SET box = 0, slot = 63 WHERE id = 'c7'`);
    await ctx().sql.execute(`UPDATE game_creatures SET box = 0, slot = 120 WHERE id = 'c8'`);
    await splitPc();
    expect(await where()).toMatchObject({ c6: "b0:0", c7: "b1:3", c8: "b2:0" });
    // Again: nothing changes.
    await splitPc();
    expect(await where()).toMatchObject({ c6: "b0:0", c7: "b1:3", c8: "b2:0" });
  });

  it("flattens a save from when the PC had boxes, keeping the order", async () => {
    for (let i = 0; i < 9; i++) await addOwned(creature(`c${i}`));
    // As an older version stored them, in boxes of 30.
    const { ctx } = await import("./context");
    await ctx().sql.execute(`UPDATE game_creatures SET box = 1, slot = 3 WHERE id = 'c7'`);
    await ctx().sql.execute(`UPDATE game_creatures SET box = 2, slot = 0 WHERE id = 'c8'`);
    await flattenPc(30);
    expect(await where()).toMatchObject({ c6: "b0:0", c7: "b0:33", c8: "b0:60" });
  });

  it("writes back what a battle changes", async () => {
    await addOwned(creature("c1"));
    await updateOwned({ ...creature("c1"), speciesId: 2, pokemonId: 2, level: 16, xp: 3000, hp: 3, status: "brn", moves: [{ name: "ember", pp: 1, maxPp: 25 }] });
    const [c] = await listOwned();
    expect(c).toMatchObject({ speciesId: 2, pokemonId: 2, level: 16, xp: 3000, hp: 3, status: "brn", moves: [{ name: "ember", pp: 1, maxPp: 25 }], at: { place: "team", slot: 0 } });
  });

  it("keeps eggs: their time left, out of the daycare, never a team of only eggs; hatching makes them yours", async () => {
    await addOwned(creature("mom"));
    await addOwned({ ...creature("egg"), egg: { left: 120, total: 120 } });
    await addOwned(creature("dad"));
    expect((await listOwned()).find((c) => c.id === "egg")?.egg).toEqual({ left: 120, total: 120 });
    await setEggLeft("egg", 30.5);
    expect((await listOwned()).find((c) => c.id === "egg")?.egg).toEqual({ left: 30.5, total: 120 });

    await expect(moveOwned("egg", { place: "daycare", slot: 0 })).rejects.toThrow(/egg can't go/i);
    await moveOwned("mom", { place: "daycare", slot: 0 });
    // dad is the last hatched one in the team: it stays.
    await expect(moveOwned("dad", { place: "daycare", slot: 1 })).rejects.toThrow(/hatched/);
    await addOwned(creature("helper"));
    await moveOwned("dad", { place: "daycare", slot: 1 });
    expect(await where()).toMatchObject({ mom: "d0", dad: "d1", egg: "t0", helper: "t1" });
    // Back out of the daycare onto a team member: they swap.
    await moveOwned("mom", { place: "team", slot: 1 });
    expect(await where()).toMatchObject({ mom: "t1", helper: "d0" });

    await hatchOwned("egg", { trainer: { id: "t9", name: "Misty", number: 7 }, friendship: 70, at: "2026-12-16T12:00:00.000Z" });
    const hatched = (await listOwned()).find((c) => c.id === "egg")!;
    expect(hatched.egg).toBeNull();
    expect(hatched.trainer?.name).toBe("Misty");
    expect(hatched.friendship).toBe(70);
  });

  it("a trade that leaves only eggs in the team brings a hatched creature from the PC", async () => {
    await addOwned(creature("a"));
    for (let i = 0; i < 5; i++) await addOwned({ ...creature(`e${i}`), egg: { left: 9, total: 9 } });
    await addOwned(creature("pc"));
    await releaseOwned("a");
    const team = (await listOwned()).filter((c) => c.at.place === "team");
    expect(team.some((c) => c.id === "pc")).toBe(true);
  });

  it("remembers every move a creature has known; a save from before has none until it learns one", async () => {
    await addOwned(creature("a"));
    const [a] = await listOwned();
    await updateOwned({ ...a, moves: [{ name: "ember", pp: 25, maxPp: 25 }], knownMoves: a.knownMoves });
    expect((await listOwned())[0].knownMoves).toEqual(["tackle", "ember"]);
    await setMoves("a", [{ name: "tackle", pp: 35, maxPp: 35 }], ["tackle", "ember", "growl"]);
    expect((await listOwned())[0]).toMatchObject({ moves: [{ name: "tackle" }], knownMoves: ["tackle", "ember", "growl"] });
    // From before (no list): a write without one keeps it empty, for the game to work out.
    await sql.execute(`UPDATE game_creatures SET known_moves = NULL WHERE id = 'a'`);
    const [old] = await listOwned();
    expect(old.knownMoves).toBeNull();
    await updateOwned({ ...old, hp: 3 });
    expect((await listOwned())[0].knownMoves).toBeNull();
  });

  it("PC boxes: sorted in place, swapped, and an empty one removed with the later ones moving up", async () => {
    for (let i = 0; i < 6; i++) await addOwned(creature(`t${i}`));
    for (let i = 0; i < 3; i++) await addOwned(creature(`a${i}`));
    await moveOwned("a2", { place: "box", box: 2, slot: 5 });
    await arrangeBox(0, ["a1", "a0"]);
    expect(await where()).toMatchObject({ a1: "b0:0", a0: "b0:1", a2: "b2:5" });
    await swapBoxes(0, 2);
    expect(await where()).toMatchObject({ a1: "b2:0", a0: "b2:1", a2: "b0:5" });
    await expect(removeEmptyBox(0)).rejects.toThrow("empty");
    await removeEmptyBox(1);
    expect(await where()).toMatchObject({ a1: "b1:0", a0: "b1:1", a2: "b0:5" });
  });
});
