import { Battle, Dex, toID, type ModdedDex, type Pokemon as SimPokemon } from "@pkmn/sim";
import { timeOfDay } from "../game/time";
import type { Item, Nature, Pokemon, Species } from "../dex/format";
import { escapes, isStatus, throwBall, type Status } from "../game/battleRules";
import { applyUse, ballMultiplier, type ItemUse } from "../game/items";
import { STAT_NAMES, cryptoRng, type KnownMove, type OwnedCreature, type Rng } from "../game/rules";
import { formatSteps, stepTexts, type Step } from "./log";
import { fieldOf, type FieldState, type ShowdownField } from "./field";
import { countLines, newTallyState, type TallyState } from "./tally";
import type { BattleTally } from "../game/tally";
import { NAME } from "../name";

/**
 * A battle against a wild creature, run by Pokémon Showdown's engine
 * (@pkmn/sim, MIT): the main games' turn order, damage, abilities, moves and
 * statuses (Generation IX). Our creatures come from the game's API, so each
 * battle makes a small Showdown "mod" with those species (keyed `forgor<id>`)
 * on top of Showdown's own moves and abilities, which the API's names must
 * match (`water-gun` = Showdown's `watergun`). Running away and catching aren't
 * part of Showdown: they're the games' formulas (game/battleRules.ts), and a
 * failed try costs the turn through a hidden move that does nothing.
 */

export interface Fighter {
  creature: OwnedCreature;
  pokemon: Pokemon;
  species: Species;
  nature: Pick<Nature, "increased_stat" | "decreased_stat"> | null;
}

export interface BattleSetup {
  /** Your team in order (fainted ones too: they can't be sent out). */
  team: Fighter[];
  wild: Fighter;
  /** How many kinds you've caught (critical captures). */
  caughtKinds?: number;
  /** The species you've caught (a Repeat Ball's bonus). */
  caughtSpecies?: number[];
  rng?: Rng;
}

/** A ball thrown: its API name, the name shown, and an API's own multiplier if it has one. */
export interface BallChoice {
  name: string;
  label: string;
  game?: Item["game"];
}

/** Medicine used on one of your creatures (it costs the turn, like the games). */
export interface ItemChoice {
  name: string;
  label: string;
  use: ItemUse;
}

/** `wait`: a duel waiting on the other player; `over`: a duel that ended without a winner (someone left). */
export type Phase = "choose" | "switch" | "wait" | "won" | "lost" | "ran" | "caught" | "over";

export interface MoveChoice {
  /** 1-based, as Showdown counts. */
  slot: number;
  /** The API's name (`water-gun`), or Showdown's id for Struggle. */
  name: string;
  label: string;
  pp: number;
  maxPp: number;
  disabled: boolean;
}

export interface Side {
  id: string;
  name: string;
  level: number;
  hp: number;
  maxHp: number;
  status: Status | null;
  fainted: boolean;
  gender?: "male" | "female" | null;
  /** A duel's other side: what to draw (the wild creature's is in the battle store). */
  look?: Look;
}

/** What a creature looks like, for a picture: ids only, drawn from this computer's API. */
export interface Look {
  pokemonId: number;
  formId: number | null;
  gender: OwnedCreature["gender"];
  shiny: boolean;
}

export interface BattleState {
  phase: Phase;
  turn: number;
  me: Side;
  wild: Side;
  team: (Side & { active: boolean })[];
  moves: MoveChoice[];
  /** What happened, as sentences, oldest first. */
  log: string[];
  /** The same as moments to play back one by one (text, HP bars, send-outs, the ball). */
  steps: Step[];
  /** Duels: the other player's creatures this side knocked out, and which of this side's were out against each (for experience). */
  defeated?: DuelDefeat[];
  /** What lasts on the field now (weather, terrain, screens, hazards, a substitute): battle/field.ts. Missing in battles saved before. */
  field?: FieldState;
}

/** One of the other player's creatures knocked out in a duel: what it was, and your creatures that faced it (still standing then). */
export interface DuelDefeat {
  pokemonId: number;
  level: number;
  by: string[];
}

