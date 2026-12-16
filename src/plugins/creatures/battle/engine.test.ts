import { describe, expect, it } from "vitest";
import { buildDex } from "../dex/build";
import { createDex, memorySource } from "../dex/client";
import { STARTER, STARTER_BASE, STARTER_SPRITES } from "../dex/starter";
import { makeCreature } from "../game/create";
import { seededRng, type OwnedCreature } from "../game/rules";
import { WildBattle, type Fighter } from "./engine";
import { formatLog } from "./log";

const dex = () => createDex({ base: STARTER_BASE, source: memorySource(buildDex(STARTER, { base: STARTER_BASE, spriteBase: STARTER_SPRITES })) });

async function fighter(speciesId: number, level: number, seed: number, change: Partial<OwnedCreature> = {}): Promise<Fighter> {
  const d = dex();
  const creature = { ...(await makeCreature(d, speciesId, level, "starter", seededRng(seed))), ...change };
  const species = await d.get("pokemon-species", speciesId);
  const pokemon = await d.get("pokemon", creature.pokemonId);
  return { creature, species, pokemon, nature: null };
}

describe("a wild battle", () => {
  it("runs the main games' turns: types count, HP and PP go down, a win ends it", async () => {
    const me = await fighter(1, 30, 1); // Emberkit, fire, knows Ember
    const wild = await fighter(7, 5, 2); // Sproutle, grass
    const b = new WildBattle({ team: [me], wild, rng: seededRng(5) });
    const start = b.state();
    expect(start.phase).toBe("choose");
    expect(start.log).toEqual(["A wild Sproutle appeared!", "Go! Emberkit!"]);
    expect(start.me.hp).toBe(me.creature.hp);
    const ember = start.moves.find((m) => m.name === "ember")!;
    expect(ember).toMatchObject({ label: "Ember", pp: 25, maxPp: 25 });
    for (let i = 0; i < 10 && b.phase === "choose"; i++) b.move(b.state().moves.find((m) => m.name === "flamethrower")?.slot ?? ember.slot);
    const end = b.state();
    expect(end.phase).toBe("won");
    expect(end.log.join("\n")).toMatch(/super effective/);
    expect(end.log.at(-1)).toBe("The wild Sproutle fainted!");
    const out = b.outcome();
    expect(out.participants).toEqual([me.creature.id]);
    expect(out.wild.hp).toBe(0);
    expect(out.team[0].moves.some((m) => m.pp < m.maxPp)).toBe(true);
  });

  it("starts from the saved HP, PP and status, and sends out the first one standing", async () => {
    const down = await fighter(4, 10, 3, { hp: 0 });
    const hurt = await fighter(1, 10, 4, { hp: 7, status: "brn" });
    hurt.creature.moves = hurt.creature.moves.map((m) => ({ ...m, pp: 1 }));
    const b = new WildBattle({ team: [down, hurt], wild: await fighter(7, 5, 5), rng: seededRng(1) });
    const s = b.state();
    expect(s.me).toMatchObject({ id: hurt.creature.id, hp: 7, status: "brn" });
    expect(s.team.map((t) => t.id)).toEqual([down.creature.id, hurt.creature.id]);
    expect(s.team[0].fainted).toBe(true);
    expect(s.moves.every((m) => m.pp === 1)).toBe(true);
    expect(() => b.switchTo(down.creature.id)).toThrow(/can't battle/);
  });

  it("refuses moves the engine doesn't have", async () => {
    const odd = await fighter(1, 5, 6);
    odd.creature.moves = [{ name: "made-up-move", pp: 5, maxPp: 5 }];
    await expect(async () => new WildBattle({ team: [odd], wild: await fighter(7, 5, 7) })).rejects.toThrow(/made-up-move/);
  });

  it("a failed escape costs the turn; a faster creature always gets away", async () => {
    const slow = await fighter(4, 5, 8, { ivs: { hp: 0, attack: 0, defense: 0, "special-attack": 0, "special-defense": 0, speed: 0 } });
    const fast = await fighter(1, 60, 9);
    const b = new WildBattle({ team: [slow], wild: fast, rng: () => 0.99 });
    expect(b.run()).toBe(false);
    expect(b.state().log).toContain("You couldn't get away!");
    expect(b.state().log.join("\n")).not.toMatch(/Stay/);
    const b2 = new WildBattle({ team: [fast], wild: slow });
    expect(b2.run()).toBe(true);
    expect(b2.phase).toBe("ran");
  });

  it("catching: a weak, sleeping creature is easy to catch", async () => {
    const me = await fighter(1, 20, 10);
    const wild = await fighter(7, 3, 11, { hp: 1, status: "slp" });
    const b = new WildBattle({ team: [me], wild, rng: () => 0.01 });
    expect(b.throwBall()).toBe(true);
    expect(b.state().steps.filter((x) => "ball" in x).map((x) => ("ball" in x ? x.ball : ""))).toEqual(["throw", "shake", "shake", "shake", "caught"]);
    expect(b.phase).toBe("caught");
    expect(b.outcome().wild).toEqual({ hp: 1, status: "slp", heldItem: null });
  });

  it("a fainted lead asks for another", async () => {
    const weak = await fighter(7, 3, 12, { hp: 1 });
    const other = await fighter(4, 3, 13);
    const b = new WildBattle({ team: [weak, other], wild: await fighter(1, 40, 14), rng: seededRng(2) });
    b.move(1);
    expect(b.phase).toBe("switch");
    b.switchTo(other.creature.id);
    expect(b.state().me.id).toBe(other.creature.id);
    expect(b.state().log).toContain(`Go! ${b.state().me.name}!`);
  });
});

describe("saving a battle", () => {
  it("picks up after a restart exactly where it was, stat changes included", async () => {
    const me = await fighter(1, 20, 30);
    const wild = await fighter(4, 20, 31);
    const b = new WildBattle({ team: [me], wild, rng: seededRng(8) });
    const growl = b.state().moves[0];
    b.move(growl.slot);
    const saved = JSON.parse(JSON.stringify(b.save()));
    const as = async (c: OwnedCreature): Promise<Fighter> => ({ ...(await fighter(c.speciesId, c.level, 0)), creature: c });
    const again = WildBattle.resume(saved, { team: await Promise.all(saved.team.map(as)), wild: await as(saved.wild), rng: seededRng(9) });
    expect(again.state().me.hp).toBe(b.state().me.hp);
    expect(again.state().wild.hp).toBe(b.state().wild.hp);
    expect(again.state().log).toEqual(b.state().log);
    expect(again.state().moves[0].pp).toBe(growl.pp - 1);
    for (let i = 0; i < 40 && again.phase === "choose"; i++) again.move(1);
    expect(["won", "lost"]).toContain(again.phase);
    expect(again.outcome().team[0].id).toBe(me.creature.id);
  });
});

describe("who fought", () => {
  it("counts every creature sent out that's still standing, not the ones that stayed back", async () => {
    const a = await fighter(1, 40, 20);
    const b = await fighter(4, 40, 21);
    const c = await fighter(7, 40, 22);
    const battle = new WildBattle({ team: [a, b, c], wild: await fighter(7, 2, 23), rng: seededRng(4) });
    battle.switchTo(b.creature.id);
    expect(battle.outcome().participants.sort()).toEqual([a.creature.id, b.creature.id].sort());
  });
});

describe("the battle log", () => {
  it("reads like the games and takes the exact copy of split lines", () => {
    const lines = formatLog([
      "|move|p1a: Emberkit|Ember|p2a: Sproutle",
      "|-supereffective|p2a: Sproutle",
      "|split|p2",
      "|-damage|p2a: Sproutle|0 fnt",
      "|-damage|p2a: Sproutle|0 fnt",
      "|-unboost|p1a: Emberkit|atk|2",
      "|-damage|p1a: Emberkit|5/20 brn|[from] brn",
      "|faint|p2a: Sproutle",
    ]);
    expect(lines).toEqual([
      "Emberkit used Ember!",
      "It's super effective!",
      "Emberkit's Attack harshly fell!",
      "Emberkit was hurt by its burn!",
      "The wild Sproutle fainted!",
    ]);
  });
});

describe("items in a wild battle", () => {
  it("medicine heals, cures and revives, and costs the turn", async () => {
    const down = await fighter(4, 10, 3, { hp: 0 });
    const hurt = await fighter(1, 20, 4, { hp: 5, status: "psn" });
    const b = new WildBattle({ team: [down, hurt], wild: await fighter(7, 3, 5), rng: seededRng(2) });
    const before = b.state().turn;
    b.useItem({ name: "potion", label: "Potion", use: { kind: "heal", hp: 20 } }, hurt.creature.id);
    expect(b.state().turn).toBe(before + 1);
    expect(b.state().log).toContain("You used a Potion!");
    expect(b.state().log).toContain("Emberkit's HP was restored by 20 points.");
    expect(() => b.useItem({ name: "burn-heal", label: "Burn Heal", use: { kind: "cure", statuses: ["brn"] } }, hurt.creature.id)).toThrow("won't have any effect");
    b.useItem({ name: "revive", label: "Revive", use: { kind: "revive", part: 0.5 } }, down.creature.id);
    const revived = b.state().team.find((t) => t.id === down.creature.id)!;
    expect(revived.fainted).toBe(false);
    expect(revived.hp).toBe(Math.floor(revived.maxHp / 2));
    expect(() => b.switchTo(down.creature.id)).not.toThrow();
  });

  it("held items work in the battle; a berry eaten is gone afterwards, others come back", async () => {
    const me = await fighter(1, 40, 1, { heldItem: "charcoal" });
    const wild = await fighter(7, 12, 2, { heldItem: "oran-berry" });
    const b = new WildBattle({ team: [me], wild, rng: seededRng(3) });
    const ember = b.state().moves.find((m) => m.name === "ember")!;
    for (let i = 0; i < 10 && b.phase === "choose"; i++) b.move(ember.slot);
    const out = b.outcome();
    expect(out.team[0].heldItem).toBe("charcoal");
    // Whether it got to eat its berry depends on the hits; either way the result says so.
    const ate = b.state().log.some((l) => /Oran Berry/.test(l));
    expect(out.wild.heldItem).toBe(ate ? null : "oran-berry");
  });

  it("throws the ball picked and remembers it", async () => {
    const me = await fighter(1, 30, 1);
    const wild = await fighter(7, 3, 2);
    const b = new WildBattle({ team: [me], wild, rng: () => 0 });
    expect(b.throwBall({ name: "great-ball", label: "Great Ball" })).toBe(true);
    expect(b.state().log).toContain("You threw a Great Ball!");
    expect(b.outcome().ball).toBe("great-ball");
  });
});
