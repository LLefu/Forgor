import { create } from "zustand";
import { useUI } from "@/app/store";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { listOwned, updateOwned } from "@/data/creatures";
import { queryClient } from "@/app/queries";
import { presence } from "@/platform/presence";
import { showError } from "@/components/Toasts";
import { pluginView } from "../host";
import { MAX_TICK_GAP, MAX_WAITING, advance, type Meter } from "./game/encounters";
import { healStep } from "./game/battleRules";
import { findWild, type WildEncounter } from "./game/wild";
import { PLUGIN, dexFor, loadCreatures, useCreatures } from "./state";
import { SAVE_KEY } from "./shared";

/**
 * The encounter meter and the encounters waiting (plugin storage `encounters`).
 * Runs in the main window while the plugin is on (`start`), in the background
 * too; counts once a minute, see game/encounters.ts for the rules. Waiting
 * encounters are only counted; the creature is found when one is opened (with
 * your team as it is then), and stays `current` until it is dealt with.
 */

interface Saved extends Meter {
  current: WildEncounter | null;
}

export const useEncounters = create<
  Saved & {
    loaded: boolean;
    /** Looking for the creature of an opened encounter. */
    opening: boolean;
    /** Goes up when an encounter arrives: the grass shakes. */
    arrived: number;
  }
>(() => ({ loaded: false, seconds: 0, waiting: 0, current: null, opening: false, arrived: 0 }));

const TICK = 60_000;

let loading: Promise<void> | null = null;
export function loadEncounters() {
  loading ??= getPluginValue<Partial<Saved> | null>(PLUGIN, "encounters", null).then((s) => {
    useEncounters.setState({
      loaded: true,
      seconds: typeof s?.seconds === "number" && s.seconds >= 0 ? s.seconds : 0,
      waiting: typeof s?.waiting === "number" && s.waiting >= 0 ? Math.floor(s.waiting) : 0,
      current: s?.current && typeof s.current === "object" ? s.current : null,
    });
  });
  return loading;
}

function save() {
  const { seconds, waiting, current } = useEncounters.getState();
  return setPluginValue(PLUGIN, "encounters", { seconds, waiting, current });
}

/** Counts running time: the plugin's `start` (main window). */
export function startEncounters(): () => void {
  let last = Date.now();
  let stopped = false;
  let queue = Promise.resolve();
  // The time is read when the timer fires; the counting runs one at a time.
  const count = async (elapsed: number) => {
    await loadEncounters();
    // Only once there's a team (a starter chosen).
    if (!(await listOwned()).some((c) => c.at.place === "team")) return;
    const locked = (await presence().catch(() => null))?.locked === true;
    if (!locked && elapsed > 0 && elapsed <= MAX_TICK_GAP) await heal(elapsed).catch((e: unknown) => console.warn("[creatures] healing:", e));
    const before = useEncounters.getState();
    const after = advance(before, elapsed, locked);
    if (stopped || (after.seconds === before.seconds && after.waiting === before.waiting)) return;
    useEncounters.setState({ ...after, arrived: before.arrived + (after.waiting > before.waiting ? 1 : 0) });
    await save();
  };
  const timer = setInterval(() => {
    const now = Date.now();
    const elapsed = (now - last) / 1000;
    last = now;
    queue = queue.then(() => count(elapsed)).catch((e: unknown) => console.warn("[creatures] encounter meter:", e));
  }, TICK);
  void loadEncounters();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

/**
 * Healing over running time (the same time that brings encounters): every
 * creature you own goes from nothing to full HP and PP in `HEAL_FULL`; its
 * status goes once its HP is full. Not during a battle.
 */
async function heal(elapsed: number) {
  const { inBattle, maxHpOf } = await import("./battleState");
  if (inBattle()) return;
  await loadCreatures();
  const dex = dexFor(useCreatures.getState().api);
  let changed = false;
  for (const c of await listOwned()) {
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

/** Opens the Creatures page on the waiting encounter (finding its creature first when needed). */
export async function openEncounter() {
  useUI.getState().setView(pluginView(PLUGIN, "game"));
  await loadEncounters();
  const s = useEncounters.getState();
  if (s.current || s.opening || s.waiting <= 0) return;
  useEncounters.setState({ opening: true });
  try {
    await loadCreatures();
    const team = (await listOwned()).filter((c) => c.at.place === "team");
    const found = await findWild(dexFor(useCreatures.getState().api), team.map((c) => c.level));
    useEncounters.setState((x) => ({ current: found, waiting: Math.max(0, x.waiting - 1) }));
    await save();
  } catch (e) {
    showError(e, "Couldn't find a wild creature");
  } finally {
    useEncounters.setState({ opening: false });
  }
}

/** For testing: an encounter waits right away (the grass shakes), as if an hour had passed. */
export async function spawnEncounter() {
  await loadEncounters();
  const s = useEncounters.getState();
  if (s.waiting >= MAX_WAITING) throw new Error(`${MAX_WAITING} encounters are already waiting.`);
  useEncounters.setState({ waiting: s.waiting + 1, arrived: s.arrived + 1 });
  await save();
}

/** Keeps the wild creature's HP and status from a battle's last turn (a restart picks up from there). */
export async function saveCurrentWild(state: { hp: number; status: string | null }) {
  const current = useEncounters.getState().current;
  if (!current) return;
  useEncounters.setState({ current: { ...current, creature: { ...current.creature, hp: state.hp, status: state.status } } });
  await save();
}

/** The wild creature leaves (for now the only way an encounter ends; battling comes next). */
export async function endEncounter() {
  useEncounters.setState({ current: null });
  await save();
}
