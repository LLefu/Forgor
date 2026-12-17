import { create } from "zustand";
import { timeOfDay } from "./game/time";
import { DEFAULT_BALL, TEAM_SIZE, addOwned, listOwned, setMoves, setAbility, setFriendship, setHeldItem, setTally, updateOwned, type PlacedCreature } from "@/data/creatures";
import { showError } from "@/components/Toasts";
import { queryClient } from "@/app/queries";
import type { Dex } from "./dex/client";
import type { Nature, Pokemon, Species } from "./dex/format";
import type { BallChoice, BattleState, DuelDefeat, Fighter, ItemChoice, SavedBattle, Side, WildBattle } from "./battle/engine";
import type { AnimStep, Step } from "./battle/log";
import { applyField, emptyField, type FieldState } from "./battle/field";
import { addEffort, movesLearnedBetween, movesOnEvolving, xpGained } from "./game/battleRules";
import { battleEvolution, evolutionAt, itemEvolution, rollOf, shedSpecies, tradeEvolution, type EvolveCheck } from "./game/evolution";
import { addBattle, type BattleTally } from "./game/tally";
import { formTarget, makeCreature } from "./game/create";
import { currentRegionIds } from "./regionState";
import { isOutsider } from "./game/trade";
import { AMULET_COIN, EXP_SHARE, FRIEND_BALL_FRIENDSHIP, LUCKY_EGG, applyUse, coinsForWin, holdable, isEvolutionItem, itemName, itemUseOf, priceOf, valuableCoins } from "./game/items";
import { addCoins, addItem, countOf, idOf, loadBag, spendCoins, takeItem, useBag } from "./bag";
import { useCollection } from "./collection";
import { MAX_LEVEL, MAX_MOVES, baseStats, levelForXp, rememberedMoves, startingFriendship, statValue, statsOf, xpForLevel, type KnownMove, type OwnedCreature } from "./game/rules";
import { endEncounter, saveCurrentWild, useEncounters } from "./encounterState";
import { countBattle, syncPlayer } from "./players";
import { SAVE_KEY, creatureSprites, spriteOf } from "./shared";
import { PLUGIN, dexFor, loadCreatures, useCreatures } from "./state";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { NAME } from "./name";

/**
 * The battle going on (one at a time). After every turn your team's HP, PP
 * and status and the wild one's HP are written to the save, and the engine's
 * whole battle to plugin storage `battle`, so a restart picks it up exactly
 * where it was (`resumeBattle`, when the Crinkle page shows). When it ends: experience (split) and
 * effort for the crinkle that fought and still stand (no Exp. Share), new
 * levels, moves and evolutions, and a caught crinkle joins you.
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
  /** The wild crinkle's picture (kept after the encounter ends, while the battle's end shows). */
  wild: { pokemonId: number; formId: number | null; gender: OwnedCreature["gender"]; shiny: boolean } | null;
  /** What the page shows right now: the battle played back step by step, behind `state`. */
  shown: Shown | null;
  /** A crinkle with four moves wants to learn another: the battle card asks which to forget. */
  learning: LearnPrompt | null;
  /** The evolution screen (after a battle, or a level-up elsewhere), like the games'. */
  evolving: EvolvePrompt | null;
  /** An item the wild crinkle held, just found: the battle shows it with a little fanfare. */
  found: FoundItem | null;
}

export interface FoundItem {
  /** The item's number (for its picture) and the name shown. */
  id: number;
  label: string;
}

export interface EvolvePrompt {
  /** The crinkle's shown name, and the species it becomes. */
  name: string;
  newName: string;
  from: string | null;
  to: string | null;
  /** True = it evolved, false = stopped. Called once the screen is closed. */
  resolve: (evolved: boolean) => void;
}

export interface LearnPrompt {
  /** The crinkle's shown name. */
  name: string;
  moves: KnownMove[];
  move: KnownMove;
  /** Its picture, for the screen outside battles (`LearnLayer`). */
  sprite?: string | null;
  /** The move to forget, or null to give up on the new one. */
  resolve: (forget: string | null) => void;
}

export type BallShown = { phase: "throw" | "shake" | "caught" | "free"; shakes: number };
export interface Shown {
  me: Side;
  wild: Side;
  log: string[];
  ball: BallShown | null;
  /** Weather, terrain, screens, hazards, a substitute, as far as the playback has got (battle/field.ts). */
  field?: FieldState;
}

export const emptyBattle = (): BattleUi => ({ battle: null, state: null, busy: false, after: [], finished: false, wild: null, shown: null, learning: null, evolving: null, found: null });
export const useBattle = create<BattleUi>(emptyBattle);
/** The battle screen's store: the wild battle's (`useBattle`), or a duel's (duelState.ts) of the same shape. */
export type BattleStore = typeof useBattle;

