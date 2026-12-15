import { create } from "zustand";
import { DEFAULT_BALL, addOwned, listOwned, updateOwned, type PlacedCreature } from "@/data/creatures";
import { showError } from "@/components/Toasts";
import { queryClient } from "@/app/queries";
import type { Dex } from "./dex/client";
import type { Nature, Pokemon, Species } from "./dex/format";
import type { BattleState, Fighter, SavedBattle, Side, WildBattle } from "./battle/engine";
import type { Step } from "./battle/log";
import { addEffort, evolutionAt, movesLearnedBetween, movesOnEvolving, tradeEvolution, xpGained } from "./game/battleRules";
import { isOutsider } from "./game/trade";
import { MAX_LEVEL, MAX_MOVES, levelForXp, statsOf, xpForLevel, type KnownMove, type OwnedCreature } from "./game/rules";
import { endEncounter, saveCurrentWild, useEncounters } from "./encounterState";
import { countBattle, syncPlayer } from "./players";
import { SAVE_KEY, creatureSprites, spriteOf } from "./shared";
import { PLUGIN, dexFor, loadCreatures, useCreatures } from "./state";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";

/**
 * The battle going on (one at a time). After every turn your team's HP, PP
 * and status and the wild one's HP are written to the save, and the engine's
 * whole battle to plugin storage `battle`, so a restart picks it up exactly
 * where it was (`resumeBattle`, when the Creatures page shows). When it ends: experience (split) and
 * effort for the creatures that fought and still stand (no Exp. Share), new
 * levels, moves and evolutions, and a caught creature joins you.
 */

export interface BattleUi {
  battle: WildBattle | null;
  state: BattleState | null;
  /** Starting, or a turn's saving and the rewards being handed out. */
  busy: boolean;
  /** What the end brought (experience, levels, moves, a catch), shown under the log. */
  after: string[];
  /** The rewards are done: the battle can be closed. */
  finished: boolean;
  /** The wild creature's picture (kept after the encounter ends, while the battle's end shows). */
  wild: { pokemonId: number; formId: number | null; gender: OwnedCreature["gender"]; shiny: boolean } | null;
  /** What the page shows right now: the battle played back step by step, behind `state`. */
  shown: Shown | null;
  /** A creature with four moves wants to learn another: the battle card asks which to forget. */
  learning: LearnPrompt | null;
  /** The evolution screen (after a battle, or a level-up elsewhere), like the games'. */
  evolving: EvolvePrompt | null;
}

export interface EvolvePrompt {
  /** The creature's shown name, and the species it becomes. */
  name: string;
  newName: string;
  from: string | null;
  to: string | null;
  /** True = it evolved, false = stopped. Called once the screen is closed. */
  resolve: (evolved: boolean) => void;
}

export interface LearnPrompt {
  /** The creature's shown name. */
  name: string;
  moves: KnownMove[];
  move: KnownMove;
  /** The move to forget, or null to give up on the new one. */
  resolve: (forget: string | null) => void;
}

export type BallShown = { phase: "throw" | "shake" | "caught" | "free"; shakes: number };
export interface Shown {
  me: Side;
  wild: Side;
  log: string[];
  ball: BallShown | null;
}

export const emptyBattle = (): BattleUi => ({ battle: null, state: null, busy: false, after: [], finished: false, wild: null, shown: null, learning: null, evolving: null });
export const useBattle = create<BattleUi>(emptyBattle);
/** The battle screen's store: the wild battle's (`useBattle`), or a duel's (duelState.ts) of the same shape. */
export type BattleStore = typeof useBattle;

/**
 * How long each moment shows (ms), like the games' text speed. e2e tests set
 * localStorage `forgor.creatures.fast` to play battles without waiting.
 */
