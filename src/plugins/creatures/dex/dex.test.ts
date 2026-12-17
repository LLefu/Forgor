import { describe, expect, it } from "vitest";
import { buildDex } from "./build";
import { checkDex } from "./check";
import { createDex, DexError, kindOf, memorySource, type DexSource } from "./client";
import { STARTER, STARTER_BASE, STARTER_SPRITES } from "./starter";

const files = () => buildDex(STARTER, { base: STARTER_BASE, spriteBase: "https://example.com/sprites-repo/" });
const starterDex = (f = files()) => createDex({ base: STARTER_BASE, source: memorySource(f) });

describe("the starter set", () => {
  it("passes the checker: every file has PokeAPI's shape and every link resolves", async () => {
    const result = await checkDex(starterDex());
    expect(result.problems).toEqual([]);
    expect(result.counts).toMatchObject({ "pokemon-species": 6, pokemon: 8, "evolution-chain": 3, type: 4, move: 14, nature: 12, generation: 2 });
  });

  it("groups species, moves and types in generations, like PokeAPI", async () => {
    const dex = starterDex();
    const gens = await dex.all("generation");
    expect(gens.map((g) => g.name)).toEqual(["generation-i", "generation-ii"]);
    const second = await dex.follow("generation", gens[1]);
    expect(second.names[0].name).toBe("Generation II");
    expect(second.pokemon_species.map((s) => s.name)).toEqual(["sproutle", "grovehorn"]);
    expect(second.types.map((t) => t.name)).toEqual(["grass"]);
    expect(second.main_region?.name).toBe("highlands");
    expect((await dex.get("pokemon-species", 1)).generation.name).toBe("generation-i");
    expect((await dex.get("pokemon-species", 8)).generation.name).toBe("generation-ii");
  });

  it("works the type chart out from both sides", async () => {
    const blaze = await starterDex().get("type", 2);
    const names = (l: { name: string }[]) => l.map((t) => t.name);
    expect(blaze.name).toBe("fire");
    expect(names(blaze.damage_relations.double_damage_to)).toEqual(["grass"]);
    expect(names(blaze.damage_relations.double_damage_from)).toEqual(["water"]);
    expect(names(blaze.damage_relations.half_damage_from)).toEqual(["fire", "grass"]);
  });

  it("builds evolution chains with level and item triggers", async () => {
    const dex = starterDex();
    const sproutle = await dex.get("pokemon-species", 7);
    const chain = await dex.follow("evolution-chain", sproutle.evolution_chain!);
    expect(chain.chain.species.name).toBe("sproutle");
    expect(chain.chain.evolves_to[0].species.name).toBe("grovehorn");
    expect(chain.chain.evolves_to[0].evolution_details[0]).toMatchObject({ trigger: { name: "use-item" }, item: { name: "leaf-stone" }, min_level: null });
    const ember = await dex.follow("evolution-chain", (await dex.get("pokemon-species", 1)).evolution_chain!);
    expect(ember.chain.evolves_to[0].evolution_details[0]).toMatchObject({ trigger: { name: "level-up" }, min_level: 16 });
  });

  it("points pictures at PokeAPI's sprite layout", async () => {
    const mon = await starterDex().get("pokemon", 5);
    expect(mon.sprites.front_default).toBe("https://example.com/sprites-repo/sprites/pokemon/5.png");
    expect(mon.sprites.back_default).toBe("https://example.com/sprites-repo/sprites/pokemon/back/5.png");
    expect(mon.sprites.other?.["official-artwork"]?.front_default).toBe("https://example.com/sprites-repo/sprites/pokemon/other/official-artwork/5.png");
    const item = await starterDex().get("item", 4);
    expect(item.sprites.default).toBe("https://example.com/sprites-repo/sprites/items/poke-ball.png");
    expect(item.game).toEqual({ catch_rate_multiplier: 1 });
  });

  it("pages lists like pokeapi.co", async () => {
    const page = await starterDex().list("pokemon", { limit: 4, offset: 0 });
    expect(page.count).toBe(8);
    expect(page.results.map((r) => (r as { name: string }).name)).toEqual(["emberkit", "blazefox", "puddlepup", "tidehound"]);
    expect(page.next).toBe(`${STARTER_BASE}pokemon/?offset=4&limit=4`);
    expect((await starterDex().all("pokemon")).length).toBe(8);
  });

  it("keeps fixed numbers and numbers the rest after them", () => {
    const def = { ...STARTER, creatures: STARTER.creatures.map((c, i) => (i === 0 ? { ...c, id: undefined } : c)) };
    const f = buildDex(def, { base: STARTER_BASE, spriteBase: STARTER_SPRITES });
    expect((f.get(`${STARTER_BASE}pokemon-species/9/`) as { name: string }).name).toBe("emberkit");
    const twice = { ...STARTER, creatures: STARTER.creatures.map((c, i) => (i === 1 ? { ...c, id: 1 } : c)) };
    expect(() => buildDex(twice, { base: STARTER_BASE, spriteBase: STARTER_SPRITES })).toThrow(/number 1 is used twice/);
  });

  it("refuses a definition that points at nothing", () => {
    const broken = { ...STARTER, creatures: [{ ...STARTER.creatures[0], moves: [[1, "nope"]] as [number, string][] }] };
    expect(() => buildDex(broken, { base: STARTER_BASE, spriteBase: STARTER_SPRITES })).toThrow(/unknown move "nope"/);
  });
});

