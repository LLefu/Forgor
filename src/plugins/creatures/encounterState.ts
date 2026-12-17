import { create } from "zustand";
import { useUI } from "@/app/store";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { MAX_FRIENDSHIP, fillFriendship, listOwned, setFriendship, setTally, updateOwned } from "@/data/creatures";
import { queryClient } from "@/app/queries";
import { presence } from "@/platform/presence";
import { showError } from "@/components/Toasts";
import { pluginView } from "../host";
import { MAX_TICK_GAP, MAX_WAITING, collectDrops, hiddenChance, type Schedule } from "./game/encounters";
import { FRIENDSHIP_EVERY, healStep } from "./game/battleRules";
import { SOOTHE_BELL } from "./game/items";
import { startingFriendship } from "./game/rules";
import { findWild, type WildEncounter } from "./game/wild";
import { addSteps } from "./game/tally";
import { currentWeek, regionsOf, weekPool } from "./regionState";
import { PLUGIN, dexFor, loadCreatures, useCreatures } from "./state";
import { SAVE_KEY } from "./shared";
import { checkDaycare, incubate } from "./daycare";
import { NAME } from "./name";

/**
 * The drops and the encounters waiting (plugin storage `encounters`). Checked in the main window
 * while the plugin is on (`start`), at start and once a minute, also in the background; see
 * game/encounters.ts for the rules. Waiting encounters are only counted; the crinkle is found when
 * one is opened (with your team and streak as they are then), and stays `current` until it is
 * dealt with.
 */

interface Saved extends Schedule {
  current: WildEncounter | null;
  /** Wild crinkle beaten or caught in a row (see `HIDDEN_STEPS`). */
  streak: number;
  /** A drop came during a battle: everyone is healed fully once it's over. */
  healDue: boolean;
}

export const useEncounters = create<
  Saved & {
    loaded: boolean;
    /** Looking for the crinkle of an opened encounter. */
    opening: boolean;
    /** Goes up when an encounter arrives: the grass shakes. */
    arrived: number;
  }
>(() => ({ loaded: false, checkedTo: null, waiting: 0, current: null, streak: 0, healDue: false, opening: false, arrived: 0 }));

const TICK = 60_000;

let loading: Promise<void> | null = null;
export function loadEncounters() {
  loading ??= getPluginValue<Partial<Saved> | null>(PLUGIN, "encounters", null).then((s) => {
    useEncounters.setState({
      loaded: true,
      // Saves from the hourly meter (`seconds`) have none: they start from now.
      checkedTo: typeof s?.checkedTo === "string" ? s.checkedTo : null,
      waiting: typeof s?.waiting === "number" && s.waiting >= 0 ? Math.min(MAX_WAITING, Math.floor(s.waiting)) : 0,
      current: s?.current && typeof s.current === "object" ? s.current : null,
      streak: typeof s?.streak === "number" && s.streak >= 0 ? Math.floor(s.streak) : 0,
      healDue: s?.healDue === true,
    });
  });
  return loading;
}

/** What was last written, so the minute tick doesn't write the same thing again. */
let lastSaved: string | null = null;

async function save({ onlyChanged = false } = {}) {
  const { checkedTo, waiting, current, streak, healDue } = useEncounters.getState();
  const value = { checkedTo, waiting, current, streak, healDue };
  const json = JSON.stringify(value);
  if (onlyChanged && json === lastSaved) return;
  await setPluginValue(PLUGIN, "encounters", value);
  lastSaved = json;
}