/** A battle as saved between turns (plugin storage), to pick it up again after a restart. */
export interface SavedBattle {
  v: 1;
  format: string;
  /** Showdown's own serialized battle. */
  battle: unknown;
  /** The creatures as they were when it started (the species to rebuild). */
  team: OwnedCreature[];
  wild: OwnedCreature;
  teamOrder: string[];
  steps: Step[];
  seen: string[];
  escapeTries: number;
  result: Phase | null;
  caughtKinds: number;
  caughtSpecies?: number[];
  /** The ball that caught it. */
  ball?: string;
  /** What evolutions count (battle/tally.ts), so far. */
  tally?: TallyState;
}

export interface Outcome {
  phase: Phase;
  /** Each of your creatures as it is now. */
  team: Pick<OwnedCreature, "id" | "hp" | "status" | "moves" | "heldItem">[];
  /** Your creatures that were sent out and are still standing (full experience). */
  participants: string[];
  wild: Pick<OwnedCreature, "hp" | "status" | "heldItem">;
  /** The ball that caught it (when caught). */
  ball: string | null;
  /** What each of your creatures counted this battle (crits, damage, recoil, moves used, the wild one beaten). */
  tally: Record<string, BattleTally>;
}

const STAY = "forgorstay";
export const STAT_IDS: Record<string, string> = { hp: "hp", attack: "atk", defense: "def", "special-attack": "spa", "special-defense": "spd", speed: "spe" };
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const speciesKey = (p: Pokemon) => `forgor${p.id}`;
export const englishName = (s: Species) => (s.names.find((n) => n.language.name === "en") ?? s.names[0])?.name;

/** The display name: a nickname, else the species' English name. */
export const fighterName = (f: Fighter) => (f.creature.nickname || englishName(f.species) || capital(f.species.name)).slice(0, 18);

function natureFor(nature: Fighter["nature"]): string {
  const plus = nature?.increased_stat?.name;
  const minus = nature?.decreased_stat?.name;
  if (!plus || !minus || plus === minus) return "Serious";
  const found = Dex.natures.all().find((n) => n.plus === STAT_IDS[plus] && n.minus === STAT_IDS[minus]);
  return found?.name ?? "Serious";
}

function abilityFor(name: string): string {
  const a = Dex.abilities.get(toID(name));
  return a.exists ? a.name : "No Ability";
}

/** The Showdown moves a creature's known moves are; throws for ones Showdown doesn't have. */
function movesFor(f: Fighter): string[] {
  const unknown = f.creature.moves.filter((m) => !Dex.moves.get(toID(m.name)).exists).map((m) => m.name);
  if (unknown.length) throw new Error(`${fighterName(f)} knows moves the battle engine doesn't have: ${unknown.join(", ")}. Use the main games' move names in the API.`);
  return f.creature.moves.map((m) => toID(m.name));
}

export function speciesData(f: Fighter) {
  const p = f.pokemon;
  const base = Object.fromEntries(STAT_NAMES.map((s) => [STAT_IDS[s], p.stats.find((x) => x.stat.name === s)?.base_stat ?? 1]));
  const abilities: Record<string, string> = { 0: abilityFor(f.creature.ability) };
  return {
    num: p.id,
    name: englishName(f.species) || capital(f.species.name),
    types: [...p.types].sort((a, b) => a.slot - b.slot).map((t) => capital(t.type.name)),
    baseStats: base,
    abilities,
    heightm: p.height / 10,
    weightkg: Math.max(0.1, p.weight / 10),
    eggGroups: ["Undiscovered"],
    ...(f.species.gender_rate < 0 ? { gender: "N" } : {}),
  };
}

export function setOf(f: Fighter, name = fighterName(f)) {
  const c = f.creature;
  return {
    name,
    species: speciesKey(f.pokemon),
    level: c.level,
    moves: movesFor(f),
    ability: abilityFor(c.ability),
    nature: natureFor(f.nature),
    evs: Object.fromEntries(STAT_NAMES.map((s) => [STAT_IDS[s], c.evs[s]])),
    ivs: Object.fromEntries(STAT_NAMES.map((s) => [STAT_IDS[s], c.ivs[s]])),
    gender: c.gender === "female" ? "F" : c.gender === "male" ? "M" : "N",
    shiny: c.shiny,
    item: itemFor(c.heldItem),
  };
}

/** Showdown's item for a held item's API name ("kings-rock" = King's Rock); one it doesn't know does nothing. */
function itemFor(name: string | null): string {
  if (!name) return "";
  const item = Dex.items.get(toID(name));
  return item.exists ? item.name : "";
}

/**
 * What a creature holds once the battle is over: gone when it was used up (a berry eaten, a sash
 * used: Showdown keeps it as `lastItem`), else what it held before, also when it was knocked off or
 * swapped away (the games give those back after a battle).
 */
