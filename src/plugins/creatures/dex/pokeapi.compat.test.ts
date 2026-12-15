// Manual: does our reading of the format match the original? Reads a spread of
// pokeapi.co resources through the client and the checker. Nothing is saved or
// shown; only counts and problems are printed. Run with:
//   DEX_COMPAT=1 node node_modules/vitest/vitest.mjs run src/plugins/creatures/dex/pokeapi.compat.test.ts
import { describe, expect, it } from "vitest";
import { checkDex } from "./check";
import { createDex, httpSource, limitSource } from "./client";
import { KINDS } from "./format";

const POKEAPI = "https://pokeapi.co/api/v2/";

// Simple and branching evolutions, babies, item/trade/happiness triggers,
// dual types, genderless, legendary, newest generation.
const SAMPLE = [1, 25, 133, 236, 265, 280, 349, 412, 479, 718, 1008];

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

describe.skipIf(!env.DEX_COMPAT)("pokeapi.co compatibility", () => {
  const dex = createDex({ base: POKEAPI, source: limitSource(httpSource(), 6) });

  it("reads a spread of species and follows every link the game uses", async () => {
    const { problems, counts } = await checkDex(dex, { species: SAMPLE, movesPerCreature: 12 });
    console.log("read:", counts);
    for (const p of problems) console.log(`${p.level}: ${p.message}`);
    expect(problems.filter((p) => p.level === "error")).toEqual([]);
  }, 600_000);

  it("reads every type (the whole chart) and the first page of every list", async () => {
    const types = await dex.all("type");
    for (const t of types) await dex.follow("type", t);
    for (const kind of KINDS) {
      const page = await dex.list(kind, { limit: 5 });
      expect(page.count).toBeGreaterThan(0);
    }
  }, 600_000);
});
