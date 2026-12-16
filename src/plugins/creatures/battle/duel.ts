import { Battle, toID, type SideID, type Pokemon as SimPokemon } from "@pkmn/sim";
import { isStatus, type Status } from "../game/battleRules";
import { cryptoRng, type OwnedCreature, type Rng } from "../game/rules";
import { fighterName, modFor, restore, setOf, type BattleState, type DuelDefeat, type Fighter, type Look, type MoveChoice, type Phase, type Side } from "./engine";
import { duelNames, formatSteps, stepTexts, swapSides, type Step } from "./log";
import { fieldOf, type ShowdownField } from "./field";
import { A_NAME, NAME } from "../name";

/**
 * A duel between two players (multiplayer, step 2), run on the challenger's computer by Showdown's
 * engine like a wild battle: p1 = the challenger, p2 = the one challenged. Each player sees it from
 * their own side (`state("p1" | "p2")`): their creature in front, the other's as "the opposing …".
 * Both teams start fully healed (like the games' link battles) at their own levels, and nothing of
 * it goes back into anyone's save. The challenged player's choices come in over the network
 * (duelState.ts); Showdown runs the turn once both have chosen.
 */

export type DuelChoice = { move: number } | { switchTo: string };

export interface DuelPlayer {
  /** Their trainer name, as the other sees it ("Misty sent out …"). */
  name: string;
  team: Fighter[];
}

const NAMES: Record<SideID, string> = { p1: "forgor-p1", p2: "forgor-p2", p3: "", p4: "" };
const other = (s: "p1" | "p2") => (s === "p1" ? "p2" : "p1");

/** Fully healed, as a duel starts: every creature at full HP and PP, no status. */
export const healed = (c: OwnedCreature): OwnedCreature => ({ ...c, hp: Number.MAX_SAFE_INTEGER, status: null, moves: c.moves.map((m) => ({ ...m, pp: m.maxPp })) });

/** Names within one side are unique (Showdown names creatures in its log by them). */
function uniqueNames(team: Fighter[]): string[] {
  const used = new Map<string, number>();
  return team.map((f) => {
    const base = fighterName(f);
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return n === 1 ? base : `${base.slice(0, 14)} (${n})`;
  });
}

export class DuelBattle {
  private readonly battle: Battle;
  private readonly players: Record<"p1" | "p2", DuelPlayer>;
  private readonly fighters: Record<"p1" | "p2", Map<string, Fighter>> = { p1: new Map(), p2: new Map() };
  private readonly names: Record<"p1" | "p2", Map<string, string>> = { p1: new Map(), p2: new Map() };
  private readonly steps: Record<"p1" | "p2", Step[]> = { p1: [], p2: [] };
  /** The weather as the log last said it (its end line names it): the same for both sides. */
  private readonly weather: { weather: string | null } = { weather: null };
  private from = 0;
  /** Ended without Showdown: a forfeit (the winner) or someone left (null). */
  private ending: { winner: "p1" | "p2" | null } | null = null;
  /** For experience (duels give it since Dec 2026): each side's creature out, those that faced the other's current one, and the other's knocked out. */
  private readonly out: Record<"p1" | "p2", string | null> = { p1: null, p2: null };
  private readonly facing: Record<"p1" | "p2", Set<string>> = { p1: new Set(), p2: new Set() };
  private readonly defeats: Record<"p1" | "p2", DuelDefeat[]> = { p1: [], p2: [] };

  constructor(p1: DuelPlayer, p2: DuelPlayer, rng: Rng = cryptoRng) {
    this.players = { p1, p2 };
    const format = `[Gen 9] Forgor Duel ${Math.floor(rng() * 2 ** 32).toString(36)}`;
    const dex = modFor([...p1.team, ...p2.team], format, false);
    const seed = [0, 0, 0, 0].map(() => Math.floor(rng() * 0x10000)).join(",") as `${number},${string}`;
    this.battle = new Battle({ formatid: toID(format) as never, seed }, dex);
    for (const side of ["p1", "p2"] as const) {
      const team = this.players[side].team;
      if (!team.length) throw new Error(`${this.players[side].name} has no ${NAME} to battle with.`);
      const names = uniqueNames(team);
      team.forEach((f, i) => {
        this.fighters[side].set(f.creature.id, f);
        this.names[side].set(names[i], f.creature.id);
      });
      this.battle.setPlayer(side, { name: NAMES[side], team: team.map((f, i) => setOf(f, names[i])) as never });
      team.forEach((f, i) => restore(this.battle[side].pokemon[i], healed(f.creature)));
    }
    this.say("p1", `${p2.name} would like to battle!`);
    this.say("p2", `${p1.name} would like to battle!`);
    this.flush();
  }

  private say(side: "p1" | "p2", text: string) {
    this.steps[side].push({ text });
  }

  /** New log lines, as each side reads them. */
  private flush() {
    const fresh = this.battle.log.slice(this.from);
    this.from = this.battle.log.length;
    this.track(fresh);
    const before = { ...this.weather };
    this.steps.p1.push(...this.withLooks("p1", formatSteps(fresh, duelNames, undefined, this.players.p2.name, this.weather)));
    this.steps.p2.push(...this.withLooks("p2", formatSteps(swapSides(fresh), duelNames, undefined, this.players.p1.name, before)));
  }