export function heldAfter(p: SimPokemon, before: string | null): string | null {
  if (!before) return null;
  const id = toID(before);
  if (!p.item && p.lastItem === id) return null;
  return before;
}

/**
 * The Showdown mod for these fighters, under a format name of the battle's own.
 * The format is also put on Showdown's base dex: restoring a saved battle
 * (`Battle.fromJSON`) looks the format up there.
 */
export function modFor(fighters: Fighter[], format: string, extraMoves = true): ModdedDex {
  const Pokedex = Object.fromEntries(fighters.map((f) => [speciesKey(f.pokemon), speciesData(f)]));
  const Moves = !extraMoves ? {} : {
    [STAY]: { num: -1001, name: "Stay", accuracy: true, basePower: 0, category: "Status", pp: 64, noPPBoosts: true, priority: 7, flags: {}, target: "self", type: "???", onTryMove: () => null },
  };
  const formats = [{ name: format, mod: "forgor", ruleset: [] }];
  const dex = Dex.mod("forgor", { Scripts: { inherit: "base" }, Pokedex, Moves, Formats: formats } as never);
  if (!Dex.formats.get(toID(format)).exists) Dex.formats.extend(formats as never);
  return dex;
}

/** The battle's own copy of a creature's state, set from the save. */
export function restore(p: SimPokemon, c: OwnedCreature) {
  p.m.forgorId = c.id;
  for (const slot of p.moveSlots) {
    const known = c.moves.find((m) => toID(m.name) === slot.id);
    if (known) {
      slot.pp = Math.max(0, Math.min(known.pp, known.maxPp));
      slot.maxpp = known.maxPp;
    }
  }
  if (c.hp <= 0) {
    p.hp = 0;
    p.fainted = true;
    p.status = "fnt" as never;
    return;
  }
  p.sethp(Math.min(c.hp, p.maxhp));
  if (isStatus(c.status)) p.setStatus(c.status === "tox" ? "psn" : c.status, null, null, true);
}

export class WildBattle {
  private readonly battle: Battle;
  private readonly rng: Rng;
  private readonly fighters = new Map<string, Fighter>();
  /** Your team's ids in your order. */
  private readonly teamOrder: string[];
  private readonly wildFighter: Fighter;
  private readonly seen = new Set<string>();
  private readonly steps: Step[] = [];
  private from: number;
  private escapeTries = 0;
  private result: Phase | null = null;
  private readonly caughtKinds: number;
  private readonly caughtSpecies: number[];
  private ball: string | null = null;
  private tally: TallyState = newTallyState(null, {});

  private readonly format: string;
  private readonly started: { team: OwnedCreature[]; wild: OwnedCreature };
  /** The weather as the log last said it (its end line names it). */
  private readonly weather: { weather: string | null } = { weather: null };

  /** Picks a saved battle up again; `setup` has the same creatures (as they were when it started). */
  static resume(saved: SavedBattle, setup: BattleSetup): WildBattle {
    return new WildBattle(setup, saved);
  }