const PACE = { text: 900, hp: 650, switchIn: 400, throw: 800, shake: 950, caught: 700, free: 500 };
export const fast = () => {
  try {
    return localStorage.getItem("forgor.creatures.fast") === "1";
  } catch {
    return false;
  }
};
let skipping = false;
/** Plays the rest of what's showing at once (a click on the battle). */
export function skipAhead(store: BattleStore = useBattle) {
  if (store.getState().busy) skipping = true;
}
/** A new turn plays at its own pace again. */
export const stopSkipping = () => {
  skipping = false;
};
export const wait = (ms: number) => (fast() || skipping ? Promise.resolve() : new Promise<void>((r) => setTimeout(r, ms)));

/** Plays steps onto what's shown: text appears line by line, HP bars move, the ball shakes. */
export async function play(steps: Step[], final: BattleState, store: BattleStore = useBattle) {
  const useBattle = store;
  for (const [i, step] of steps.entries()) {
    const shown = useBattle.getState().shown;
    if (!shown) return;
    if ("text" in step) {
      useBattle.setState({ shown: { ...shown, log: [...shown.log, step.text] } });
      // The ball flies while its line shows.
      const next = steps[i + 1];
      if (!(next && "ball" in next && next.ball === "throw")) await wait(PACE.text);
    } else if ("hp" in step) {
      const key = step.hp.side === "p1" ? "me" : "wild";
      const side = shown[key];
      const hp = step.hp.hp < 0 ? side.hp : step.hp.hp;
      const next = { ...side, hp, maxHp: step.hp.maxHp ?? side.maxHp, status: step.hp.status as Side["status"], fainted: hp <= 0 };
      useBattle.setState({ shown: { ...shown, [key]: next } });
      if (step.hp.hp >= 0 && hp !== side.hp) await wait(PACE.hp);
    } else if ("switchIn" in step && step.switchIn.side === "p2") {
      // A duel's other player sends one out: its picture, then its box.
      const s = step.switchIn;
      const look = s.look as BattleUi["wild"] | undefined;
      if (look) useBattle.setState({ wild: look });
      useBattle.setState({ shown: { ...shown, wild: { id: s.name, name: s.name, level: s.level ?? shown.wild.level, gender: s.gender ?? null, hp: s.hp, maxHp: s.maxHp ?? shown.wild.maxHp, status: s.status as Side["status"], fainted: s.hp <= 0 } } });
      await wait(PACE.switchIn);
    } else if ("switchIn" in step) {
      const member = final.team.find((t) => t.name === step.switchIn.name);
      if (member) {
        const s = step.switchIn;
        useBattle.setState({ shown: { ...shown, me: { ...member, hp: s.hp, maxHp: s.maxHp ?? member.maxHp, status: s.status as Side["status"], fainted: s.hp <= 0 } } });
        await wait(PACE.switchIn);
      }
    } else {
      const shakes = step.ball === "shake" ? (shown.ball?.shakes ?? 0) + 1 : (shown.ball?.shakes ?? 0);
      useBattle.setState({ shown: { ...shown, ball: { phase: step.ball, shakes: step.ball === "throw" ? 0 : shakes } } });
      await wait(PACE[step.ball]);
      if (step.ball === "free") useBattle.setState((x) => ({ shown: x.shown && { ...x.shown, ball: null } }));
    }
  }
}

export const showFinal = (state: BattleState, store: BattleStore = useBattle) =>
  store.setState((x) => ({ shown: { me: state.me, wild: state.wild, log: state.log, ball: x.shown?.ball?.phase === "caught" ? x.shown.ball : null } }));

const natures = new WeakMap<Dex, Promise<Nature[]>>();
function naturesOf(dex: Dex) {
  let found = natures.get(dex);
  if (!found) {
    found = dex
      .all("nature")
      .then((list) => Promise.all(list.map((n) => dex.follow("nature", n))))
      .catch(() => []);
    natures.set(dex, found);
  }
  return found;
}

export async function fighterOf(dex: Dex, creature: OwnedCreature): Promise<Fighter> {
  const [species, pokemon, all] = await Promise.all([dex.get("pokemon-species", creature.speciesId), dex.get("pokemon", creature.pokemonId), naturesOf(dex)]);
  return { creature, species, pokemon, nature: all.find((n) => n.name === creature.nature) ?? null };
}