/** Hands out drops, heals and builds friendship: the plugin's `start` (main window). */
export function startEncounters(): () => void {
  let last = Date.now();
  let stopped = false;
  let queue = Promise.resolve();
  // One at a time; the time since the last count is for healing and friendship only.
  const count = async (elapsed: number) => {
    await loadEncounters();
    if (stopped) return;
    const before = useEncounters.getState();
    // Only once there's a team (a starter chosen): until then the schedule just moves along.
    const hasTeam = (await listOwned()).some((c) => c.at.place === "team" && !c.egg);
    const { schedule, drops } = collectDrops(before, new Date());
    useEncounters.setState(
      hasTeam
        ? { ...schedule, healDue: before.healDue || drops > 0, arrived: before.arrived + (schedule.waiting > before.waiting ? 1 : 0) }
        : { checkedTo: schedule.checkedTo },
    );
    if (useEncounters.getState().healDue) await healFully().catch((e: unknown) => console.warn("[crinkle] healing:", e));
    if (hasTeam) {
      const locked = (await presence().catch(() => null))?.locked === true;
      if (!locked && elapsed > 0 && elapsed <= MAX_TICK_GAP) {
        await heal(elapsed).catch((e: unknown) => console.warn("[crinkle] healing:", e));
        await befriend(elapsed).catch((e: unknown) => console.warn("[crinkle] friendship:", e));
        if (await incubate(elapsed).catch((e: unknown) => void console.warn("[crinkle] eggs:", e))) await queryClient.invalidateQueries({ queryKey: SAVE_KEY });
      }
    }
    // The daycare runs on the clock, locked or not.
    await checkDaycare().catch((e: unknown) => console.warn("[crinkle] daycare:", e));
    await save({ onlyChanged: true });
  };
  const run = (elapsed: number) => {
    queue = queue.then(() => count(elapsed)).catch((e: unknown) => console.warn("[crinkle] encounters:", e));
  };
  const timer = setInterval(() => {
    const now = Date.now();
    const elapsed = (now - last) / 1000;
    last = now;
    run(elapsed);
  }, TICK);
  // Drops that came while Forgor was closed arrive right away.
  run(0);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

/** A drop heals everyone fully (HP, PP, status), like a visit to a healing centre. Waits until a battle is over. */
export async function healFully() {
  const { inBattle, maxHpOf } = await import("./battleState");
  if (inBattle()) return;
  await loadCreatures();
  const dex = dexFor(useCreatures.getState().api);
  for (const c of await listOwned()) {
    if (c.egg) continue;
    const hp = await maxHpOf(dex, c);
    const moves = c.moves.map((m) => ({ ...m, pp: m.maxPp }));
    if (hp === c.hp && c.status === null && moves.every((m, i) => m.pp === c.moves[i].pp)) continue;
    await updateOwned({ ...c, hp, moves, status: null });
  }
  useEncounters.setState({ healDue: false });
  await queryClient.invalidateQueries({ queryKey: SAVE_KEY });
}

/**
 * Healing over running time (between drops, which heal fully): every
 * crinkle you own goes from nothing to full HP and PP in `HEAL_FULL`; its
 * status goes once its HP is full. Not during a battle.
 */
async function heal(elapsed: number) {
  const { inBattle, maxHpOf } = await import("./battleState");
  if (inBattle()) return;
  await loadCreatures();
  const dex = dexFor(useCreatures.getState().api);
  let changed = false;
  for (const c of await listOwned()) {
    if (c.egg) continue;
    const max = await maxHpOf(dex, c);
    const hp = healStep(max, c.hp, elapsed);
    const moves = c.moves.map((m) => ({ ...m, pp: healStep(m.maxPp, m.pp, elapsed) }));
    const status = hp >= max ? null : c.status;
    if (hp === c.hp && status === c.status && moves.every((m, i) => m.pp === c.moves[i].pp)) continue;
    await updateOwned({ ...c, hp, moves, status });
    changed = true;
  }
  if (changed) await queryClient.invalidateQueries({ queryKey: SAVE_KEY });
}

/**
 * Friendship over the same running time: the crinkle leading the team (slot 1) gains a point every
 * `FRIENDSHIP_EVERY` seconds on average (a chance per tick, so nothing needs counting), up to 255,
 * and takes steps (`SECONDS_PER_STEP`, game/tally.ts).
 * Crinkle saved before friendship existed first get their species' starting value.
 */
async function befriend(elapsed: number) {
  await loadCreatures();
  const dex = dexFor(useCreatures.getState().api);
  const filled = await fillFriendship(async (id) => startingFriendship(await dex.get("pokemon-species", id)));
  // The first hatched crinkle leads (an egg in front doesn't).
  const lead = (await listOwned()).find((c) => c.at.place === "team" && !c.egg);
  // A Soothe Bell makes it grow half again as fast.
  const pace = lead?.heldItem === SOOTHE_BELL ? 1.5 : 1;
  const gain = lead && lead.friendship < MAX_FRIENDSHIP && Math.random() < (elapsed * pace) / FRIENDSHIP_EVERY;
  if (lead && gain) await setFriendship(lead.id, lead.friendship + 1);
  // Steps (the games' walking, for evolutions that count them): running time in front of the team.
  if (lead) await setTally(lead.id, addSteps(lead.tally, elapsed));
  if (filled || gain) await queryClient.invalidateQueries({ queryKey: SAVE_KEY });
}

/** Opens the Crinkle page on the waiting encounter (finding its crinkle first when needed). */
export async function openEncounter() {
  useUI.getState().setView(pluginView(PLUGIN, "game"));
  await loadEncounters();
  const s = useEncounters.getState();
  if (s.current || s.opening || s.waiting <= 0) return;
  useEncounters.setState({ opening: true });
  try {
    await loadCreatures();
    const team = (await listOwned()).filter((c) => c.at.place === "team" && !c.egg);
    const dex = dexFor(useCreatures.getState().api);
    // The generation of the week: its species, its regions' forms, and the species only found there.
    const [week, regions] = await Promise.all([currentWeek(), regionsOf(dex)]);
    const pool = await weekPool(dex, week);
    const found = await findWild(dex, team.map((c) => c.level), undefined, { hiddenChance: hiddenChance(s.streak), pool, week: week?.regions ?? [], regions });
    useEncounters.setState((x) => ({ current: found, waiting: Math.max(0, x.waiting - 1) }));
    await save();
  } catch (e) {
    showError(e, `Couldn't find a wild ${NAME}`);
  } finally {
    useEncounters.setState({ opening: false });
  }
}

/** For testing: an encounter waits right away (the grass shakes). */
export async function spawnEncounter() {
  await loadEncounters();
  const s = useEncounters.getState();
  if (s.waiting >= MAX_WAITING) throw new Error(`${MAX_WAITING} encounters are already waiting.`);
  useEncounters.setState({ waiting: s.waiting + 1, arrived: s.arrived + 1 });
  await save();
}

/** Keeps the wild crinkle's HP and status from a battle's last turn (a restart picks up from there). */
export async function saveCurrentWild(state: { hp: number; status: string | null }) {
  const current = useEncounters.getState().current;
  if (!current) return;
  useEncounters.setState({ current: { ...current, creature: { ...current.creature, hp: state.hp, status: state.status } } });
  await save();
}

/**
 * The encounter is over. `streak`: "up" = beaten or caught, "reset" = let go or ran away,
 * "keep" = a lost battle (the user's rule: a loss doesn't break the streak, it just doesn't count).
 */
export async function endEncounter(streak: "up" | "reset" | "keep") {
  useEncounters.setState((s) => ({ current: null, streak: streak === "up" ? s.streak + 1 : streak === "reset" ? 0 : s.streak }));
  await save();
}

/**
 * A wild crinkle is out (shown, or being looked for): your team and PC stay as they are until it's
 * dealt with, or you could look at it first and then line up a hard counter.
 */
export const teamLocked = () => {
  const s = useEncounters.getState();
  return !!s.current || s.opening;
};
export const useTeamLocked = () => useEncounters((s) => !!s.current || s.opening);