  constructor(setup: BattleSetup, saved?: SavedBattle) {
    this.rng = setup.rng ?? cryptoRng;
    this.wildFighter = setup.wild;
    if (saved) {
      for (const f of setup.team) this.fighters.set(f.creature.id, f);
      this.teamOrder = saved.teamOrder;
      this.caughtKinds = saved.caughtKinds;
      this.caughtSpecies = saved.caughtSpecies ?? [];
      this.ball = saved.ball ?? null;
      this.format = saved.format;
      this.started = { team: saved.team, wild: saved.wild };
      modFor([...setup.team, setup.wild], saved.format);
      this.battle = Battle.fromJSON(saved.battle as never);
      this.from = this.battle.log.length;
      this.steps.push(...saved.steps);
      for (const id of saved.seen) this.seen.add(id);
      this.escapeTries = saved.escapeTries;
      this.result = saved.result;
      this.tally = saved.tally ?? newTallyState(this.battle.p1.active[0]?.m.forgorId as string | null, {});
      this.weather.weather = fieldOf(this.battle as unknown as ShowdownField).weather;
      return;
    }
    const standing = setup.team.filter((f) => f.creature.hp > 0);
    if (!standing.length) throw new Error("Your whole team has fainted. Give it time to rest.");
    // The first one still standing goes out first.
    const team = [standing[0], ...setup.team.filter((f) => f !== standing[0])];
    for (const f of team) this.fighters.set(f.creature.id, f);
    this.teamOrder = setup.team.map((f) => f.creature.id);
    this.caughtKinds = setup.caughtKinds ?? 0;
    this.caughtSpecies = setup.caughtSpecies ?? [];
    this.started = { team: setup.team.map((f) => f.creature), wild: setup.wild.creature };
    this.format = `[Gen 9] Forgor Wild ${Math.floor(this.rng() * 2 ** 32).toString(36)}`;
    const dex = modFor([...team, setup.wild], this.format);
    const seed = [0, 0, 0, 0].map(() => Math.floor(this.rng() * 0x10000)).join(",") as `${number},${string}`;
    this.battle = new Battle({ formatid: toID(this.format) as never, seed }, dex);
    this.battle.setPlayer("p1", { name: "You", team: team.map((f) => setOf(f)) as never });
    this.battle.setPlayer("p2", { name: "Wild", team: [setOf(setup.wild)] as never });
    team.forEach((f, i) => restore(this.battle.p1.pokemon[i], f.creature));
    restore(this.battle.p2.pokemon[0], setup.wild.creature);
    this.from = this.battle.log.length;
    this.weather.weather = fieldOf(this.battle as unknown as ShowdownField).weather;
    this.noteActive();
    const lead = this.battle.p1.active[0];
    this.tally = newTallyState(lead.m.forgorId as string, Object.fromEntries(this.battle.p1.pokemon.map((p) => [p.m.forgorId as string, p.hp])));
    this.say(`A wild ${fighterName(setup.wild)} appeared!`);
    this.say(`Go! ${fighterName(this.fighters.get(lead.m.forgorId as string)!)}!`);
  }

  /** Everything needed to pick this battle up again. */
  save(): SavedBattle {
    return {
      v: 1,
      format: this.format,
      battle: this.battle.toJSON(),
      team: this.started.team,
      wild: this.started.wild,
      teamOrder: this.teamOrder,
      steps: this.steps,
      seen: [...this.seen],
      escapeTries: this.escapeTries,
      result: this.result,
      caughtKinds: this.caughtKinds,
      caughtSpecies: this.caughtSpecies,
      ...(this.ball ? { ball: this.ball } : {}),
      tally: this.tally,
    };
  }

  private say(text: string) {
    this.steps.push({ text });
  }

  private noteActive() {
    const id = this.battle.p1.active[0]?.m.forgorId as string | undefined;
    if (id) this.seen.add(id);
  }

  private flush() {
    const fresh = this.battle.log.slice(this.from);
    this.from = this.battle.log.length;
    countLines(this.tally, fresh, {
      id: (ident) => {
        const name = ident.split(": ").slice(1).join(": ");
        return (this.battle.p1.pokemon.find((p) => p.name === name)?.m.forgorId as string | undefined) ?? null;
      },
      move: (id, shown) => this.fighters.get(id)?.creature.moves.find((m) => toID(m.name) === toID(shown))?.name ?? null,
      foe: this.wildFighter.species.name,
    });
    this.steps.push(...formatSteps(fresh, undefined, new Set(["Stay"]), undefined, this.weather));
  }

  private side(p: SimPokemon, f: Fighter): Side {
    const status = p.status && p.status !== ("fnt" as never) ? (p.status as Status) : null;
    return { id: f.creature.id, name: fighterName(f), level: p.level, hp: p.hp, maxHp: p.maxhp, status, fainted: p.fainted || p.hp <= 0, gender: f.creature.gender };
  }

  get phase(): Phase {
    if (this.result) return this.result;
    if (this.battle.ended) return this.battle.winner === "You" ? "won" : "lost";
    return this.battle.p1.requestState === "switch" ? "switch" : "choose";
  }

