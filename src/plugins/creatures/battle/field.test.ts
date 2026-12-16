import { describe, expect, it } from "vitest";
import { buildDex } from "../dex/build";
import { createDex, memorySource } from "../dex/client";
import { STARTER, STARTER_BASE, STARTER_SPRITES } from "../dex/starter";
import { makeCreature } from "../game/create";
import { seededRng, type OwnedCreature } from "../game/rules";
import { WildBattle, type Fighter } from "./engine";
import { applyField, cleanField, emptyField, swapField, type FieldChange } from "./field";
import { formatSteps, stepTexts, type Step } from "./log";

const changes = (steps: Step[]) => steps.flatMap((s) => ("field" in s ? [s.field] : []));
const anims = (steps: Step[]) => steps.flatMap((s) => ("anim" in s ? [`${s.anim.kind}:${s.anim.id}`] : []));
const fold = (list: FieldChange[]) => list.reduce(applyField, emptyField());

describe("the field", () => {
  it("keeps weather, terrain, rooms and each side's conditions, with layers", () => {
    const f = fold([
      { weather: "raindance" },
      { terrain: "electricterrain" },
      { room: "trickroom", on: true },
      { side: "p2", id: "spikes", on: true },
      { side: "p2", id: "spikes", on: true },
      { side: "p2", id: "spikes", on: true },
      { side: "p2", id: "spikes", on: true },
      { side: "p1", id: "reflect", on: true },
      { side: "p1", id: "substitute", on: true },
    ]);
    expect(f).toEqual({ weather: "raindance", terrain: "electricterrain", rooms: ["trickroom"], sides: { p1: { reflect: 1, substitute: 1 }, p2: { spikes: 3 } } });
    expect(applyField(f, { room: "trickroom", on: false }).rooms).toEqual([]);
    expect(applyField(f, { side: "p1", id: "reflect", on: false }).sides.p1).toEqual({ substitute: 1 });
    // Leaving takes the substitute along, not the side's screens.
    expect(applyField(f, { leave: "p1" }).sides.p1).toEqual({ reflect: 1 });
    // Court Change swaps the sides' conditions, not the substitutes.
    expect(applyField(f, { swap: true }).sides).toEqual({ p1: { spikes: 3, substitute: 1 }, p2: { reflect: 1 } });
    expect(swapField(f).sides.p1).toEqual({ spikes: 3 });
  });

  it("ignores what it can't draw (a duel's other player can send anything)", () => {
    const f = emptyField();
    expect(applyField(f, { weather: "acidrain" })).toEqual(f);
    expect(applyField(f, { room: "__proto__", on: true })).toEqual(f);
    expect(applyField(f, { side: "p3" as never, id: "spikes", on: true })).toEqual(f);
    expect(applyField(f, { leave: "x" as never })).toEqual(f);
    expect(applyField(f, null as never)).toEqual(f);
    expect(cleanField({ weather: "sunnyday", terrain: 5, rooms: ["gravity", "x"], sides: { p1: { spikes: 9, nope: 1 }, p2: "x" } })).toEqual({ weather: "sunnyday", terrain: null, rooms: ["gravity"], sides: { p1: { spikes: 3 }, p2: {} } });
    expect(cleanField(undefined)).toEqual(emptyField());
  });
});

