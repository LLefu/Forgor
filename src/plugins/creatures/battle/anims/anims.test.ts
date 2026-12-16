import { describe, expect, it } from "vitest";
import { BattleMoveAnims } from "./showdown-moves";
import { BattleEffects, BattleOtherAnims, BattleStatusAnims } from "./showdown-other";
import { EASINGS, FxScene, FxSprite, Track, type Layout } from "./scene";
import { animFor, record } from "./play";
import { ForgorEffects, ForgorMoveAnims, ForgorOtherAnims, MOVE_ALIASES } from "./custom";
import { formatSteps, toId, type AnimStep } from "../log";

const LAYOUT: Layout = { near: { x: 200, y: 300, w: 290, h: 290 }, far: { x: 560, y: 170, w: 216, h: 216 }, k: 2.1 };
const SPRITES = { near: { url: "near.png", w: 96, h: 96 }, far: { url: "far.png", w: 96, h: 96 } };

/** Every animation of a table, from each side, hit and missed. */
function runAll(kind: AnimStep["kind"], ids: string[]) {
  const problems: string[] = [];
  for (const id of ids)
    for (const from of ["p1", "p2"] as const)
      for (const miss of [false, true]) {
        const step: AnimStep = { kind, id, from, to: from === "p1" ? "p2" : "p1", miss };
        try {
          const scene = record(step, LAYOUT, SPRITES);
          if (!scene) continue;
          for (const e of scene.effects) if (!e.sp.url) problems.push(`${kind} ${id}: an effect without a picture`);
          const d = scene.duration;
          if (!(d >= 0 && d < 8000)) problems.push(`${kind} ${id}: ${d} ms`);
          for (const t of [0, d / 2, d]) {
            for (const e of scene.effects) {
              const b = e.track.at(t);
              if (![b.left, b.top, b.width, b.height, b.opacity].every(Number.isFinite)) problems.push(`${kind} ${id}: not a number at ${t}`);
            }
            for (const s of scene.sprites) {
              const b = s.track?.at(t);
              if (b && ![b.left, b.top, b.width, b.height, b.opacity].every(Number.isFinite)) problems.push(`${kind} ${id}: a creature's place is not a number at ${t}`);
            }
            if (!Number.isFinite(scene.bgShake.at(t).top)) problems.push(`${kind} ${id}: the shake is not a number at ${t}`);
          }
        } catch (e) {
          problems.push(`${kind} ${id} (${from}${miss ? ", miss" : ""}): ${(e as Error).message}`);
        }
      }
  return problems;
}

describe("Showdown's animations on Forgor's scene", () => {
  it("runs every move animation without errors, in time", () => {
    const ids = Object.keys(BattleMoveAnims);
    expect(ids.length).toBeGreaterThan(850);
    expect(runAll("move", ids)).toEqual([]);
    expect(runAll("prepare", ids.filter((id) => BattleMoveAnims[id].prepareAnim))).toEqual([]);
  });
  it("runs every generic and status animation", () => {
    expect(runAll("other", Object.keys(BattleOtherAnims))).toEqual([]);
    expect(runAll("status", Object.keys(BattleStatusAnims))).toEqual([]);
  });
  it("shakes the backdrop for Earthquake, up and back to rest", () => {
    const scene = record({ kind: "move", id: "earthquake", from: "p1", to: "p2" }, LAYOUT, SPRITES)!;
    const tops = Array.from({ length: 60 }, (_, i) => scene.bgShake.at((scene.bgShake.end * i) / 59).top);
    expect(Math.min(...tops)).toBeLessThan(-9);
    expect(scene.bgShake.at(175).top).toBe(-10);
    expect(tops.at(-1)).toBe(0);
    expect(scene.duration).toBeGreaterThanOrEqual(scene.bgShake.end);
  });
  it("has a picture for every effect name the animations use", () => {
    for (const [name, sp] of Object.entries(BattleEffects)) expect(sp.url, name).toBeTruthy();
  });
  it("plays Tackle for a move without its own animation; unknown or odd ids play nothing else", () => {
    expect(animFor({ kind: "move", id: "nosuchmove", from: "p1", to: "p2" })).toBe(BattleMoveAnims.tackle.anim);
    expect(animFor({ kind: "move", id: "constructor", from: "p1", to: "p2" })).toBe(BattleMoveAnims.tackle.anim);
    expect(animFor({ kind: "status", id: "__proto__", from: "p1", to: null })).toBeNull();
    expect(animFor({ kind: "other", id: "heal", from: "p1", to: null })).toBe(BattleOtherAnims.heal.anim);
  });
});