export async function maxHpOf(dex: Dex, c: OwnedCreature): Promise<number> {
  const f = await fighterOf(dex, c);
  return statsOf(f.pokemon, c, f.nature).hp;
}

const currentDex = () => dexFor(useCreatures.getState().api);
const refresh = () => queryClient.invalidateQueries({ queryKey: SAVE_KEY });

export const ended = (phase: string) => phase === "won" || phase === "lost" || phase === "ran" || phase === "caught" || phase === "over";
const keep = (battle: WildBattle | null) => setPluginValue(PLUGIN, "battle", battle && !ended(battle.phase) ? battle.save() : null);

/** Picks up a battle saved before a restart, if it's still about the wild creature in the grass. */
let resuming: Promise<void> | null = null;
export function resumeBattle() {
  resuming ??= (async () => {
    if (useBattle.getState().battle) return;
    const saved = await getPluginValue<SavedBattle | null>(PLUGIN, "battle", null);
    if (!saved) return;
    const { loadEncounters } = await import("./encounterState");
    await loadEncounters();
    const wild = useEncounters.getState().current;
    if (saved.v !== 1 || !wild || saved.wild.id !== wild.creature.id || saved.result) {
      await setPluginValue(PLUGIN, "battle", null);
      return;
    }
    try {
      await loadCreatures();
      const dex = currentDex();
      const { WildBattle } = await import("./battle/engine");
      const battle = WildBattle.resume(saved, { team: await Promise.all(saved.team.map((c) => fighterOf(dex, c))), wild: await fighterOf(dex, saved.wild) });
      const state = battle.state();
      if (useBattle.getState().battle) return;
      useBattle.setState({ battle, state, after: [], finished: false, wild: { pokemonId: saved.wild.pokemonId, formId: saved.wild.formId ?? null, gender: saved.wild.gender, shiny: saved.wild.shiny }, shown: { me: state.me, wild: state.wild, log: state.log, ball: null } });
    } catch (e) {
      console.warn("[creatures] couldn't pick the battle up again:", e);
      await setPluginValue(PLUGIN, "battle", null);
    }
  })().finally(() => {
    resuming = null;
  });
  return resuming;
}

/** Starts the battle with the wild creature in the grass (the Fight button). */
export async function startBattle() {
  if (useBattle.getState().battle || useBattle.getState().busy) return;
  const wild = useEncounters.getState().current;
  if (!wild) return;
  useBattle.setState({ busy: true, after: [], finished: false });
  try {
    await loadCreatures();
    const dex = currentDex();
    const owned = await listOwned();
    const team = owned.filter((c) => c.at.place === "team");
    const { WildBattle } = await import("./battle/engine");
    const battle = new WildBattle({
      team: await Promise.all(team.map((c) => fighterOf(dex, c))),
      wild: await fighterOf(dex, wild.creature),
      caughtKinds: new Set(owned.map((c) => c.speciesId)).size,
    });
    const state = battle.state();
    useBattle.setState({ battle, state, wild: { pokemonId: wild.creature.pokemonId, formId: wild.creature.formId ?? null, gender: wild.creature.gender, shiny: wild.creature.shiny }, shown: { me: state.me, wild: state.wild, log: [], ball: null } });
    skipping = false;
    await keep(battle);
    await play(state.steps, state);
    showFinal(state);
  } catch (e) {
    showError(e, "Couldn't start the battle");
  } finally {
    useBattle.setState({ busy: false });
  }
}