  state(): BattleState {
    const active = this.battle.p1.active[0];
    const me = this.fighters.get(active.m.forgorId as string)!;
    // Read from the creature (Showdown's first request was made before the save's PP was put back).
    const moves = (active.fainted ? [] : active.getMoves())
      .map((m, i) => {
        const known = me.creature.moves.find((k) => toID(k.name) === m.id);
        return { slot: i + 1, name: known?.name ?? m.id, label: m.move, pp: m.pp ?? 0, maxPp: m.maxpp ?? 0, disabled: !!m.disabled };
      })
      .filter((m) => m.name !== STAY);
    return {
      phase: this.phase,
      turn: this.battle.turn,
      me: this.side(active, me),
      wild: this.side(this.battle.p2.pokemon[0], this.wildFighter),
      team: this.battle.p1.pokemon
        .map((p) => ({ ...this.side(p, this.fighters.get(p.m.forgorId as string)!), active: p === active }))
        .sort((a, b) => this.order(a.id) - this.order(b.id)),
      moves,
      log: stepTexts(this.steps),
      steps: [...this.steps],
      field: fieldOf(this.battle as unknown as ShowdownField),
    };
  }

  private order(id: string) {
    return this.teamOrder.indexOf(id);
  }

  private wildChoice(): string {
    const moves = this.battle.p2.active[0].getMoves() as { disabled?: boolean | string; pp?: number }[];
    const usable = moves.map((m, i) => ({ m, i })).filter(({ m }) => !m.disabled && (m.pp === undefined || m.pp > 0));
    if (!usable.length) return "move 1"; // Struggle
    return `move ${usable[Math.floor(this.rng() * usable.length)].i + 1}`;
  }

  private turn(mine: string) {
    if (this.battle.p2.requestState === "move") this.battle.choose("p2", this.wildChoice());
    this.battle.choose("p1", mine);
    this.noteActive();
    this.flush();
  }

  /** Use the move in this slot (1-based). */
  move(slot: number) {
    if (this.phase !== "choose") throw new Error("You can't choose a move now.");
    this.turn(`move ${slot}`);
  }

  /** Send out another of your creatures (by its id). Switching in place of a move costs the turn. */
  switchTo(id: string) {
    const phase = this.phase;
    if (phase !== "choose" && phase !== "switch") throw new Error("You can't switch now.");
    const at = this.battle.p1.pokemon.findIndex((p) => p.m.forgorId === id);
    const p = this.battle.p1.pokemon[at];
    if (!p || p.fainted || p.hp <= 0) throw new Error(`That ${NAME} can't battle.`);
    if (p === this.battle.p1.active[0]) throw new Error("It's already battling.");
    if (phase === "switch") {
      this.battle.choose("p1", `switch ${at + 1}`);
      this.noteActive();
      this.flush();
    } else this.turn(`switch ${at + 1}`);
  }

  /** The turn goes by without your creature doing anything (a failed escape or throw). */
  private wasteTurn() {
    const p = this.battle.p1.active[0];
    const slot = { id: STAY, move: "Stay", pp: 64, maxpp: 64, target: "self", disabled: false, used: false } as never;
    p.moveSlots.push(slot);
    try {
      this.turn(`move ${p.moveSlots.length}`);
    } finally {
      p.moveSlots = p.moveSlots.filter((m) => m.id !== STAY);
    }
  }

  /** Try to run away; true when you got away. */
  run(): boolean {
    if (this.phase !== "choose") throw new Error("You can't run now.");
    const me = this.battle.p1.active[0];
    const wild = this.battle.p2.active[0];
    this.escapeTries++;
    const request = this.battle.p1.activeRequest as { active?: { trapped?: boolean; maybeTrapped?: boolean }[] } | null;
    const got = escapes(
      {
        speed: me.getStat("spe"),
        wildSpeed: wild.getStat("spe"),
        attempt: this.escapeTries,
        alwaysEscapes: me.hasType("Ghost") || me.hasAbility("runaway"),
        trapped: !!request?.active?.[0]?.trapped,
      },
      this.rng,
    );
    if (got) {
      this.say("You got away safely!");
      this.result = "ran";
      return true;
    }
    this.say("You couldn't get away!");
    this.wasteTurn();
    return false;
  }

