import { describe, expect, it } from "vitest";
import { eggMovesOf } from "../game/breeding";
import { levelUpMoves } from "../game/rules";
import { levelMoves } from "../dexInfo";
import { buildDex } from "./build";
import { createDex, memorySource } from "./client";
import type { Pokemon } from "./format";
import { MAIN_GROUPS, borrowMoves, chosenGroup, groupKey, needsBorrowing } from "./learnset";
import { STARTER, STARTER_BASE } from "./starter";

// Made-up games: only the version-group numbers mean anything (PokeAPI's ids).
const B = "https://example.com/api/v2/";
const group = (id: number, name = `game-${id}`) => ({ name, url: `${B}version-group/${id}/` });
const method = (name: string) => ({ name, url: `${B}move-learn-method/${name === "egg" ? 2 : 1}/` });
type Row = [move: string, level: number, groupId: number, how?: "level-up" | "egg" | "machine"];

function mon(rows: Row[], extra: Partial<Pokemon> = {}): Pokemon {
  const moves = new Map<string, Pokemon["moves"][number]>();
  for (const [name, level, g, how = "level-up"] of rows) {
    if (!moves.has(name)) moves.set(name, { move: { name, url: `${B}move/${moves.size + 1}/` }, version_group_details: [] });
    moves.get(name)!.version_group_details.push({ level_learned_at: level, move_learn_method: method(how), version_group: group(g), order: null });
  }
  return { id: 1, name: "testmon", is_default: true, moves: [...moves.values()], ...extra } as Pokemon;
}

describe("the game moves come from", () => {
  it("is the newest main-series game that has any, in the set order", () => {
    // 20 comes before 23 in the order although 23 is the higher number.
    const p = mon([["zap", 1, 23], ["bop", 1, 20], ["old", 1, 1]]);
    expect(chosenGroup(p, "level-up")).toBe("main:20");
    expect(levelUpMoves(p).map((m) => m.name)).toEqual(["bop"]);
    expect(MAIN_GROUPS[0]).toBe(25);
  });

  it("skips spin-offs, even ones listed last or numbered higher", () => {
    const p = mon([["main", 5, 17], ["spin", 1, 30], ["spin2", 1, 19], ["spin3", 1, 24], ["spin4", 1, 12]]);
    expect(levelUpMoves(p)).toEqual([{ name: "main", level: 5 }]);
  });

  it("counts a game's extra content as that game", () => {
    expect(groupKey(group(26))).toBe("main:25");
    expect(groupKey(group(21))).toBe("main:20");
    const p = mon([["base", 1, 25, "egg"], ["extra", 1, 26, "egg"], ["older", 1, 20, "egg"]]);
    expect(eggMovesOf(p)).toEqual(["base", "extra"]);
  });

  it("is the last group listed when the API's ids aren't PokeAPI's main games", () => {
    const p = mon([["first", 1, 40], ["second", 3, 41], ["second", 1, 41]]);
    expect(chosenGroup(p, "level-up")).toBe("name:game-41");
    expect(levelUpMoves(p)).toEqual([{ name: "second", level: 1 }, { name: "second", level: 3 }]);
  });

  it("is chosen apart for egg moves, from the first game in the same order that has any", () => {
    const p = mon([["lvl", 1, 25], ["egg-old", 0, 18, "egg"], ["egg-older", 0, 14, "egg"], ["tm", 0, 25, "machine"]]);
    expect(eggMovesOf(p)).toEqual(["egg-old"]);
    expect(eggMovesOf(mon([["lvl", 1, 25]]))).toEqual([]);
  });

  it("is named in the Dex only when it learns moves in more than one game", () => {
    const several = levelMoves(mon([["a", 1, 25], ["b", 4, 25], ["c", 1, 20], ["tm", 0, 25, "machine"]]));
    expect(several.rows.map((r) => [r.move.name, r.level])).toEqual([["a", 1], ["b", 4]]);
    expect(several.group).toBe("game-25");
    expect(several.other).toBe(2);
    expect(levelMoves(mon([["a", 1, 25]])).group).toBeNull();
  });
});

describe("a form with no main-series moves", () => {
  const form = mon([["spin", 1, 30]], { id: 2, name: "testmon-other", is_default: false });
  const base = mon([["a", 1, 25], ["b", 9, 25], ["c", 1, 17], ["e", 0, 20, "egg"], ["spin", 4, 25]]);

  it("borrows its default variety's level-up and egg moves", () => {
    expect(needsBorrowing(form)).toBe(true);
    expect(needsBorrowing(base)).toBe(false);
    const p = borrowMoves(form, base);
    expect(levelUpMoves(p)).toEqual([{ name: "a", level: 1 }, { name: "spin", level: 4 }, { name: "b", level: 9 }]);
    expect(eggMovesOf(p)).toEqual(["e"]);
    // Every borrowed move has a link to follow; its own entries stay.
    expect(p.moves.map((m) => m.move.name)).toEqual(["spin", "a", "b", "e"]);
    expect(form.moves[0].version_group_details).toHaveLength(1);
  });

  it("keeps its own (last listed) when the default variety has none either", () => {
    const p = borrowMoves(form, mon([["x", 1, 40]]));
    expect(levelUpMoves(p)).toEqual([{ name: "spin", level: 1 }]);
  });

  it("is given the default variety's moves when read from an API", async () => {
    const files = buildDex(STARTER, { base: STARTER_BASE, spriteBase: "https://example.com/sprites/" });
    const [address, raw] = [...files].find(([a, f]) => a.includes("/pokemon/") && (f as Pokemon).name.endsWith("-highlands"))!;
    const own = raw as Pokemon;
    // Only in a spin-off: the same moves moved to group 30.
    const edited = { ...own, moves: own.moves.map((m) => ({ ...m, version_group_details: m.version_group_details.map((d) => ({ ...d, version_group: group(30, "spin-off") })) })) };
    files.set(address, edited);
    const dex = createDex({ base: STARTER_BASE, source: memorySource(files) });
    const read = await dex.follow("pokemon", { url: address });
    const species = await dex.follow("pokemon-species", own.species);
    const def = await dex.follow("pokemon", species.varieties.find((v) => v.is_default)!.pokemon);
    expect(levelUpMoves(read)).toEqual(levelUpMoves(def));
    expect(levelUpMoves(read)).not.toEqual(levelUpMoves(own));
  });
});