  /**
   * Who faced whom, from the log (the games' rule for experience: every creature that was out
   * against a foe, and is still standing when it faints, shares in it).
   */
  private track(lines: string[]) {
    for (const line of lines) {
      const [, cmd, who = ""] = line.split("|");
      const side = who.slice(0, 2);
      if (side !== "p1" && side !== "p2") continue;
      const id = this.names[side].get(who.split(": ").slice(1).join(": "));
      if (!id) continue;
      const foe = other(side);
      if (cmd === "switch" || cmd === "drag" || cmd === "replace") {
        this.out[side] = id;
        this.facing[side].add(id);
        // A new foe for the other side: only what's out now has faced it.
        if (this.out[foe]) this.facing[foe] = new Set([this.out[foe]!]);
      } else if (cmd === "faint") {
        this.facing[side].delete(id);
        const c = this.fighters[side].get(id)?.creature;
        if (c) this.defeats[foe].push({ pokemonId: c.pokemonId, level: c.level, by: [...this.facing[foe]] });
      }
    }
  }

  /** The other side's switch-ins carry what to draw. */
  private withLooks(side: "p1" | "p2", steps: Step[]): Step[] {
    return steps.map((s) => {
      if (!("switchIn" in s) || s.switchIn.side !== "p2") return s;
      const look = this.lookOf(other(side), s.switchIn.name);
      return look ? { switchIn: { ...s.switchIn, look } } : s;
    });
  }

  private lookOf(side: "p1" | "p2", name: string): Look | null {
    const id = this.names[side].get(name);
    const c = id ? this.fighters[side].get(id)?.creature : undefined;
    return c ? { pokemonId: c.pokemonId, formId: c.formId ?? null, gender: c.gender, shiny: c.shiny } : null;
  }

  private sideOf(side: "p1" | "p2", p: SimPokemon, look: boolean): Side {
    const id = this.names[side].get(p.name) ?? "";
    const f = this.fighters[side].get(id);
    const status = p.status && p.status !== ("fnt" as never) && isStatus(p.status) ? (p.status as Status) : null;
    return {
      id,
      name: p.name,
      level: p.level,
      hp: p.hp,
      maxHp: p.maxhp,
      status,
      fainted: p.fainted || p.hp <= 0,
      gender: f?.creature.gender ?? null,
      ...(look ? { look: this.lookOf(side, p.name) ?? undefined } : {}),
    };
  }

  phase(side: "p1" | "p2"): Phase {
    if (this.ending) return this.ending.winner === null ? "over" : this.ending.winner === side ? "won" : "lost";
    if (this.battle.ended) return this.battle.winner === NAMES[side] ? "won" : this.battle.winner ? "lost" : "over";
    const s = this.battle[side];
    if (s.isChoiceDone()) return "wait";
    if (s.requestState === "switch") return "switch";
    if (s.requestState === "move") return "choose";
    return "wait";
  }

  get ended() {
    const p = this.phase("p1");
    return p === "won" || p === "lost" || p === "over";
  }

  /** p1, p2 or nobody, once it's over. */
  get winner(): "p1" | "p2" | null {
    const p = this.phase("p1");
    return p === "won" ? "p1" : p === "lost" ? "p2" : null;
  }

  state(side: "p1" | "p2"): BattleState {
    const mine = this.battle[side];
    const theirs = this.battle[other(side)];
    const active = mine.active[0];
    const moves: MoveChoice[] = active && !active.fainted
      ? active.getMoves().map((m, i) => {
          const known = this.fighters[side].get(this.names[side].get(active.name) ?? "")?.creature.moves.find((k) => toID(k.name) === m.id);
          return { slot: i + 1, name: known?.name ?? m.id, label: m.move, pp: m.pp ?? 0, maxPp: m.maxpp ?? 0, disabled: !!m.disabled };
        })
      : [];
    const order = this.players[side].team.map((f) => f.creature.id);
    return {
      phase: this.phase(side),
      turn: this.battle.turn,
      me: this.sideOf(side, active, false),
      wild: this.sideOf(other(side), theirs.active[0], true),
      team: mine.pokemon.map((p) => ({ ...this.sideOf(side, p, false), active: p === active })).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)),
      moves,
      log: stepTexts(this.steps[side]),
      steps: [...this.steps[side]],
      defeated: [...this.defeats[side]],
      field: fieldOf(this.battle as unknown as ShowdownField, side === "p1" ? 0 : 1),
    };
  }

  /** A player's choice for this turn; the turn runs once both have chosen. */
  choose(side: "p1" | "p2", choice: DuelChoice) {
    const phase = this.phase(side);
    if (phase !== "choose" && phase !== "switch") throw new Error("It isn't your turn to choose.");
    let input: string;
    if ("move" in choice) {
      if (phase !== "choose") throw new Error(`Choose ${A_NAME} to send out.`);
      input = `move ${choice.move}`;
    } else {
      const pokemon = this.battle[side].pokemon;
      const at = pokemon.findIndex((p) => this.names[side].get(p.name) === choice.switchTo);
      const p = pokemon[at];
      if (!p || p.fainted || p.hp <= 0) throw new Error(`That ${NAME} can't battle.`);
      if (p === this.battle[side].active[0]) throw new Error("It's already battling.");
      input = `switch ${at + 1}`;
    }
    if (!this.battle.choose(side, input)) throw new Error("That can't be chosen now.");
    this.flush();
  }

  /** A player gives up: the other wins. */
  forfeit(side: "p1" | "p2") {
    if (this.ended) return;
    this.ending = { winner: other(side) };
    this.say(side, "You forfeited the duel.");
    this.say(other(side), `${this.players[side].name} forfeited the duel.`);
  }

  /** Someone left (stopped answering): nobody wins. */
  abandon(gone: "p1" | "p2") {
    if (this.ended) return;
    this.ending = { winner: null };
    this.say(other(gone), `${this.players[gone].name} left the duel.`);
  }
}