  /** Throw a ball (the basic one when none is named); true when it's caught. */
  throwBall(choice: BallChoice = { name: "poke-ball", label: "Poké Ball" }): boolean {
    if (this.phase !== "choose") throw new Error("You can't throw a ball now.");
    const wild = this.battle.p2.pokemon[0];
    const name = fighterName(this.wildFighter);
    const status = wild.status && isStatus(wild.status) ? wild.status : null;
    const ball = ballMultiplier(choice, {
      types: this.wildFighter.pokemon.types.map((t) => t.type.name),
      level: wild.level,
      turn: Math.max(1, this.battle.turn),
      caughtBefore: this.caughtSpecies.includes(this.wildFighter.species.id),
      time: timeOfDay(),
    });
    const result = throwBall(
      { maxHp: wild.maxhp, hp: wild.hp, captureRate: this.wildFighter.species.capture_rate, level: wild.level, status, ball, caughtKinds: this.caughtKinds },
      this.rng,
    );
    this.say(`You threw a ${choice.label}!`);
    this.steps.push({ ball: "throw" });
    if (result.critical) this.say("A critical capture!");
    for (let i = 0; i < result.shakes; i++) this.steps.push({ ball: "shake" });
    if (result.caught) {
      this.steps.push({ ball: "caught" });
      this.say(`Gotcha! The wild ${name} was caught!`);
      this.result = "caught";
      this.ball = choice.name;
      return true;
    }
    this.steps.push({ ball: "free" });
    this.say(["Oh no! It broke free!", "Aww! It appeared to be caught!", "Aargh! Almost had it!", "Gah! It was so close, too!"][result.shakes] ?? "It broke free!");
    this.wasteTurn();
    return false;
  }

  /**
   * Uses medicine on one of your creatures (by id; `move` = a move's index for one-move PP items).
   * Costs the turn, like the games. Throws the reason when it has no effect (nothing is used up then).
   */
  useItem(item: ItemChoice, id: string, move?: number) {
    if (this.phase !== "choose") throw new Error("You can't use that now.");
    const p = this.battle.p1.pokemon.find((x) => x.m.forgorId === id);
    const f = p && this.fighters.get(id);
    if (!p || !f) throw new Error(`That ${NAME} isn't in this battle.`);
    const fainted = p.fainted || p.hp <= 0;
    const status = !fainted && p.status && isStatus(p.status) ? p.status : null;
    const moves = f.creature.moves.map((m) => {
      const slot = p.baseMoveSlots.find((s) => s.id === toID(m.name));
      return slot ? { ...m, pp: slot.pp, maxPp: slot.maxpp } : m;
    });
    const done = applyUse({ hp: fainted ? 0 : p.hp, status, moves, evs: f.creature.evs }, item.use, fighterName(f), p.maxhp, move);
    const after = done.creature;
    if (fainted && after.hp > 0) {
      // Showdown's own revive (Revival Blessing): back on the team, not sent out.
      p.side.pokemonLeft++;
      p.fainted = false;
      p.faintQueued = false;
      p.subFainted = false;
      p.status = "" as never;
      p.hp = 1;
    }
    if (after.hp !== p.hp) p.sethp(after.hp);
    if (status && !after.status) {
      p.setStatus("");
    }
    for (const m of after.moves) {
      for (const slot of [...p.baseMoveSlots, ...p.moveSlots]) if (slot.id === toID(m.name)) slot.pp = m.pp;
    }
    this.say(`You used a ${item.label}!`);
    if (p === this.battle.p1.active[0]) this.steps.push({ hp: { side: "p1", hp: p.hp, maxHp: p.maxhp, status: after.status } });
    this.say(done.text);
    this.wasteTurn();
  }

  /** Everything the save needs once the battle ends (or after each turn). */
  outcome(): Outcome {
    const team = this.battle.p1.pokemon.map((p) => {
      const f = this.fighters.get(p.m.forgorId as string)!;
      const fainted = p.fainted || p.hp <= 0;
      const status = !fainted && p.status && isStatus(p.status) ? (p.status === "tox" ? "psn" : p.status) : null;
      const moves: KnownMove[] = f.creature.moves.map((m) => {
        const slot = p.baseMoveSlots.find((s) => s.id === toID(m.name));
        return slot ? { ...m, pp: Math.max(0, Math.min(m.maxPp, slot.pp)) } : m;
      });
      return { id: f.creature.id, hp: fainted ? 0 : p.hp, status, moves, heldItem: heldAfter(p, f.creature.heldItem) };
    });
    const wild = this.battle.p2.pokemon[0];
    const wildFainted = wild.fainted || wild.hp <= 0;
    return {
      phase: this.phase,
      team,
      participants: [...this.seen].filter((id) => team.find((t) => t.id === id)?.hp),
      wild: {
        hp: wildFainted ? 0 : wild.hp,
        status: !wildFainted && wild.status && isStatus(wild.status) ? (wild.status === "tox" ? "psn" : wild.status) : null,
        heldItem: heldAfter(wild, this.wildFighter.creature.heldItem),
      },
      ball: this.ball,
      tally: this.tally.byId,
    };
  }
}