/** Runs one of your choices, saves, and settles the battle when it ended. */
export async function act(choice: (b: WildBattle) => unknown) {
  const { battle, busy } = useBattle.getState();
  if (!battle || busy) return;
  useBattle.setState({ busy: true });
  skipping = false;
  try {
    const before = battle.state().steps.length;
    choice(battle);
    const state = battle.state();
    useBattle.setState({ state });
    const saving = Promise.all([saveTurn(battle), keep(battle)]);
    await play(state.steps.slice(before), state);
    showFinal(state);
    await saving;
    const phase = battle.phase;
    if (ended(phase)) await settle(battle);
  } catch (e) {
    showError(e, "Battle");
  } finally {
    useBattle.setState({ busy: false });
  }
}

async function saveTurn(battle: WildBattle) {
  const out = battle.outcome();
  const owned = await listOwned();
  for (const t of out.team) {
    const c = owned.find((o) => o.id === t.id);
    if (c) await updateOwned({ ...c, hp: t.hp, status: t.status, moves: t.moves });
  }
  await saveCurrentWild(out.wild);
  await refresh();
}

async function settle(battle: WildBattle) {
  const out = battle.outcome();
  const phase = out.phase;
  const wild = useEncounters.getState().current;
  const after: string[] = [];
  const say = async (line: string) => {
    after.push(line);
    useBattle.setState({ after: [...after] });
    await wait(PACE.text);
  };
  try {
    if ((phase === "won" || phase === "caught") && wild) {
      const dex = currentDex();
      const wildFighter = await fighterOf(dex, wild.creature);
      if (phase === "caught") {
        // The ball it was caught with (one kind so far); a wild one saved before friendship existed gets it filled in later.
        const caught: OwnedCreature = { ...wild.creature, hp: out.wild.hp, status: out.wild.status, ball: DEFAULT_BALL, formId: wild.creature.formId ?? null, trainer: useCreatures.getState().trainer, caughtAt: new Date().toISOString(), origin: "wild" };
        const at = await addOwned(caught);
        await say(at.place === "team" ? `${battle.state().wild.name} joined your team!` : `${battle.state().wild.name} was sent to the PC.`);
      }
      await reward(dex, wildFighter.pokemon, wild.creature.level, out.participants, say);
    }
    if (phase === "lost") await say("Your team has fainted. It heals over time, and fully when the next creatures arrive.");
  } finally {
    await endEncounter(phase === "won" || phase === "caught" ? "up" : phase === "ran" ? "reset" : "keep");
    // The player list's counters, then your row in it (players.ts).
    await countBattle({ won: phase === "won" || phase === "caught", caught: phase === "caught" }).catch((e: unknown) => console.warn("Couldn't count the battle", e));
    void syncPlayer().catch((e: unknown) => console.warn("Couldn't upload your Creatures stats", e));
    await refresh();
    useBattle.setState({ finished: true });
  }
}

/**
 * Experience (split) and effort (in full) for the creatures that fought and
 * are still standing; then levels, moves and evolutions. No Exp. Share.
 */
async function reward(dex: Dex, defeated: Pokemon, defeatedLevel: number, participants: string[], say: (line: string) => Promise<void>) {
  const team = (await listOwned()).filter((c) => c.at.place === "team" && c.hp > 0 && participants.includes(c.id));
  for (const c of team) {
    const f = await fighterOf(dex, c);
    const name = c.nickname || f.species.names.find((n) => n.language.name === "en")?.name || f.species.name;
    // From another trainer (traded): 1.5×, and the games say it's boosted.
    const outsider = isOutsider(c, useCreatures.getState().trainer?.id);
    const gained = xpGained({ baseExperience: defeated.base_experience ?? 0, defeatedLevel, level: c.level, splitBetween: team.length, outsider });
    const next: PlacedCreature = { ...c, evs: addEffort(c.evs, defeated) };
    if (gained > 0) {
      next.xp = c.xp + gained;
      await say(`${name} gained ${outsider ? "a boosted " : ""}${gained} Exp. Points!`);
    }
    await grow(dex, next, f, name, say);
  }
}