describe("Forgor's own animations", () => {
  it("runs every one of them, from each side", () => {
    expect(runAll("move", Object.keys(ForgorMoveAnims))).toEqual([]);
    expect(runAll("other", Object.keys(ForgorOtherAnims))).toEqual([]);
    expect(runAll("residual", ["wish", "healingwish"])).toEqual([]);
  });
  it("fills every move Showdown never drew, and never stands in for one it did", () => {
    for (const id of Object.keys(ForgorMoveAnims)) expect(Object.hasOwn(BattleMoveAnims, id), id).toBe(false);
    for (const [id, to] of Object.entries(MOVE_ALIASES)) {
      expect(Object.hasOwn(BattleMoveAnims, id), id).toBe(false);
      expect(Object.hasOwn(BattleMoveAnims, to), `${id} → ${to}`).toBe(true);
      expect(animFor({ kind: "move", id, from: "p1", to: "p2" }), id).toBe(BattleMoveAnims[to].anim);
    }
    for (const id of ["alluringvoice", "psyshieldbash", "shellsidearm", "silktrap", "doubleironbash"]) expect(animFor({ kind: "move", id, from: "p1", to: "p2" })).toBe(ForgorMoveAnims[id].anim);
    for (const id of Object.keys(ForgorOtherAnims)) expect(Object.hasOwn(BattleOtherAnims, id), id).toBe(false);
    for (const [name, sp] of Object.entries(ForgorEffects)) expect(sp.url, name).toBeTruthy();
  });
  it("Wish's healing is its residual animation", () => {
    expect(animFor({ kind: "residual", id: "wish", from: "p1", to: null })).toBe(BattleMoveAnims.wish.residualAnim);
    expect(animFor({ kind: "residual", id: "tackle", from: "p1", to: null })).toBeNull();
  });
});

describe("the scene", () => {
  it("places your side at z 0 and the foe's at z 200, scaled 1.5 and 1", () => {
    const scene = new FxScene(LAYOUT, () => undefined);
    const near = scene.pos({ x: 0, y: 0, z: 0 }, { w: 100, h: 100 });
    const far = scene.pos({ x: 0, y: 0, z: 200 }, { w: 100, h: 100 });
    expect(near.left + near.width / 2).toBeCloseTo(200);
    expect(near.top + near.height / 2).toBeCloseTo(300);
    expect(far.left + far.width / 2).toBeCloseTo(560);
    expect(far.width / near.width).toBeCloseTo(1 / 1.5);
    // + y is up, + x is right (scaled by the perspective)
    const up = scene.pos({ x: 10, y: 10, z: 0 }, { w: 100, h: 100 });
    expect(up.left - near.left).toBeCloseTo(10 * 1.5 * LAYOUT.k);
    expect(up.top - near.top).toBeCloseTo(-10 * 1.5 * LAYOUT.k);
  });
  it("records a creature's lunge as a timeline that comes back", () => {
    const scene = new FxScene(LAYOUT, () => undefined);
    const me = new FxSprite(scene, "near", SPRITES.near);
    const foe = new FxSprite(scene, "far", SPRITES.far);
    me.anim({ x: foe.x, y: foe.y, z: foe.behind(-20), time: 300 }, "accel");
    me.anim({ time: 500 }, "ballistic2Back");
    expect(scene.duration).toBe(800);
    const rest = me.track!.at(0);
    const mid = me.track!.at(300);
    expect(mid.left).toBeGreaterThan(rest.left);
    expect(me.track!.at(800).left).toBeCloseTo(rest.left);
  });
  it("delays effects by start.time and fades them after", () => {
    const scene = new FxScene(LAYOUT, (n) => (n === "wisp" ? { url: "wisp.png", w: 100, h: 100 } : undefined));
    const me = new FxSprite(scene, "near", SPRITES.near);
    scene.showEffect("wisp", { x: me.x, y: me.y, z: me.z, opacity: 1, time: 200 }, { opacity: 0.5, time: 600 }, "linear", "fade");
    const e = scene.effects[0];
    expect(e.track.at(100).opacity).toBe(0);
    expect(e.track.at(300).opacity).toBeCloseTo(1 - 0.5 * (99 / 399), 1);
    // jQuery's queue adds the 1 ms opacity step, as Showdown's does.
    expect(scene.duration).toBe(701);
    expect(e.track.at(701).opacity).toBe(0);
  });
  it("scene.wait pushes later effects back", () => {
    const scene = new FxScene(LAYOUT, (n) => (n === "wisp" ? { url: "wisp.png", w: 100, h: 100 } : undefined));
    scene.wait(500);
    scene.showEffect("wisp", { opacity: 1 }, { time: 100 }, "linear");
    expect(scene.duration).toBe(601);
  });
  it("uses jQuery's and Showdown's easings", () => {
    expect(EASINGS.swing(0.5)).toBeCloseTo(0.5);
    expect(EASINGS.ballisticUp(1)).toBeCloseTo(1);
    expect(EASINGS.ballisticUp(2 / 3)).toBeGreaterThan(1);
    expect(EASINGS.quadDown(0.5)).toBeCloseTo(0.25);
    const t = new Track({ left: 0, top: 0, width: 0, height: 0, opacity: 0 });
    t.animate({ left: [100, "quadDown"] }, 100);
    expect(t.at(50).left).toBeCloseTo(25);
  });
});

