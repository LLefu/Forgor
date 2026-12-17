import { describe, expect, it } from "vitest";
import { buildDex } from "./dex/build";
import { createDex, memorySource } from "./dex/client";
import { STARTER, STARTER_BASE, STARTER_SPRITES } from "./dex/starter";
import { makeCreature } from "./game/create";
import { seededRng, statsOf } from "./game/rules";
import { fighterOf, maxHpOf } from "./battleState";

describe("full HP", () => {
  it("is the same as the whole stat calculation, for every nature, level and effort", async () => {
    const dex = createDex({ base: STARTER_BASE, source: memorySource(buildDex(STARTER, { base: STARTER_BASE, spriteBase: STARTER_SPRITES })) });
    for (const species of [1, 2, 4, 7]) {
      for (const level of [1, 17, 50, 100]) {
        const c = await makeCreature(dex, species, level, "starter", seededRng(species * level));
        for (const evs of [0, 4, 252]) {
          const each = { ...c, evs: { ...c.evs, hp: evs } };
          const f = await fighterOf(dex, each);
          expect(await maxHpOf(dex, each)).toBe(statsOf(f.pokemon, each, f.nature).hp);
        }
      }
    }
  });
});
