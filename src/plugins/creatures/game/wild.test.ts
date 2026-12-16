import { describe, expect, it } from "vitest";
import { buildDex } from "../dex/build";
import { createDex, memorySource } from "../dex/client";
import { STARTER, STARTER_BASE, STARTER_SPRITES } from "../dex/starter";
import { regionalVariety } from "./wild";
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
    const form = await regionalVariety(d, species, highlands, seededRng(1));
    expect(form?.name).toContain("highlands");
    expect(form?.types.map((t) => t.type.name)).toContain("grass");
    expect(await regionalVariety(d, species, { id: 1, name: "harbor", title: "Harbor" })).toBeNull();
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