/**
 * How long each moment shows (ms), like the games' text speed. e2e tests set
 * localStorage `forgor.creatures.fast` to play battles without waiting.
 */
const PACE = { text: 900, beforeAnim: 350, hp: 650, switchIn: 400, throw: 800, shake: 950, caught: 700, free: 500 };
export const fast = () => {
  try {
    return localStorage.getItem("forgor.creatures.fast") === "1";
  } catch {
    return false;
  }
};
let skipping = false;

/**
 * Plays a move's or status's animation on the battle screen that's showing (BattleView registers
 * itself: battle/anims/play.ts). Resolves when it's over; `stop` ends it at once.
 */
export type AnimPlayer = (step: AnimStep) => { done: Promise<void>; stop: () => void };
let animPlayer: AnimPlayer | null = null;
let playing: { stop: () => void } | null = null;
/** The battle screen hands over its player when it mounts (null when it goes). */
export function setAnimPlayer(player: AnimPlayer | null) {
  animPlayer = player;
}
/** A battle screen that goes takes its player along (only its own: another may have taken over). */
/** The player the battle screen registered (e2e and checks play steps through it). */
export const currentAnimPlayer = () => animPlayer;
export function dropAnimPlayer(player: AnimPlayer) {
  if (animPlayer === player) animPlayer = null;
  playing?.stop();
}
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Plays the rest of what's showing at once (a click on the battle). */
export function skipAhead(store: BattleStore = useBattle) {
  if (!store.getState().busy) return;
  skipping = true;
  playing?.stop();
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
      // The ball flies while its line shows; a move's animation plays once its line has shown a moment.
      const next = steps[i + 1];
      if (next && "anim" in next) await wait(PACE.beforeAnim);
      else if (!(next && "ball" in next && next.ball === "throw")) await wait(PACE.text);
    } else if ("field" in step) {
      useBattle.setState({ shown: { ...shown, field: applyField(shown.field ?? emptyField(), step.field) } });
    } else if ("anim" in step) {
      if (fast() || skipping || reducedMotion() || !animPlayer) continue;
      const run = animPlayer(step.anim);
      playing = run;
      await run.done;
      if (playing === run) playing = null;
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
  store.setState((x) => ({ shown: { me: state.me, wild: state.wild, log: state.log, ball: x.shown?.ball?.phase === "caught" ? x.shown.ball : null, field: state.field } }));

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

/**
 * Base HP by species + variety, per Dex: the minute tick asks for every crinkle you own, and HP only
 * needs the base stat (no nature changes HP: `natureMultiplier`), so it doesn't keep the whole
 * crinkle and every nature loaded. The first ask reads the species and the variety like `fighterOf`
 * (so it fails the same way); a failure isn't kept.
 */
const baseHps = new WeakMap<Dex, Map<string, Promise<number>>>();
function baseHpOf(dex: Dex, c: Pick<OwnedCreature, "speciesId" | "pokemonId">): Promise<number> {
  let known = baseHps.get(dex);
  if (!known) baseHps.set(dex, (known = new Map()));
  const key = `${c.speciesId}:${c.pokemonId}`;
  let found = known.get(key);
  if (!found) {
    found = Promise.all([dex.get("pokemon-species", c.speciesId), dex.get("pokemon", c.pokemonId)]).then(([, pokemon]) => baseStats(pokemon).hp);
    known.set(key, found);
    found.catch(() => known.delete(key));
  }
  return found;
}

/** Its full HP: the same as `statsOf(pokemon, c, nature).hp`. */
export async function maxHpOf(dex: Dex, c: OwnedCreature): Promise<number> {
  return statValue("hp", await baseHpOf(dex, c), c.ivs.hp, c.evs.hp, c.level);
}

const currentDex = () => dexFor(useCreatures.getState().api);
const refresh = () => queryClient.invalidateQueries({ queryKey: SAVE_KEY });

export const ended = (phase: string) => phase === "won" || phase === "lost" || phase === "ran" || phase === "caught" || phase === "over";
const keep = (battle: WildBattle | null) => setPluginValue(PLUGIN, "battle", battle && !ended(battle.phase) ? battle.save() : null);

/** Picks up a battle saved before a restart, if it's still about the wild crinkle in the grass. */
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
      useBattle.setState({ battle, state, after: [], finished: false, wild: { pokemonId: saved.wild.pokemonId, formId: saved.wild.formId ?? null, gender: saved.wild.gender, shiny: saved.wild.shiny }, shown: { me: state.me, wild: state.wild, log: state.log, ball: null, field: state.field } });
    } catch (e) {
      console.warn("[crinkle] couldn't pick the battle up again:", e);
      await setPluginValue(PLUGIN, "battle", null);
    }
  })().finally(() => {
    resuming = null;
  });
  return resuming;
}