describe("animation steps from Showdown's log", () => {
  const steps = (lines: string[]) => formatSteps(lines).flatMap((s) => ("anim" in s ? [s.anim] : []));
  it("a move: after its line, from the user at the target; missed, still and hidden ones", () => {
    expect(toId("Water Gun")).toBe("watergun");
    expect(steps(["|move|p1a: Emberkit|Water Gun|p2a: Puddlepup"])).toEqual([{ kind: "move", id: "watergun", from: "p1", to: "p2" }]);
    expect(steps(["|move|p2a: Puddlepup|Tackle|p1a: Emberkit|[miss]"])).toEqual([{ kind: "move", id: "tackle", from: "p2", to: "p1", miss: true }]);
    expect(steps(["|move|p1a: Emberkit|Swords Dance|p1a: Emberkit"])).toEqual([{ kind: "move", id: "swordsdance", from: "p1", to: "p1" }]);
    expect(steps(["|move|p1a: Emberkit|Solar Beam||[still]", "|-prepare|p1a: Emberkit|Solar Beam"])).toEqual([{ kind: "prepare", id: "solarbeam", from: "p1", to: "p2" }]);
    expect(steps(["|move|p1a: Emberkit|Stay|"], )).toHaveLength(1);
    expect(formatSteps(["|move|p1a: Emberkit|Stay|"], undefined, new Set(["Stay"])).filter((s) => "anim" in s)).toEqual([]);
    const all = formatSteps(["|move|p1a: Emberkit|Ember|p2a: Puddlepup", "|-damage|p2a: Puddlepup|20/30"]);
    expect(all.map((s) => Object.keys(s)[0])).toEqual(["text", "anim", "hp"]);
  });
  it("statuses, residual damage, healing and items, like Showdown's client", () => {
    expect(steps(["|-status|p2a: Puddlepup|brn"])).toEqual([{ kind: "status", id: "brn", from: "p2", to: null }]);
    expect(steps(["|-status|p2a: Puddlepup|tox"])[0].id).toBe("psn");
    expect(steps(["|-status|p2a: Puddlepup|slp"])).toEqual([]);
    expect(steps(["|-damage|p1a: Emberkit|10/30 brn|[from] brn"])[0].id).toBe("brn");
    expect(steps(["|-damage|p1a: Emberkit|10/30|[from] Leech Seed|[of] p2a: Puddlepup"])).toEqual([{ kind: "other", id: "leech", from: "p2", to: "p1" }]);
    expect(steps(["|-damage|p1a: Emberkit|10/30|[from] confusion"])[0].id).toBe("confusedselfhit");
    expect(steps(["|cant|p1a: Emberkit|par"])[0]).toEqual({ kind: "status", id: "par", from: "p1", to: null });
    expect(steps(["|cant|p1a: Emberkit|recharge"])[0].id).toBe("selfstatus");
    expect(steps(["|-heal|p1a: Emberkit|30/30"])[0].id).toBe("heal");
    expect(steps(["|-start|p1a: Emberkit|confusion"])[0].id).toBe("confused");
    expect(steps(["|-enditem|p1a: Emberkit|Oran Berry|[eat]"])[0].id).toBe("consume");
  });
});
