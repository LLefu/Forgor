import { describe, expect, it } from "vitest";
import { buildDex } from "../dex/build";
import { createDex, memorySource } from "../dex/client";
import { STARTER, STARTER_BASE, STARTER_SPRITES } from "../dex/starter";
import { findWild, regionalVariety } from "./wild";
import { weekPool, weeksOf } from "./weeks";
import { formTarget } from "./create";
import { evolutionAt } from "./evolution";
import { seededRng } from "./rules";

const dex = () => createDex({ base: STARTER_BASE, source: memorySource(buildDex(STARTER, { base: STARTER_BASE, spriteBase: STARTER_SPRITES })) });

describe("regional forms in the starter set", () => {
  it("lists its regions with a generation", async () => {
    const d = dex();
    const regions = await Promise.all((await d.all("region")).map((r) => d.follow("region", r)));
    expect(regions.map((r) => r.name)).toEqual(expect.arrayContaining(["harbor", "highlands"]));
    expect(regions.every((r) => r.main_generation)).toBe(true);
  });

  it("meets a region's form in its week only", async () => {
    const d = dex();
    const species = await d.get("pokemon-species", Number((await d.all("pokemon-species")).find((s) => s.name === "puddlepup")!.url.match(/(\d+)\/?$/)![1]));
    const highlands = { id: 2, name: "highlands", title: "Highlands" };
    const form = await regionalVariety(d, species, [highlands], seededRng(1));
    expect(form?.name).toContain("highlands");
    expect(form?.types.map((t) => t.type.name)).toContain("grass");
    expect(await regionalVariety(d, species, [{ id: 1, name: "harbor", title: "Harbor" }])).toBeNull();
  });

  it("a regional form evolves into the same region's form", async () => {
    const d = dex();
    const species = await d.get("pokemon-species", Number((await d.all("pokemon-species")).find((s) => s.name === "puddlepup")!.url.match(/(\d+)\/?$/)![1]));
    const chain = await d.follow("evolution-chain", species.evolution_chain!);
    const form = species.varieties.find((v) => !v.is_default)!.pokemon.name;
    const plain = evolutionAt(chain.chain, "puddlepup", { level: 60, gender: "male", friendship: 70, moves: [], moveTypes: [], time: "day" });
    const regional = evolutionAt(chain.chain, "puddlepup", { level: 60, gender: "male", friendship: 70, moves: [], moveTypes: [], time: "day", form: { names: [form], isDefault: false } });
    expect(plain).toMatchObject({ name: "tidehound", form: null });
    expect(regional?.name).toBe("tidehound");
    expect(regional?.form).toContain("highlands");
    const into = await d.get("pokemon-species", Number(regional!.url.match(/(\d+)\/?$/)![1]));
    const target = await formTarget(d, into, regional!.form);
    expect(target?.pokemon.name).toBe(regional!.form);
  });
});

describe("the generation of the week in the starter set", () => {
  it("has a week per generation with its region", async () => {
    const weeks = await weeksOf(dex());
    expect(weeks.map((w) => [w.generation.name, w.regions.map((r) => r.name)])).toEqual([
      ["generation-i", ["harbor"]],
      ["generation-ii", ["highlands"]],
    ]);
    expect(weeks.every((w) => w.species.length > 0)).toBe(true);
  });

  it("meets only the week's own species, plus its regions' forms", async () => {
    const d = dex();
    const [first, second] = await weeksOf(d);
    const firstPool = (await weekPool(d, first))!;
    const secondPool = (await weekPool(d, second))!;
    expect(firstPool.map((s) => s.name).sort()).toEqual(first.species.map((s) => s.name).sort());
    // Puddlepup is from the first generation; its Highlands form brings it into the second's week.
    expect(first.species.map((s) => s.name)).toContain("puddlepup");
    expect(second.species.map((s) => s.name)).not.toContain("puddlepup");
    expect(secondPool.map((s) => s.name)).toContain("puddlepup");
    const own = new Set(secondPool.map((s) => s.name));
    for (let seed = 1; seed <= 25; seed++) {
      const { creature } = await findWild(d, [30], seededRng(seed), { pool: secondPool, week: second.regions, regions: [...first.regions, ...second.regions] });
      const species = await d.get("pokemon-species", creature.speciesId);
      expect(own.has(species.name)).toBe(true);
      if (species.name === "puddlepup" || species.name === "tidehound") expect((await d.get("pokemon", creature.pokemonId)).name).toContain("highlands");
    }
  });
});