/** Starts the battle with the wild crinkle in the grass (the Fight button). */
export async function startBattle() {
  if (useBattle.getState().battle || useBattle.getState().busy) return;
  const wild = useEncounters.getState().current;
  if (!wild) return;
  useBattle.setState({ busy: true, after: [], finished: false, found: null });
  try {
    await loadCreatures();
    const dex = currentDex();
    const owned = await listOwned();
    // Eggs stay out of battles.
    const team = owned.filter((c) => c.at.place === "team" && !c.egg);
    const { WildBattle } = await import("./battle/engine");
    const battle = new WildBattle({
      team: await Promise.all(team.map((c) => fighterOf(dex, c))),
      wild: await fighterOf(dex, wild.creature),
      caughtKinds: new Set(owned.map((c) => c.speciesId)).size,
      caughtSpecies: [...new Set([...owned.map((c) => c.speciesId), ...useCollection.getState().caught])],
    });
    const state = battle.state();
    useBattle.setState({ battle, state, wild: { pokemonId: wild.creature.pokemonId, formId: wild.creature.formId ?? null, gender: wild.creature.gender, shiny: wild.creature.shiny }, shown: { me: state.me, wild: state.wild, log: [], ball: null, field: state.field } });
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

/**
 * Runs one of your choices, saves, and settles the battle when it ended. `spend` = the item it uses
 * up (a ball thrown, medicine used): only taken from the bag when the choice went through.
 */
export async function act(choice: (b: WildBattle) => unknown, spend?: string) {
  const { battle, busy } = useBattle.getState();
  if (!battle || busy) return;
  useBattle.setState({ busy: true });
  skipping = false;
  try {
    if (spend) {
      await loadBag();
      if (countOf(spend) < 1) throw new Error("You don't have any left.");
    }
    const before = battle.state().steps.length;
    choice(battle);
    if (spend) await takeItem(spend);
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

/** Throws a ball from the bag. */
export const throwBallFromBag = (ball: BallChoice) => act((b) => b.throwBall(ball), ball.name);
/** Uses medicine from the bag on a crinkle in the battle (`move` = a move's index for one-move PP items). */
export const itemInBattle = (item: ItemChoice, id: string, move?: number) => act((b) => b.useItem(item, id, move), item.name);

async function saveTurn(battle: WildBattle) {
  const out = battle.outcome();
  const owned = await listOwned();
  for (const t of out.team) {
    const c = owned.find((o) => o.id === t.id);
    if (c) await updateOwned({ ...c, hp: t.hp, status: t.status, moves: t.moves });
    // A berry eaten or a sash used is gone for good.
    if (c && (c.heldItem ?? null) !== t.heldItem) await setHeldItem(c.id, t.heldItem);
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
      const wildName = battle.state().wild.name;
      if (phase === "caught") {
        // In the ball it was caught with. The item it held goes in your bag (below), not with it.
        const ball = out.ball ?? DEFAULT_BALL;
        const caught: OwnedCreature = { ...wild.creature, hp: out.wild.hp, status: out.wild.status, ball, heldItem: null, formId: wild.creature.formId ?? null, trainer: useCreatures.getState().trainer, caughtAt: new Date().toISOString(), origin: "wild" };
        // A Heal Ball heals it fully; a Friend Ball makes it friendly at once.
        if (ball === "heal-ball") Object.assign(caught, { hp: await maxHpOf(dex, caught), status: null });
        if (ball === "friend-ball") caught.friendship = Math.max(caught.friendship, FRIEND_BALL_FRIENDSHIP);
        const at = await addOwned(caught);
        if (ball === "friend-ball") await setFriendship(caught.id, caught.friendship);
        await say(at.place === "team" ? `${wildName} joined your team!` : `${wildName} was sent to the PC.`);
      }
      // What it held (unless it used it up in the battle): yours, with a little fanfare.
      await dropItem(dex, wildFighter.pokemon, out.wild.heldItem, phase === "caught" ? `${wildName} was holding` : `The wild ${wildName} dropped`, say);
      // An Amulet Coin held by a crinkle that fought doubles them.
      const fought = (await listOwned()).filter((c) => out.participants.includes(c.id));
      const amulet = fought.some((c) => c.heldItem === AMULET_COIN);
      const coins = coinsForWin(wild.creature.level) * (amulet ? 2 : 1);
      await addCoins(coins);
      await say(`You got ${amulet ? "double the " : ""}${coins} coins!`);
      await countTally(out.tally);
      await reward(dex, wildFighter.pokemon, wild.creature.level, out.participants, say);
      await afterBattle(dex, out.tally, say);
    } else {
      await countTally(out.tally);
      if (phase === "ran") await afterBattle(currentDex(), out.tally, say);
    }
    if (phase === "lost") await say(`Your team has fainted. It heals over time, and fully when the next ${NAME} arrive.`);
  } finally {
    await endEncounter(phase === "won" || phase === "caught" ? "up" : phase === "ran" ? "reset" : "keep");
    // The player list's counters, then your row in it (players.ts).
    await countBattle({ won: phase === "won" || phase === "caught", caught: phase === "caught" }).catch((e: unknown) => console.warn("Couldn't count the battle", e));
    void syncPlayer().catch((e: unknown) => console.warn("Couldn't upload your Crinkle stats", e));
    await refresh();
    useBattle.setState({ finished: true });
  }
}

/** The item a beaten or caught wild crinkle held goes in the bag; the battle shows it found (the tada). */
async function dropItem(dex: Dex, pokemon: Pokemon, name: string | null | undefined, lead: string, say: (line: string) => Promise<void>) {
  if (!name) return;
  const link = pokemon.held_items.find((h) => h.item.name === name)?.item;
  const item = link ? await dex.follow("item", link).catch(() => null) : null;
  if (!item) return;
  const label = itemName(item);
  useBattle.setState({ found: { id: item.id, label } });
  await say(`${lead} ${/^[aeiou]/i.test(label) ? "an" : "a"} ${label}!`);
  // Valuables (only for selling in the games), and anything this game can't use or hold, become coins.
  const worth = valuableCoins(item) ?? (holdable(item) || itemUseOf(item) || isEvolutionItem(item) ? null : Math.max(10, Math.round(priceOf(item) / 20)));
  if (worth !== null) {
    await addCoins(worth);
    await say(`It's worth ${worth.toLocaleString("en-US")} coins!`);
    return;
  }
  await addItem(item.name, item.id);
  await say(`You put the ${label} in your Bag.`);
}

/**
 * Experience (split) and effort (in full) for the crinkle that fought and
 * are still standing; then levels, moves and evolutions. No Exp. Share.
 */
async function reward(dex: Dex, defeated: Pokemon, defeatedLevel: number, participants: string[], say: (line: string) => Promise<void>) {
  const standing = (await listOwned()).filter((c) => c.at.place === "team" && !c.egg && c.hp > 0);
  const team = standing.filter((c) => participants.includes(c.id));
  // A held Exp. Share: half of what it would get had it fought alone, without fighting (no effort values).
  const sharing = standing.filter((c) => !participants.includes(c.id) && c.heldItem === EXP_SHARE);
  for (const c of [...team, ...sharing]) {
    const fought = team.includes(c);
    const f = await fighterOf(dex, c);
    const name = c.nickname || f.species.names.find((n) => n.language.name === "en")?.name || f.species.name;
    // From another trainer (traded): 1.5×, and the games say it's boosted.
    const outsider = isOutsider(c, useCreatures.getState().trainer?.id);
    const base = xpGained({ baseExperience: defeated.base_experience ?? 0, defeatedLevel, level: c.level, splitBetween: fought ? team.length : 1, outsider });
    // A Lucky Egg: ×1.5.
    const gained = Math.floor((fought ? base : base / 2) * (c.heldItem === LUCKY_EGG ? 1.5 : 1));
    const next: PlacedCreature = fought ? { ...c, evs: addEffort(c.evs, defeated) } : { ...c };
    if (gained > 0) {
      next.xp = c.xp + gained;
      await say(`${name} gained ${outsider || c.heldItem === LUCKY_EGG ? "a boosted " : ""}${gained} Exp. Points${fought ? "" : " from the Exp. Share"}!`);
    }
    await grow(dex, next, f, name, say, { inBattle: true });
  }
}

/** A battle's counts added to each crinkle's tally (game/tally.ts), before the rewards: a level-up may need them. */
async function countTally(tally: Record<string, BattleTally> | undefined) {
  if (!tally) return;
  const owned = await listOwned();
  for (const [id, t] of Object.entries(tally)) {
    const c = owned.find((x) => x.id === id);
    if (c) await setTally(id, addBattle(c.tally, t));
  }
}

/** Evolutions that happen right after a battle (three critical hits in it, enough damage taken), for those still standing. */
async function afterBattle(dex: Dex, tally: Record<string, BattleTally> | undefined, say: (line: string) => Promise<void>) {
  if (!tally) return;
  for (const c of await listOwned()) {
    const t = tally[c.id];
    if (!t || c.egg || c.hp <= 0 || c.at.place !== "team" || c.heldItem === "everstone") continue;
    const f = await fighterOf(dex, c);
    const chain = f.species.evolution_chain ? await dex.follow("evolution-chain", f.species.evolution_chain).catch(() => null) : null;
    const into = chain ? battleEvolution(chain.chain, f.species.name, await evolveCheck(dex, c, f), t.crits) : null;
    if (!into) continue;
    const name = shownName(c, f);
    if (await evolve(dex, c, f, into, name, say)) await updateOwned(c);
  }
}

/** Everything an evolution may look at for this crinkle now (game/evolution.ts). */
async function evolveCheck(dex: Dex, c: OwnedCreature, f: Fighter, extra: Partial<EvolveCheck> = {}): Promise<EvolveCheck> {
  // Through the crinkle's own move links: static APIs can't be read by name.
  const links = c.moves.map((m) => f.pokemon.moves.find((x) => x.move.name === m.name)?.move);
  const [moveTypes, form, team, regions] = await Promise.all([
    Promise.all(links.map((l) => (l ? dex.follow("move", l).then((x) => x.type.name).catch(() => "") : ""))),
    c.formId ? dex.get("pokemon-form", c.formId).catch(() => null) : null,
    listOwned(),
    currentRegionIds().catch(() => []),
  ]);
  const others = team.filter((x) => x.at.place === "team" && !x.egg && x.id !== c.id);
  const party = await Promise.all(others.map((x) => dex.get("pokemon", x.pokemonId).catch(() => null)));
  const stats = statsOf(f.pokemon, c, f.nature);
  await loadBag();
  const variety = (f.species.varieties.find((v) => v.is_default) ?? f.species.varieties[0])?.pokemon.name;
  return {
    level: c.level,
    gender: c.gender,
    friendship: c.friendship,
    moves: c.moves.map((m) => m.name),
    moveTypes,
    time: timeOfDay(),
    at: new Date(),
    held: c.heldItem,
    form: { names: [f.pokemon.name, form?.name ?? f.pokemon.forms[0]?.name ?? f.pokemon.name], isDefault: !variety || variety === f.pokemon.name },
    regions,
    party: { species: party.flatMap((p) => (p ? [p.species.name] : [])), types: party.flatMap((p) => p?.types.map((t) => t.type.name) ?? []) },
    stats: { attack: stats.attack, defense: stats.defense },
    tally: c.tally ?? null,
    coins: useBag.getState().coins,
    roll: rollOf(c.id),
    nature: c.nature,
    ...extra,
  };
}

/**
 * The shed evolution: when it evolves by levelling up and its line has a crinkle that comes "from
 * the shell" (trigger `shed`), that one appears too, if the team has room and the Bag a Poké Ball
 * (used up). It copies the evolving crinkle as it was: level, experience, nature, IVs, EVs, moves.
 */
async function shed(dex: Dex, before: OwnedCreature, into: { name: string; url: string }, say: (line: string) => Promise<void>) {
  const team = (await listOwned()).filter((c) => c.at.place === "team");
  await loadBag();
  if (team.length >= TEAM_SIZE || countOf("poke-ball") < 1) return;
  const species = await dex.follow("pokemon-species", into).catch(() => null);
  if (!species) return;
  const made = await makeCreature(dex, species.id, before.level, "wild");
  const pokemon = await dex.get("pokemon", made.pokemonId);
  const nature = (await naturesOf(dex)).find((n) => n.name === before.nature) ?? null;
  const copy: OwnedCreature = {
    ...made,
    xp: before.xp,
    nature: before.nature,
    ivs: before.ivs,
    evs: before.evs,
    moves: before.moves.map((m) => ({ ...m, pp: m.maxPp })),
    knownMoves: before.knownMoves ?? null,
    shiny: before.shiny,
    size: before.size,
    ball: DEFAULT_BALL,
    trainer: before.trainer,
    friendship: startingFriendship(species),
    heldItem: null,
    tally: null,
    caughtAt: new Date().toISOString(),
  };
  copy.hp = statsOf(pokemon, copy, nature).hp;
  await takeItem("poke-ball");
  await addOwned(copy);
  await say(`A ${englishOf(species)} appeared from the shell, in a Poké Ball from your Bag!`);
}

const englishOf = (s: Species) => s.names.find((n) => n.language.name === "en")?.name ?? s.name;

/**
 * Experience from a duel (Dec 2026, the user's call; the games give none for link battles): each of
 * the other player's crinkle knocked out gives what a wild one of its kind and level would, split
 * between your crinkle that faced it, no effort values. Their level-ups count as a duel's
 * (`needs_multiplayer` evolutions) and a battle's. Changes the real save (the duel itself fought
 * with healed copies).
 */
export async function duelReward(defeated: DuelDefeat[], say: (line: string) => Promise<void>) {
  if (!defeated.length) return;
  const dex = currentDex();
  const me = useCreatures.getState().trainer?.id;
  const gained = new Map<string, number>();
  const owned = await listOwned();
  for (const d of defeated) {
    const foe = await dex.get("pokemon", d.pokemonId).catch(() => null);
    const by = d.by.map((id) => owned.find((c) => c.id === id && c.at.place === "team" && !c.egg)).filter((c): c is PlacedCreature => !!c);
    if (!foe || !by.length) continue;
    for (const c of by) {
      const xp = xpGained({ baseExperience: foe.base_experience ?? 0, defeatedLevel: d.level, level: c.level, splitBetween: by.length, outsider: isOutsider(c, me) });
      gained.set(c.id, (gained.get(c.id) ?? 0) + Math.floor(xp * (c.heldItem === LUCKY_EGG ? 1.5 : 1)));
    }
  }
  for (const [id, xp] of gained) {
    const c = (await listOwned()).find((x) => x.id === id);
    if (!c || xp <= 0) continue;
    const f = await fighterOf(dex, c);
    const name = shownName(c, f);
    await say(`${name} gained ${xp} Exp. Points!`);
    await grow(dex, { ...c, xp: c.xp + xp }, f, name, say, { inBattle: true, multiplayer: true });
  }
  await refresh();
}

/** A move's PP, through the crinkle's own link to it (static hosting only serves moves by id). */
async function moveOf(dex: Dex, pokemon: Pokemon, name: string): Promise<KnownMove> {
  const ref = pokemon.moves.find((m) => m.move.name === name)?.move;
  const move = ref ? await dex.follow("move", ref).catch(() => null) : null;
  const pp = move?.pp ?? 10;
  return { name, pp, maxPp: pp };
}

const label = (name: string) => name.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

/**
 * Learns a move like the games: straight away with room, else asks which one it replaces. Nothing is
 * forgotten (the user's rule): the replaced move, or the new one when it keeps its four, stays in
 * `knownMoves`, to swap back in from its summary. Returns its four moves; `c.knownMoves` is updated.
 */
async function learn(dex: Dex, pokemon: Pokemon, c: OwnedCreature, move: string, name: string, say: (line: string) => Promise<void>): Promise<KnownMove[]> {
  const known = await moveOf(dex, pokemon, move);
  c.knownMoves = [...new Set([...rememberedMoves(c, pokemon), move])];
  if (c.moves.length < MAX_MOVES) {
    await say(`${name} learned ${label(move)}!`);
    return [...c.moves, known];
  }
  // The games' way: the battle card asks (outside a battle, `LearnLayer` over the team and PC: a
  // Rare Candy, an evolution by an item or a trade), then shows the moves to pick the one it replaces.
  const replace = await new Promise<string | null>((resolve) =>
    useBattle.setState({
      learning: {
        name,
        moves: c.moves,
        move: known,
        sprite: spriteOf(c.shiny, creatureSprites(pokemon.sprites, c.gender)) ?? null,
        resolve: (choice) => {
          useBattle.setState({ learning: null });
          resolve(choice);
        },
      },
    }),
  );
  if (!replace) {
    await say(`${name} kept its four moves. It can switch to ${label(move)} from its summary.`);
    return c.moves;
  }
  await say(`${name} learned ${label(move)} in place of ${label(replace)}!`);
  return c.moves.map((m) => (m.name === replace ? known : m));
}

/**
 * Swaps one of its four moves (or an empty place, `at` = its count) for another it has known, from its
 * summary: never mid-battle, nor while a wild crinkle is out or a trade runs. The move comes in with
 * full PP (`move` from the API's entry).
 */
export async function swapMove(id: string, at: number, move: KnownMove) {
  if (inBattle()) throw new Error("Not during a battle.");
  const c = (await listOwned()).find((x) => x.id === id);
  if (!c || c.egg) throw new Error(`That ${NAME} isn't in your save any more.`);
  const dex = currentDex();
  const pokemon = await dex.get("pokemon", c.pokemonId);
  const known = rememberedMoves(c, pokemon);
  if (!known.includes(move.name)) throw new Error("It has never known that move.");
  if (c.moves.some((m) => m.name === move.name)) throw new Error("It knows that one already.");
  if (at < 0 || at > c.moves.length || at >= MAX_MOVES) throw new Error("That move place doesn't exist.");
  const moves = at === c.moves.length ? [...c.moves, move] : c.moves.map((m, i) => (i === at ? move : m));
  await setMoves(c.id, moves, known);
  await queryClient.invalidateQueries({ queryKey: SAVE_KEY });
}

async function grow(dex: Dex, c: PlacedCreature, f: Fighter, name: string, say: (line: string) => Promise<void>, how: Pick<EvolveCheck, "inBattle" | "multiplayer"> = {}) {
  const growth = await dex.follow("growth-rate", f.species.growth_rate);
  const before = c.level;
  const level = Math.max(before, levelForXp(growth, c.xp));
  const oldMax = statsOf(f.pokemon, { ...c, level: before }, f.nature).hp;
  // A crinkle from before the list of known moves: worked out at its old level, before it grows.
  c.knownMoves ??= rememberedMoves(c, f.pokemon);
  c.level = level;
  // HP goes up by what the maximum went up (the games' way).
  c.hp = Math.max(0, c.hp + statsOf(f.pokemon, c, f.nature).hp - oldMax);
  if (level > before) {
    await say(`${name} grew to Lv. ${level}!`);
    for (const move of movesLearnedBetween(f.pokemon, before, level, rememberedMoves(c, f.pokemon))) c.moves = await learn(dex, f.pokemon, c, move, name, say);
    const chain = f.species.evolution_chain ? await dex.follow("evolution-chain", f.species.evolution_chain).catch(() => null) : null;
    // An Everstone held keeps it from evolving.
    const into = chain && c.heldItem !== "everstone" ? evolutionAt(chain.chain, f.species.name, await evolveCheck(dex, c, f, how)) : null;
    const shell = { ...c, moves: [...c.moves] };
    if (into && (await evolve(dex, c, f, into, name, say))) {
      // An item it evolved by holding is used up, so are coins it evolved by.
      if (into.usedItem) {
        c.heldItem = null;
        await setHeldItem(c.id, null);
      }
      if (into.coins) await spendCoins(into.coins).catch(() => undefined);
      const extra = shedSpecies(chain!.chain, f.species.name);
      if (extra) await shed(dex, shell, extra, say);
    }
  }
  await updateOwned(c);
}

async function evolve(dex: Dex, c: OwnedCreature, f: Fighter, into: { name: string; url: string; form?: string | null }, name: string, say: (line: string) => Promise<void>): Promise<boolean> {
  c.knownMoves ??= rememberedMoves(c, f.pokemon);
  const species: Species = await dex.follow("pokemon-species", into);
  const newName = species.names.find((n) => n.language.name === "en")?.name ?? species.name;
  // The form the evolution names (a regional one, three segments…), else the species' default.
  const target = await formTarget(dex, species, into.form);
  if (!target) return false;
  const { pokemon } = target;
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
  if (!go) return false;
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
  c.formId = target.formId;
  c.ability = ability;
  c.hp = Math.max(0, c.hp + statsOf(pokemon, c, f.nature).hp - oldMax);
  const shown = c.nickname || newName;
  for (const move of movesOnEvolving(pokemon, c.level, c.moves.map((m) => m.name).concat(c.knownMoves ?? []))) c.moves = await learn(dex, pokemon, c, move, shown, say);
  return true;
}

/**
 * After a trade: the crinkle that arrived evolves if its species does by trading (for anyone, or
 * for `partner`, the species it was traded for), with the games' evolution screen. Returns whether it did.
 */
export async function evolveTraded(id: string, partner: string | null, say: (line: string) => Promise<void>): Promise<boolean> {
  const c = (await listOwned()).find((x) => x.id === id);
  // An egg doesn't evolve by trading (the games: it isn't a crinkle yet).
  if (!c || c.egg) return false;
  const dex = currentDex();
  const f = await fighterOf(dex, c);
  const chain = f.species.evolution_chain ? await dex.follow("evolution-chain", f.species.evolution_chain).catch(() => null) : null;
  const into = chain ? tradeEvolution(chain.chain, f.species.name, partner, c.heldItem, await evolveCheck(dex, c, f)) : null;
  if (!into) return false;
  const before = c.speciesId;
  const name = c.nickname || f.species.names.find((n) => n.language.name === "en")?.name || f.species.name;
  await evolve(dex, c, f, into, name, say);
  await updateOwned(c);
  // The item it evolved by holding is used up.
  if (into.usedItem && c.speciesId !== before) await setHeldItem(c.id, null);
  await queryClient.invalidateQueries({ queryKey: SAVE_KEY });
  return c.speciesId !== before;
}

const shownName = (c: OwnedCreature, f: Fighter) => c.nickname || f.species.names.find((n) => n.language.name === "en")?.name || f.species.name;

/**
 * Uses an item from the bag on one of your crinkle outside a battle: medicine, vitamins, a Rare
 * Candy (a level with what comes with it), or an evolution item (the evolution screen). Returns
 * what the games say; throws the reason when it has no effect (nothing is used up then).
 */
export async function applyItemOutside(item: { name: string; id: number }, creatureId: string, move?: number): Promise<string[]> {
  if (inBattle() || useBattle.getState().evolving || useBattle.getState().learning) throw new Error("Not now.");
  await loadBag();
  if (countOf(item.name) < 1) throw new Error("You don't have any left.");
  const c = (await listOwned()).find((x) => x.id === creatureId);
  if (!c) throw new Error(`That ${NAME} isn't in your save any more.`);
  if (c.egg) throw new Error("It won't have any effect on an Egg.");
  const dex = currentDex();
  const [it, f] = await Promise.all([dex.get("item", item.id), fighterOf(dex, c)]);
  const name = shownName(c, f);
  const lines: string[] = [];
  const say = async (line: string) => void lines.push(line);
  const use = itemUseOf(it);
  try {
    if (!use) {
      // An evolution item (a stone): it evolves now, if this item does that for it.
      const chain = f.species.evolution_chain ? await dex.follow("evolution-chain", f.species.evolution_chain).catch(() => null) : null;
      const into = chain ? itemEvolution(chain.chain, f.species.name, it.name, await evolveCheck(dex, c, f)) : null;
      if (!into) throw new Error("It won't have any effect.");
      const before = c.speciesId;
      await evolve(dex, c, f, into, name, say);
      if (c.speciesId === before) return [`${name} didn't evolve.`];
      await updateOwned(c);
      await takeItem(it.name);
      return [`${name} evolved!`, ...lines];
    }
    if (use.kind === "level") {
      if (c.level >= MAX_LEVEL) throw new Error("It won't have any effect.");
      const growth = await dex.follow("growth-rate", f.species.growth_rate);
      await takeItem(it.name);
      await grow(dex, { ...c, xp: Math.max(c.xp, xpForLevel(growth, c.level + 1)) }, f, name, say);
      return lines;
    }
    if (use.kind === "ability-patch") {
      // Gen IX's Ability Patch: to the hidden ability, or back to the first normal one.
      const hidden = f.pokemon.abilities.find((a) => a.is_hidden && a.ability)?.ability?.name;
      const normal = f.pokemon.abilities.filter((a) => !a.is_hidden && a.ability).sort((a, b) => a.slot - b.slot)[0]?.ability?.name;
      const to = c.hiddenAbility ? normal : hidden;
      if (!to || to === c.ability) throw new Error("It won't have any effect.");
      await setAbility(c.id, to, !c.hiddenAbility);
      await takeItem(it.name);
      return [`${name}'s ability became ${to.replace(/-/g, " ").replace(/\b\w/g, (x) => x.toUpperCase())}!`];
    }
    const done = applyUse(c, use, name, statsOf(f.pokemon, c, f.nature).hp, move);
    await updateOwned({ ...c, ...done.creature });
    await takeItem(it.name);
    return [done.text];
  } finally {
    await queryClient.invalidateQueries({ queryKey: SAVE_KEY });
  }
}

/** Gives one of your crinkle an item from the bag to hold; what it held before goes back in the bag. */
export async function giveItem(item: { name: string; id: number }, creatureId: string): Promise<string | null> {
  if (inBattle()) throw new Error("Not during a battle.");
  await loadBag();
  const c = (await listOwned()).find((x) => x.id === creatureId);
  if (!c) throw new Error(`That ${NAME} isn't in your save any more.`);
  if (c.egg) throw new Error("An Egg can't hold an item.");
  if (c.heldItem === item.name) throw new Error("It's holding one already.");
  await takeItem(item.name);
  const old = c.heldItem;
  if (old) await addItem(old, idOf(old) ?? (await itemIdByName(old)));
  await setHeldItem(c.id, item.name);
  await queryClient.invalidateQueries({ queryKey: SAVE_KEY });
  return old;
}

/** Takes the item a crinkle holds back into the bag. */
export async function takeHeldItem(creatureId: string) {
  if (inBattle()) throw new Error("Not during a battle.");
  await loadBag();
  const c = (await listOwned()).find((x) => x.id === creatureId);
  if (!c?.heldItem) return;
  await addItem(c.heldItem, idOf(c.heldItem) ?? (await itemIdByName(c.heldItem)));
  await setHeldItem(c.id, null);
  await queryClient.invalidateQueries({ queryKey: SAVE_KEY });
}

/** An item's number by its name: APIs like pokeapi.co answer names (static ones don't: then it can't go in the bag). */
async function itemIdByName(name: string): Promise<number> {
  const it = await currentDex().get("item", name).catch(() => null);
  if (!it) throw new Error("This API can't tell that item's number, so it can't go in the bag.");
  return it.id;
}

/** Closes a finished battle. */
export function closeBattle() {
  if (!useBattle.getState().finished) return;
  useBattle.setState({ battle: null, state: null, after: [], finished: false, wild: null, shown: null, found: null });
}

/** A battle is going on (healing waits for it). */
export const inBattle = () => !!useBattle.getState().battle && !useBattle.getState().finished;