/** A move's PP, through the creature's own link to it (static hosting only serves moves by id). */
async function moveOf(dex: Dex, pokemon: Pokemon, name: string): Promise<KnownMove> {
  const ref = pokemon.moves.find((m) => m.move.name === name)?.move;
  const move = ref ? await dex.follow("move", ref).catch(() => null) : null;
  const pp = move?.pp ?? 10;
  return { name, pp, maxPp: pp };
}

const label = (name: string) => name.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

/** Learns a move like the games: straight away with room, else asks which one to forget. */
async function learn(dex: Dex, pokemon: Pokemon, c: OwnedCreature, move: string, name: string, say: (line: string) => Promise<void>): Promise<KnownMove[]> {
  const known = await moveOf(dex, pokemon, move);
  if (c.moves.length < MAX_MOVES) {
    await say(`${name} learned ${label(move)}!`);
    return [...c.moves, known];
  }
  // Outside a battle (the dev level-up) there's no battle card to ask on: it doesn't learn it.
  if (!useBattle.getState().battle) return c.moves;
  // The games' way: the battle card asks, then shows the moves to pick one to forget.
  const forget = await new Promise<string | null>((resolve) =>
    useBattle.setState({
      learning: {
        name,
        moves: c.moves,
        move: known,
        resolve: (choice) => {
          useBattle.setState({ learning: null });
          resolve(choice);
        },
      },
    }),
  );
  if (!forget) {
    await say(`${name} did not learn ${label(move)}.`);
    return c.moves;
  }
  await say("1, 2, and… … … Poof!");
  await say(`${name} forgot how to use ${label(forget)}.`);
  await say("And…");
  await say(`${name} learned ${label(move)}!`);
  return c.moves.map((m) => (m.name === forget ? known : m));
}

async function grow(dex: Dex, c: PlacedCreature, f: Fighter, name: string, say: (line: string) => Promise<void>) {
  const growth = await dex.follow("growth-rate", f.species.growth_rate);
  const before = c.level;
  const level = Math.max(before, levelForXp(growth, c.xp));
  const oldMax = statsOf(f.pokemon, { ...c, level: before }, f.nature).hp;
  c.level = level;
  // HP goes up by what the maximum went up (the games' way).
  c.hp = Math.max(0, c.hp + statsOf(f.pokemon, c, f.nature).hp - oldMax);
  if (level > before) {
    await say(`${name} grew to Lv. ${level}!`);
    for (const move of movesLearnedBetween(f.pokemon, before, level, c.moves.map((m) => m.name))) c.moves = await learn(dex, f.pokemon, c, move, name, say);
    const chain = f.species.evolution_chain ? await dex.follow("evolution-chain", f.species.evolution_chain).catch(() => null) : null;
    // Through the creature's own move links: static APIs can't be read by name.
    const links = c.moves.map((m) => f.pokemon.moves.find((x) => x.move.name === m.name)?.move);
    const moveTypes = await Promise.all(links.map((l) => (l ? dex.follow("move", l).then((x) => x.type.name).catch(() => "") : "")));
    const into = chain
      ? evolutionAt(chain.chain, f.species.name, { level, gender: c.gender, friendship: c.friendship, moves: c.moves.map((m) => m.name), moveTypes, hour: new Date().getHours() })
      : null;
    if (into) await evolve(dex, c, f, into, name, say);
  }
  await updateOwned(c);
}

