import { describe, expect, it } from "vitest";
import { buildDex } from "../dex/build";
import { createDex, memorySource } from "../dex/client";
import { STARTER, STARTER_BASE, STARTER_SPRITES } from "../dex/starter";
import { makeCreature } from "../game/create";
import { seededRng, type OwnedCreature } from "../game/rules";
import type { Fighter } from "./engine";
import { DuelBattle } from "./duel";
import { swapSides } from "./log";

const dex = () => createDex({ base: STARTER_BASE, source: memorySource(buildDex(STARTER, { base: STARTER_BASE, spriteBase: STARTER_SPRITES })) });

async function fighter(speciesId: number, level: number, seed: number, change: Partial<OwnedCreature> = {}): Promise<Fighter> {
  const d = dex();
  const creature = { ...(await makeCreature(d, speciesId, level, "starter", seededRng(seed))), ...change };
  return { creature, species: await d.get("pokemon-species", speciesId), pokemon: await d.get("pokemon", creature.pokemonId), nature: null };
}

describe("a duel", () => {
  it("shows each player their own side, waits for both, and ends with a winner", async () => {
    const ash = await fighter(1, 30, 1, { hp: 1, status: "brn" }); // hurt in the save: a duel starts healed
    const misty = await fighter(7, 5, 2);
    const d = new DuelBattle({ name: "Ash", team: [ash] }, { name: "Misty", team: [misty] }, seededRng(3));
    const a = d.state("p1");
    const m = d.state("p2");
    expect(a.log).toEqual(["Misty would like to battle!", "Go! Emberkit!", "Misty sent out Sproutle!"]);
    expect(m.log).toEqual(["Ash would like to battle!", "Ash sent out Emberkit!", "Go! Sproutle!"]);
    expect(a.me).toMatchObject({ id: ash.creature.id, status: null });
    expect(a.me.hp).toBe(a.me.maxHp);
    expect(a.wild.look).toMatchObject({ pokemonId: misty.creature.pokemonId });
    expect(m.me.id).toBe(misty.creature.id);
    expect(m.wild.name).toBe("Emberkit");

    // One choice: that side waits, the other still chooses.
    d.choose("p1", { move: a.moves[0].slot });
    expect(d.phase("p1")).toBe("wait");
    expect(d.phase("p2")).toBe("choose");
    expect(() => d.choose("p1", { move: 1 })).toThrow(/isn't your turn/);
    d.choose("p2", { move: 1 });
    // The turn ran: both moves were used (the weaker one may have fainted first).
    expect(d.state("p2").log.join("\n")).toMatch(/The opposing Emberkit used/);
    expect(d.state("p1").log.join("\n")).toMatch(/The opposing Sproutle (used|fainted)/);

    for (let i = 0; i < 20 && !d.ended; i++) {
      for (const side of ["p1", "p2"] as const) if (d.phase(side) === "choose") d.choose(side, { move: d.state(side).moves.find((x) => !x.disabled && x.pp > 0)!.slot });
    }
    expect(d.ended).toBe(true);
    expect(d.winner).toBe("p1");
    expect(d.phase("p2")).toBe("lost");
  });

  it("a forfeit ends it for the other player", async () => {
    const d = new DuelBattle({ name: "Ash", team: [await fighter(1, 5, 1)] }, { name: "Misty", team: [await fighter(7, 5, 2)] }, seededRng(1));
    d.forfeit("p2");
    expect(d.winner).toBe("p1");
    expect(d.state("p1").log.at(-1)).toBe("Misty forfeited the duel.");
    expect(d.state("p2").phase).toBe("lost");
  });

  it("swaps the sides in the log for player 2", () => {
    expect(swapSides(["|move|p1a: A|Ember|p2a: B", "|split|p2", "|-damage|p2a: B|5/20|[from] Recoil|[of] p1a: A"])).toEqual([
      "|move|p2a: A|Ember|p1a: B",
      "|split|p1",
      "|-damage|p1a: B|5/20|[from] Recoil|[of] p2a: A",
    ]);
  });
});