describe("the log's field lines", () => {
  it("says the weather like the games, names its end, and plays Wish's own healing", () => {
    const w = { weather: null as string | null };
    const steps = formatSteps(
      [
        "|move|p1a: Puddlepup|Rain Dance|p1a: Puddlepup",
        "|-weather|RainDance",
        "|-weather|RainDance|[upkeep]",
        "|-damage|p2a: Sproutle|30/40|[from] Sandstorm",
        "|-heal|p1a: Puddlepup|40/40|[from] move: Wish|[wisher] Puddlepup",
      ],
      undefined,
      undefined,
      undefined,
      w,
    );
    expect(stepTexts(steps)).toEqual(["Puddlepup used Rain Dance!", "It started to rain!", "Rain continues to fall.", "The wild Sproutle is buffeted by the sandstorm!", "Puddlepup's wish came true!"]);
    expect(changes(steps)).toEqual([{ weather: "raindance" }]);
    expect(anims(steps)).toEqual(["move:raindance", "other:sandhurt", "residual:wish", "other:heal"]);
    expect(w.weather).toBe("raindance");
    // A later turn: the end line knows which weather it was.
    const end = formatSteps(["|-weather|none"], undefined, undefined, undefined, w);
    expect(stepTexts(end)).toEqual(["The rain stopped."]);
    expect(changes(end)).toEqual([{ weather: null }]);
  });

  it("an ability's weather and terrain name the ability first", () => {
    const steps = formatSteps(["|-weather|SunnyDay|[from] ability: Drought|[of] p2a: Sproutle", "|-fieldstart|move: Electric Terrain|[from] ability: Electric Surge|[of] p1a: Zapling"]);
    expect(stepTexts(steps)).toEqual(["[The wild Sproutle's Drought]", "The sunlight turned harsh!", "[Zapling's Electric Surge]", "An electric current ran across the battlefield!"]);
    expect(changes(steps)).toEqual([{ weather: "sunnyday" }, { terrain: "electricterrain" }]);
  });

  it("rooms, screens and hazards, for your team and the opposing team", () => {
    const steps = formatSteps([
      "|-fieldstart|move: Trick Room|[of] p1a: Puddlepup",
      "|-fieldstart|move: Gravity",
      "|-sidestart|p1: You|Reflect",
      "|-sidestart|p2: Wild|move: Stealth Rock",
      "|-sideend|p1: You|Reflect",
      "|-swapsideconditions|",
      "|-fieldend|move: Trick Room",
      "|-damage|p1a: Puddlepup|30/40|[from] Stealth Rock",
    ]);
    expect(stepTexts(steps)).toEqual([
      "Puddlepup twisted the dimensions!",
      "Gravity intensified!",
      "Reflect made your team stronger against physical moves!",
      "Pointed stones float in the air around the opposing team!",
      "Your team's Reflect wore off!",
      "The effects on both sides of the field were swapped!",
      "The twisted dimensions returned to normal!",
      "Pointed stones dug into Puddlepup!",
    ]);
    expect(fold(changes(steps))).toEqual({ weather: null, terrain: null, rooms: ["gravity"], sides: { p1: { stealthrock: 1 }, p2: {} } });
    expect(anims(steps)).toEqual(["other:gravity", "other:gravity", "other:rockhurt"]);
  });

  it("a substitute comes and goes, a transformation shows, stat changes play arrows once per creature", () => {
    const steps = formatSteps([
      "|-start|p1a: Puddlepup|Substitute",
      "|-activate|p1a: Puddlepup|move: Substitute|[damage]",
      "|-end|p1a: Puddlepup|Substitute",
      "|-transform|p2a: Sproutle|p1a: Puddlepup|[from] ability: Imposter",
      "|-boost|p1a: Puddlepup|atk|1",
      "|-boost|p1a: Puddlepup|spe|1",
      "|-unboost|p2a: Sproutle|def|2",
      "|-boost|p1a: Puddlepup|atk|0",
      "|faint|p2a: Sproutle",
    ]);
    expect(stepTexts(steps).slice(0, 4)).toEqual(["Puddlepup put in a substitute!", "The substitute took damage for Puddlepup!", "Puddlepup's substitute faded!", "The wild Sproutle transformed into Puddlepup!"]);
    expect(anims(steps)).toEqual(["other:substitute", "other:subfade", "other:transform", "other:statup", "other:statdown"]);
    expect(changes(steps)).toEqual([
      { side: "p1", id: "substitute", on: true },
      { side: "p1", id: "substitute", on: false },
      { side: "p2", id: "transform", on: true },
      { leave: "p2" },
    ]);
  });

  it("Showdown's client's other triggers: Future Sight landing, Bide, Spectral Thief", () => {
    const steps = formatSteps(["|-end|p2a: Sproutle|move: Future Sight", "|-activate|p1a: Puddlepup|move: Bide", "|-end|p1a: Puddlepup|move: Bide", "|-clearpositiveboost|p2a: Sproutle|p1a: Puddlepup|move: Spectral Thief"]);
    expect(anims(steps)).toEqual(["other:futuresighthit", "other:bidecharge", "other:bideunleash", "other:spectralthiefboost"]);
  });
});

const dex = () => createDex({ base: STARTER_BASE, source: memorySource(buildDex(STARTER, { base: STARTER_BASE, spriteBase: STARTER_SPRITES })) });
async function fighter(speciesId: number, level: number, seed: number, change: Partial<OwnedCreature> = {}): Promise<Fighter> {
  const d = dex();
  const creature = { ...(await makeCreature(d, speciesId, level, "starter", seededRng(seed))), ...change };
  return { creature, species: await d.get("pokemon-species", speciesId), pokemon: await d.get("pokemon", creature.pokemonId), nature: null };
}

describe("a battle's field, from Showdown", () => {
  it("weather, screens, hazards and a substitute show in the state and as steps", async () => {
    const me = await fighter(1, 50, 1);
    me.creature.moves = ["rain-dance", "reflect", "stealth-rock", "substitute"].map((name) => ({ name, pp: 10, maxPp: 10 }));
    const wild = await fighter(7, 50, 2);
    wild.creature.moves = [{ name: "growl", pp: 40, maxPp: 40 }];
    const b = new WildBattle({ team: [me], wild, rng: seededRng(3) });
    for (const slot of [1, 2, 3, 4]) b.move(slot);
    const s = b.state();
    expect(s.field?.weather).toBe("raindance");
    expect(s.field?.sides.p1).toMatchObject({ reflect: 1, substitute: 1 });
    expect(s.field?.sides.p2).toMatchObject({ stealthrock: 1 });
    expect(fold(changes(s.steps))).toEqual(s.field);
    expect(s.log).toContain("It started to rain!");
    expect(s.log).toContain("Pointed stones float in the air around the opposing team!");
  });
});