describe("format errors", () => {
  it("name the address and the field", async () => {
    const f = files();
    const at = `${STARTER_BASE}move/1/`;
    f.set(at, { ...(f.get(at) as object), power: "lots" });
    const err = await starterDex(f).get("move", 1).catch((e) => e);
    expect(err).toBeInstanceOf(DexError);
    expect(err.kind).toBe("format");
    expect(err.message).toBe(`${at}.power: must be a whole number, got "lots"`);
  });

  it("say what's missing", async () => {
    const f = files();
    const at = `${STARTER_BASE}pokemon/1/`;
    const { stats: _stats, ...rest } = f.get(at) as Record<string, unknown>;
    f.set(at, rest);
    await expect(starterDex(f).get("pokemon", 1)).rejects.toThrow(`${at}.stats: is missing`);
  });

  it("are found by the checker and don't stop it", async () => {
    const f = files();
    f.delete(`${STARTER_BASE}move/5/`);
    const { problems } = await checkDex(starterDex(f));
    expect(problems).toEqual([{ level: "error", address: `${STARTER_BASE}move/5/`, message: `Not found: ${STARTER_BASE}move/5/` }]);
  });

  it("catch a link to the wrong kind", async () => {
    await expect(starterDex().follow("move", { url: `${STARTER_BASE}type/1/` })).rejects.toThrow(/should be a move address, but it's a type/);
  });

  it("keep extra fields an API adds", async () => {
    const f = files();
    const at = `${STARTER_BASE}move/1/`;
    f.set(at, { ...(f.get(at) as object), my_field: 7 });
    expect(await starterDex(f).get("move", 1)).toMatchObject({ my_field: 7 });
  });
});

describe("static files", () => {
  it("asks for index.json and reads whole lists", async () => {
    const asked: string[] = [];
    const mem = memorySource(files());
    const dex = createDex({ base: STARTER_BASE, staticFiles: true, source: (a) => (asked.push(a), mem(a)) });
    await dex.get("move", 2);
    expect((await dex.all("move")).length).toBe(14);
    expect(asked).toEqual([`${STARTER_BASE}move/2/index.json`, `${STARTER_BASE}move/index.json`]);
  });
});

describe("auto", () => {
  it("finds static files when the pokeapi-style address isn't there", async () => {
    const asked: string[] = [];
    const mem = memorySource(files());
    const statics: DexSource = (a) => (asked.push(a), a.split("?")[0].endsWith("/") ? Promise.reject(new DexError("not-found", a, a)) : mem(a));
    const dex = createDex({ base: STARTER_BASE, staticFiles: "auto", source: statics });
    await dex.get("move", 2);
    expect((await dex.all("move")).length).toBe(14);
    expect(asked).toEqual([`${STARTER_BASE}pokemon-species/1/`, `${STARTER_BASE}move/2/index.json`, `${STARTER_BASE}move/index.json`]);
  });

  it("keeps pokeapi-style addresses when they answer", async () => {
    const asked: string[] = [];
    const mem = memorySource(files());
    const dex = createDex({ base: STARTER_BASE, staticFiles: "auto", source: (a) => (asked.push(a), mem(a)) });
    await dex.get("move", 2);
    expect(asked).toEqual([`${STARTER_BASE}pokemon-species/1/`, `${STARTER_BASE}move/2/`]);
  });

  it("asks again after a network failure", async () => {
    const mem = memorySource(files());
    let down = true;
    const dex = createDex({ base: STARTER_BASE, staticFiles: "auto", source: (a) => (down ? Promise.reject(new DexError("network", a, "down")) : mem(a)) });
    await expect(dex.get("move", 2)).rejects.toThrow("down");
    down = false;
    expect((await dex.get("move", 2)).id).toBe(2);
  });
});

describe("the cache", () => {
  it("keeps the most recently read crinkle and species, and the small kinds all", async () => {
    const asked: string[] = [];
    const mem = memorySource(files());
    const dex = createDex({ base: STARTER_BASE, source: (a) => (asked.push(a), mem(a)), cap: 2 });
    const count = (path: string) => asked.filter((a) => a.endsWith(path)).length;
    const read = (id: number) => dex.get("pokemon-species", id);
    await read(1);
    await read(4);
    await read(1); // read again: the most recent now
    await read(7); // drops 4, the least recently read
    await read(1);
    expect([count("pokemon-species/1/"), count("pokemon-species/4/"), count("pokemon-species/7/")]).toEqual([1, 1, 1]);
    expect((await read(4)).id).toBe(4);
    expect(count("pokemon-species/4/")).toBe(2);
    for (const id of [1, 2, 3, 4]) await dex.get("move", id);
    await dex.get("move", 1);
    expect(count("move/1/")).toBe(1);
  });

  it("asks once for one that is on its way, however many want it", async () => {
    const asked: string[] = [];
    const mem = memorySource(files());
    const dex = createDex({ base: STARTER_BASE, source: (a) => (asked.push(a), mem(a)), cap: 1 });
    const all = await Promise.all([1, 4, 1, 4].map((id) => dex.get("pokemon-species", id)));
    expect(all.map((p) => p.id)).toEqual([1, 4, 1, 4]);
    expect(asked.filter((a) => a.includes("/pokemon-species/"))).toHaveLength(2);
  });
});

describe("kindOf", () => {
  it("reads the kind from an address", () => {
    expect(kindOf("https://pokeapi.co/api/v2/pokemon-species/25/")).toBe("pokemon-species");
    expect(kindOf("https://x/api/v2/move/12/index.json")).toBe("move");
  });
});