async function evolve(dex: Dex, c: PlacedCreature, f: Fighter, into: { name: string; url: string }, name: string, say: (line: string) => Promise<void>) {
  const species: Species = await dex.follow("pokemon-species", into);
  const newName = species.names.find((n) => n.language.name === "en")?.name ?? species.name;
  const variety = species.varieties.find((v) => v.is_default) ?? species.varieties[0];
  if (!variety) return;
  const pokemon = await dex.follow("pokemon", variety.pokemon);
  // The games' evolution screen: it says what happens itself (evolved or stopped), so nothing goes in the battle's log.
  const go = await new Promise<boolean>((resolve) =>
    useBattle.setState({
      evolving: {
        name,
        newName,
        from: spriteOf(c.shiny, creatureSprites(f.pokemon.sprites, c.gender)) ?? null,
        to: spriteOf(c.shiny, creatureSprites(pokemon.sprites, c.gender)) ?? null,
        resolve: (evolved) => {
          useBattle.setState({ evolving: null });
          resolve(evolved);
        },
      },
    }),
  );
  if (!go) return;
  const oldMax = statsOf(f.pokemon, c, f.nature).hp;
  // The same ability slot as before, like the games.
  // In the hidden slot: the new species' hidden ability (even when the old one had none).
  const slot = c.hiddenAbility ? null : f.pokemon.abilities.find((a) => a.ability?.name === c.ability && !a.is_hidden)?.slot;
  const ability =
    (c.hiddenAbility ? pokemon.abilities.find((a) => a.is_hidden && a.ability)?.ability?.name : pokemon.abilities.find((a) => a.slot === slot && a.ability)?.ability?.name) ??
    pokemon.abilities.find((a) => !a.is_hidden && a.ability)?.ability?.name ??
    c.ability;
  c.speciesId = species.id;
  c.pokemonId = pokemon.id;
  c.formId = null;
  c.ability = ability;
  c.hp = Math.max(0, c.hp + statsOf(pokemon, c, f.nature).hp - oldMax);
  const shown = c.nickname || newName;
  for (const move of movesOnEvolving(pokemon, c.level, c.moves.map((m) => m.name))) c.moves = await learn(dex, pokemon, c, move, shown, say);
}

/**
 * After a trade: the creature that arrived evolves if its species does by trading (for anyone, or
 * for `partner`, the species it was traded for), with the games' evolution screen. Returns whether it did.
 */
export async function evolveTraded(id: string, partner: string | null, say: (line: string) => Promise<void>): Promise<boolean> {
  const c = (await listOwned()).find((x) => x.id === id);
  if (!c) return false;
  const dex = currentDex();
  const f = await fighterOf(dex, c);
  const chain = f.species.evolution_chain ? await dex.follow("evolution-chain", f.species.evolution_chain).catch(() => null) : null;
  const into = chain ? tradeEvolution(chain.chain, f.species.name, partner) : null;
  if (!into) return false;
  const before = c.speciesId;
  const name = c.nickname || f.species.names.find((n) => n.language.name === "en")?.name || f.species.name;
  await evolve(dex, c, f, into, name, say);
  await updateOwned(c);
  await queryClient.invalidateQueries({ queryKey: SAVE_KEY });
  return c.speciesId !== before;
}

/**
 * Dev builds only (a button in the creature's panel, to try evolving): one level up, with what comes
 * with it (moves with room for them, an evolution with its screen). Not while a battle runs.
 */
export async function levelUpForTesting(id: string) {
  if (useBattle.getState().battle || useBattle.getState().evolving) return;
  const c = (await listOwned()).find((x) => x.id === id);
  if (!c) return;
  try {
    const dex = currentDex();
    const f = await fighterOf(dex, c);
    const growth = await dex.follow("growth-rate", f.species.growth_rate);
    if (c.level >= MAX_LEVEL) return;
    const name = c.nickname || f.species.names.find((n) => n.language.name === "en")?.name || f.species.name;
    await grow(dex, { ...c, xp: Math.max(c.xp, xpForLevel(growth, c.level + 1)) }, f, name, async (line) => console.info(`[creatures] ${line}`));
  } catch (e) {
    showError(e, "Couldn't level it up");
  } finally {
    await queryClient.invalidateQueries({ queryKey: SAVE_KEY });
  }
}

/** Closes a finished battle. */
export function closeBattle() {
  if (!useBattle.getState().finished) return;
  useBattle.setState({ battle: null, state: null, after: [], finished: false, wild: null, shown: null });
}

/** A battle is going on (healing waits for it). */
export const inBattle = () => !!useBattle.getState().battle && !useBattle.getState().finished;
