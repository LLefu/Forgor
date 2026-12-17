import { addItem, payDuel } from "./bag";
import { duelPrizes, itemName } from "./game/items";
import { create } from "zustand";
import { showError, showNotice, dismissNotice } from "@/components/Toasts";
import { notify } from "@/app/notifications";
import { useUI } from "@/app/store";
import { listOwned, type OwnedCreature } from "@/data/creatures";
import { duelsApi, type Caller, type DuelEvent, type DuelRow, type Live, type Presence } from "@/platform/creatureDuels";
import { playersApi } from "@/platform/creaturePlayers";
import type { BattleState, DuelDefeat } from "./battle/engine";
import type { DuelBattle, DuelChoice } from "./battle/duel";
import { cleanField, emptyField } from "./battle/field";
import { duelReward, emptyBattle, ended, fighterOf, inBattle, play, showFinal, stopSkipping, type BattleUi } from "./battleState";
import { PLUGIN, dexFor, useCreatures } from "./state";
import { teamLocked } from "./encounterState";
import { SYNC_EVERY, playerKey, syncPlayer, usePlayers } from "./players";
import { pluginView } from "../host";
import { beginTrade, onTradeEvent, onTradeRow, pollTrade, recoverTrades, tradeRunning, useTrade } from "./tradeState";
import { NAME } from "./name";

/**
 * Duels between players (multiplayer, step 2; the user's design, Dec 2026). You challenge someone
 * from the player list; they get a notification and Accept or Decline (a challenge waits
 * `PENDING_FOR`). The challenger's computer runs the battle (battle/duel.ts) and sends the one
 * challenged their side of every turn; their choices come back the same way (platform/creatureDuels.ts:
 * Supabase, Realtime plus polling). Both teams fight fully healed at their own levels; nothing of it
 * goes into anyone's save. The winner's "Duels won" goes up (the server counts it).
 *
 * Who's online (the user's rule): green while the Crinkle page is the tab in front, orange (away)
 * while Forgor runs with Crinkle on but another tab is in front, nothing when Forgor is closed.
 */

export const PENDING_FOR = 2 * 60_000;
/** Waiting this long on the other player (no team, no choice, no turn) ends the duel without a winner. */
export const LEAVE_AFTER = 3 * 60_000;
/** Lobby polling (challenges to you, answers to yours) while Realtime isn't connected, or a request waits. */
const POLL_LOBBY = 15_000;
/** …and while it is: only in case a change got lost (every 15 s was ~5,800 requests a day per player). */
const POLL_LOBBY_LIVE = 60_000;
const POLL_DUEL = 2_000;

export interface RunningDuel {
  row: DuelRow;
  /** The challenger runs the battle. */
  role: "host" | "guest";
  foe: { id: string; name: string };
}

export const useDuels = create<{
  /** Everyone connected now: online (on the Crinkle page) or away. */
  presence: Record<string, Presence>;
  /** A challenge to you, waiting for your answer. */
  incoming: DuelRow | null;
  /** Your challenge, waiting for theirs. */
  outgoing: DuelRow | null;
  duel: RunningDuel | null;
  /** Ready to challenge: you're a trainer with a player key. */
  ready: boolean;
}>(() => ({ presence: {}, incoming: null, outgoing: null, duel: null, ready: false }));

/** The duel's battle screen (BattleView through a driver), the same shape as the wild battle's. */
export const useDuelBattle = create<BattleUi>(emptyBattle);

let me: Caller | null = null;
let live: Live | null = null;
let engine: DuelBattle | null = null;
let lastEvent = 0;
let lastHeard = 0;
let lobbyAt = 0;
let sentSteps = 0;
let finishing = false;
/** The one challenged sent a choice and hasn't seen the turn it was for yet. */
let choiceSent = false;
const notified = new Set<string>();
/** Events are handled one after another (Realtime and polling may both bring one). */
let queue: Promise<unknown> = Promise.resolve();
export const inTurn = (fn: () => Promise<unknown>) => (queue = queue.then(fn).catch((e: unknown) => showError(e, "Duel")));

const myStatus = (): Presence => {
  const v = useUI.getState().view;
  return v?.kind === "plugin" && v.plugin === PLUGIN && v.page === "game" ? "online" : "away";
};

/** Which crinkle data you play with: both players need the same (the API's address, "" = the starter set). */
export const apiId = () => useCreatures.getState().api.base.trim();

/** The connection, for trades (tradeState.ts shares it). */
export const link = () => ({ me, live });

export async function nameOf(id: string): Promise<string> {
  const known = usePlayers.getState().players?.find((p) => p.id === id);
  if (known) return known.name;
  const list = await playersApi().list().catch(() => []);
  usePlayers.setState({ players: list });
  return list.find((p) => p.id === id)?.name ?? "Someone";
}

// ── Starting and stopping (the plugin's start) ─────────────────────────────

/** Connects once you're a trainer with a player key; returns the stop. */
export function startDuels(): () => void {
  let stopped = false;
  const timers: number[] = [];
  // An upload that got no player key (the server refused: another computer's id, too many new players) is tried
  // again later and later, up to SYNC_EVERY: every 15 s it was a full upload, forever. Meanwhile it only looks
  // whether another upload (after a battle, every SYNC_EVERY) got the key.
  let wait = 0;
  let retryAt = 0;
  const connect = async (now = false) => {
    if (me || stopped || !useCreatures.getState().trainer) return;
    const attempt = now || Date.now() >= retryAt;
    // With a key already, startPlayers' own upload is enough (both ran when the trainer loaded: two uploads).
    let key = await playerKey();
    if (!key && attempt) {
      await syncPlayer().catch(() => {});
      key = await playerKey();
    }
    const trainer = useCreatures.getState().trainer;
    if (!key && attempt) {
      wait = Math.min(wait * 2 || POLL_LOBBY, SYNC_EVERY);
      retryAt = Date.now() + wait;
    }
    if (!key || !trainer || stopped || me) return;
    me = { id: trainer.id, key };
    useDuels.setState({ ready: true });
    live = duelsApi().connect(me.id, myStatus(), {
      presence: (players) => useDuels.setState({ presence: players }),
      duel: (row) => void inTurn(() => onDuel(row)),
      event: (e) => void inTurn(() => onEvent(e)),
    });
    await tidyUp();
    await checkLobby();
  };
  void connect();
  const offTrainer = useCreatures.subscribe((s, before) => {
    if (s.trainer && !before.trainer) void connect(true);
  });
  const offView = useUI.subscribe((s, before) => {
    if (s.view !== before.view) live?.setStatus(myStatus());
  });
  timers.push(window.setInterval(() => void (!me ? connect() : lobbyDue() ? checkLobby() : null), POLL_LOBBY));
  timers.push(window.setInterval(() => void pollDuel(), POLL_DUEL));
  timers.push(window.setInterval(checkGone, 5_000));
  return () => {
    stopped = true;
    offTrainer();
    offView();
    timers.forEach((t) => window.clearInterval(t));
    live?.stop();
    live = null;
    me = null;
    engine = null;
    useDuels.setState({ ready: false, presence: {}, incoming: null, outgoing: null, duel: null });
    useTrade.setState({ session: null, viewing: false });
    useDuelBattle.setState(emptyBattle());
  };
}

/**
 * Left over from before a restart: your waiting request is withdrawn, a duel or trade that was going
 * on ends, and a trade that went through but wasn't swapped here yet is swapped now.
 */
async function tidyUp() {
  if (!me) return;
  for (const d of await duelsApi().mine(me.id).catch(() => [])) {
    if (d.status === "pending" && d.challenger === me.id) await duelsApi().cancel(me, d.id).catch(() => {});
    if (d.status === "active") await (d.kind === "trade" ? duelsApi().endTrade(me, d.id, false) : duelsApi().end(me, d.id, null)).catch(() => {});
  }
  await recoverTrades().catch((e: unknown) => console.warn("[crinkle] couldn't finish an earlier trade", e));
}

/** Every POLL_LOBBY while Realtime is down or a request waits (it lasts two minutes), else every POLL_LOBBY_LIVE. */
function lobbyDue() {
  const { incoming, outgoing } = useDuels.getState();
  if (!live?.connected() || incoming || outgoing) return true;
  return Date.now() - lobbyAt >= POLL_LOBBY_LIVE - 1_000;
}

/** Polling, next to Realtime: challenges to you and answers to yours. */
async function checkLobby() {
  if (!me) return;
  lobbyAt = Date.now();
  const rows = await duelsApi().mine(me.id).catch(() => null);
  if (!rows) return;
  for (const row of rows) void inTurn(() => onDuel(row));
  // One that's gone from the list (expired, cancelled) is no longer waiting.
  const { incoming, outgoing } = useDuels.getState();
  for (const waiting of [incoming, outgoing]) {
    if (waiting && !rows.some((r) => r.id === waiting.id)) {
      const row = await duelsApi().get(waiting.id).catch(() => null);
      if (row) void inTurn(() => onDuel(row));
    }
  }
}

async function pollDuel() {
  if (tradeRunning()) return pollTrade();
  const d = useDuels.getState().duel;
  if (!d || !me) return;
  const events = await duelsApi().events(d.row.id, lastEvent).catch(() => []);
  for (const e of events) void inTurn(() => onEvent(e));
  const row = await duelsApi().get(d.row.id).catch(() => null);
  if (row) void inTurn(() => onDuel(row));
}

// ── Challenges ──────────────────────────────────────────────────────────────

/** Asks another player for a duel, or (`kind` "trade") to trade. */
export async function challenge(opponent: string, kind: "duel" | "trade" = "duel") {
  if (!me) throw new Error("Duels aren't connected yet.");
  if (inBattle()) throw new Error("Finish your battle first.");
  if (kind === "trade" && teamLocked()) throw new Error(`A wild ${NAME} is out: fight it or let it go first.`);
  if (busyLinking()) throw new Error("You're already in a duel or a trade, or have a request waiting.");
  if (!(await listOwned()).some((c) => c.at.place === "team" && !c.egg)) throw new Error("You need a team first.");
  const row = await duelsApi().challenge(me, opponent, apiId(), kind);
  useDuels.setState({ outgoing: row });
}

export async function cancelChallenge() {
  const out = useDuels.getState().outgoing;
  if (!me || !out) return;
  useDuels.setState({ outgoing: null });
  await duelsApi().cancel(me, out.id);
}

export async function answerChallenge(accept: boolean) {
  const row = useDuels.getState().incoming;
  if (!me || !row) return;
  dismissNotice(`duel:${row.id}`);
  if (accept) {
    if (inBattle()) throw new Error("Finish your battle first.");
    if (row.kind === "trade" && teamLocked()) throw new Error(`A wild ${NAME} is out: fight it or let it go first.`);
    if (row.api !== apiId()) {
      await duelsApi().answer(me, row.id, false).catch(() => {});
      useDuels.setState({ incoming: null });
      throw new Error(`You and they play with different ${NAME} data (different Forgor builds), so you can't ${row.kind === "trade" ? "trade" : "duel"}.`);
    }
  }
  useDuels.setState({ incoming: null });
  await duelsApi().answer(me, row.id, accept);
  if (accept) await (row.kind === "trade" ? beginTrade({ ...row, status: "active" }) : beginDuel({ ...row, status: "active" }, "guest"));
}

// ── What comes in ───────────────────────────────────────────────────────────

async function onDuel(row: DuelRow) {
  if (!me) return;
  if (useTrade.getState().session?.row.id === row.id) return onTradeRow(row);
  const s = useDuels.getState();
  const running = s.duel?.row.id === row.id ? s.duel : null;
  if (running) {
    useDuels.setState({ duel: { ...running, row } });
    // Ended on the other side (they left, or the server gave up on it) while it still runs here.
    if (row.status === "done" && !finishing && !ended(useDuelBattle.getState().state?.phase ?? "")) await gone(running);
    return;
  }
  if (row.opponent === me.id) {
    if (row.status === "pending" && !s.duel && !tradeRunning() && Date.parse(row.createdAt) > Date.now() - PENDING_FOR) {
      if (s.incoming?.id !== row.id) useDuels.setState({ incoming: row });
      if (!notified.has(row.id)) {
        notified.add(row.id);
        const name = await nameOf(row.challenger);
        const trade = row.kind === "trade";
        const title = trade ? "Trade request" : "Duel challenge";
        const body = trade ? `${name} wants to trade with you!` : `${name} challenges you to a duel!`;
        void notify(PLUGIN, row.kind, { title, body, open: { page: "game" } });
        showNotice(title, body, {
          key: `duel:${row.id}`,
          duration: PENDING_FOR,
          action: { label: "Show", run: () => useUI.getState().setView(pluginView(PLUGIN, "game")) },
        });
      }
    } else if (s.incoming?.id === row.id) {
      useDuels.setState({ incoming: null });
      dismissNotice(`duel:${row.id}`);
    }
    return;
  }
  if (row.challenger === me.id && s.outgoing?.id === row.id) {
    if (row.status === "active") {
      useDuels.setState({ outgoing: null });
      await (row.kind === "trade" ? beginTrade(row) : beginDuel(row, "host"));
    } else if (row.status !== "pending") {
      useDuels.setState({ outgoing: null });
      const name = await nameOf(row.opponent);
      const what = row.kind === "trade" ? "Trade" : "Duel";
      const asked = row.kind === "trade" ? "request" : "challenge";
      if (row.status === "declined") showNotice(what, `${name} declined your ${asked}.`);
      if (row.status === "expired") showNotice(what, `${name} didn't answer your ${asked}.`);
    }
  }
}

async function onEvent(e: DuelEvent) {
  if (useTrade.getState().session?.row.id === e.duelId) return onTradeEvent(e);
  const d = useDuels.getState().duel;
  if (!d || !me || e.duelId !== d.row.id || e.id <= lastEvent || e.sender === me.id) return;
  lastEvent = e.id;
  lastHeard = Date.now();
  if (d.role === "host" && e.kind === "team") await hostStart(d, e.body);
  else if (d.role === "host" && e.kind === "choice") await hostApply("p2", e.body as { choice?: DuelChoice; forfeit?: boolean });
  else if (d.role === "guest" && e.kind === "turn") await guestTurn(e.body as { state: BattleState; error?: string });
}

// ── The duel ────────────────────────────────────────────────────────────────

async function beginDuel(row: DuelRow, role: "host" | "guest") {
  if (!me) return;
  const foeId = role === "host" ? row.opponent : row.challenger;
  const foe = { id: foeId, name: await nameOf(foeId) };
  engine = null;
  lastEvent = 0;
  lastHeard = Date.now();
  sentSteps = 0;
  finishing = false;
  choiceSent = false;
  stopSkipping();
  useDuels.setState({ duel: { row, role, foe } });
  useDuelBattle.setState({ ...emptyBattle(), busy: true });
  useUI.getState().setView(pluginView(PLUGIN, "game"));
  live?.watch(row.id);
  if (role === "guest") {
    // Your team as it is (it fights fully healed); the challenger's game runs the battle.
    const team = (await listOwned()).filter((c) => c.at.place === "team" && !c.egg).map(({ at: _at, ...c }) => c);
    await duelsApi().send(me, row.id, "team", { name: useCreatures.getState().trainer?.name ?? "Trainer", team });
  }
}

/** The one challenged sent their team: the battle starts. */
async function hostStart(d: RunningDuel, body: unknown) {
  if (!me || engine) return;
  const b = body as { name?: unknown; team?: unknown };
  const theirs = Array.isArray(b.team) ? (b.team as OwnedCreature[]).slice(0, 6) : [];
  try {
    if (!theirs.length) throw new Error(`${d.foe.name} has no team.`);
    const dex = dexFor(useCreatures.getState().api);
    const mine = (await listOwned()).filter((c) => c.at.place === "team" && !c.egg);
    const { DuelBattle } = await import("./battle/duel");
    engine = new DuelBattle(
      { name: useCreatures.getState().trainer?.name ?? "Trainer", team: await Promise.all(mine.map((c) => fighterOf(dex, c))) },
      { name: d.foe.name, team: await Promise.all(theirs.map((c) => fighterOf(dex, c))) },
    );
  } catch (e) {
    showError(e, "Couldn't start the duel");
    await endDuel(null);
    useDuelBattle.setState({ busy: false, finished: true, state: null });
    return closeDuel();
  }
  const state = engine.state("p1");
  useDuelBattle.setState({ state, wild: state.wild.look ?? null, shown: { me: state.me, wild: state.wild, log: [], ball: null, field: state.field } });
  await publish();
  await play(state.steps, state, useDuelBattle);
  showFinal(state, useDuelBattle);
  useDuelBattle.setState({ busy: false });
}

/** Sends the one challenged their side: what's new since last time, and where things stand. */
async function publish(error?: string) {
  const d = useDuels.getState().duel;
  if (!engine || !me || !d) return;
  const s = engine.state("p2");
  const steps = s.steps.slice(sentSteps);
  sentSteps = s.steps.length;
  await duelsApi().send(me, d.row.id, "turn", { state: { ...s, steps, log: [] }, ...(error ? { error } : {}) });
}

/** A choice (yours, or the other player's that came in): Showdown runs the turn once both have chosen. */
async function hostApply(side: "p1" | "p2", input: { choice?: DuelChoice; forfeit?: boolean }) {
  if (!engine) return;
  const before = engine.state("p1").steps.length;
  try {
    if (input.forfeit) engine.forfeit(side);
    else if (input.choice) engine.choose(side, input.choice);
  } catch (e) {
    if (side === "p2") return publish(e instanceof Error ? e.message : String(e));
    throw e;
  }
  useDuelBattle.setState({ busy: true });
  try {
    // Only your choice and the turn hasn't run yet: nothing new for the other player. Sending their
    // side now said "choose" again while their own choice was on its way, and a second pick was refused.
    if (side === "p2" || engine.state("p1").steps.length > before) await publish();
    const state = engine.state("p1");
    useDuelBattle.setState({ state });
    stopSkipping();
    await play(state.steps.slice(before), state, useDuelBattle);
    showFinal(state, useDuelBattle);
    if (engine.ended) await finish();
  } finally {
    useDuelBattle.setState({ busy: false });
  }
}

/** The challenger's game sent your side of a turn. */
async function guestTurn(body: { state: BattleState; error?: string }) {
  const s = body.state;
  if (!s?.me || !Array.isArray(s.steps)) return;
  if (body.error) showError(new Error(body.error), "Duel");
  const before = useDuelBattle.getState().state;
  // A side sent before your choice arrived (an older challenger's game) still says "choose": keep waiting.
  const stale = choiceSent && !body.error && !s.steps.length && (s.phase === "choose" || s.phase === "switch");
  if (body.error || s.steps.length) choiceSent = false;
  const log = [...(before?.log ?? []), ...s.steps.flatMap((x) => ("text" in x ? [x.text] : []))];
  const state: BattleState = { ...s, log, field: cleanField(s.field), ...(stale ? { phase: "wait" as const } : {}) };
  useDuelBattle.setState({ state, busy: true, ...(before ? {} : { wild: s.wild.look ?? null, shown: { me: s.me, wild: s.wild, log: [], ball: null, field: emptyField() } }) });
  try {
    stopSkipping();
    await play(s.steps, state, useDuelBattle);
    showFinal(state, useDuelBattle);
    if (ended(state.phase)) {
      finishing = true;
      useDuelBattle.setState({ after: [resultLine(state.phase), ...(await duelCoins(state.phase))] });
      await duelExperience(state.defeated ?? []);
      useDuelBattle.setState({ finished: true });
    }
  } finally {
    useDuelBattle.setState({ busy: false });
  }
}

const resultLine = (phase: string) => (phase === "won" ? "You won the duel!" : phase === "lost" ? "You lost the duel." : "The duel is over.");

/** The challenger's game: the battle ended. */
async function finish() {
  if (!engine || finishing) return;
  finishing = true;
  const w = engine.winner;
  await endDuel(w === "p1" ? "challenger" : w === "p2" ? "opponent" : null);
  const phase = engine.phase("p1");
  useDuelBattle.setState({ after: [resultLine(phase), ...(await duelCoins(phase))] });
  await duelExperience(engine.state("p1").defeated ?? []);
  useDuelBattle.setState({ finished: true });
}

/** Experience for your crinkle that knocked the other's out (battleState.ts#duelReward), shown under the result. */
async function duelExperience(defeated: DuelDefeat[]) {
  const say = async (line: string) => useDuelBattle.setState((s) => ({ after: [...s.after, line] }));
  await duelReward(defeated, say).catch((e: unknown) => showError(e, "Couldn't give the duel's experience"));
}

/**
 * A duel won or lost pays coins, for the first few a day (bag.ts); a duel nobody won pays nothing.
 * Those paid duels sometimes give an item too (game/items.ts#duelPrizes: a held item for the winner,
 * a berry for the loser), each game rolling its own, shown with the battle's tada.
 */
async function duelCoins(phase: string): Promise<string[]> {
  if (phase !== "won" && phase !== "lost") return [];
  try {
    const coins = await payDuel(phase === "won");
    if (!coins) return [];
    return [`You got ${coins} coins!`, ...(await duelPrize(phase === "won"))];
  } catch (e) {
    console.warn("[crinkle] couldn't pay the duel's coins", e);
    return [];
  }
}

/** The first of the rolled prizes the crinkle data has (the starter set has only a few items). */
async function duelPrize(won: boolean): Promise<string[]> {
  const dex = dexFor(useCreatures.getState().api);
  for (const p of duelPrizes(won)) {
    const item = await dex.get("item", p.id).catch(() => null);
    if (!item || item.name !== p.name) continue;
    const label = itemName(item);
    await addItem(item.name, item.id);
    useDuelBattle.setState({ found: { id: item.id, label } });
    return [`You also got ${/^[aeiou]/i.test(label) ? "an" : "a"} ${label}! It's in your Bag.`];
  }
  return [];
}

async function endDuel(winner: "challenger" | "opponent" | null) {
  const d = useDuels.getState().duel;
  if (!me || !d) return;
  await duelsApi().end(me, d.row.id, winner).catch((e: unknown) => console.warn("[crinkle] couldn't end the duel", e));
}

/** Your choice in the duel (the battle screen's buttons). */
export function duelChoose(choice: DuelChoice | "forfeit") {
  const d = useDuels.getState().duel;
  const st = useDuelBattle.getState();
  if (!d || !me || st.busy || !st.state || ended(st.state.phase)) return;
  const input = choice === "forfeit" ? { forfeit: true } : { choice };
  if (d.role === "host") return void inTurn(() => hostApply("p1", input));
  // Sent to the challenger's game; meanwhile it waits.
  useDuelBattle.setState({ state: { ...st.state, phase: "wait" } });
  choiceSent = true;
  void duelsApi()
    .send(me, d.row.id, "choice", input)
    .catch((e: unknown) => {
      choiceSent = false;
      showError(e, "Duel");
      useDuelBattle.setState((x) => ({ state: x.state && st.state && { ...x.state, phase: st.state.phase } }));
    });
}

/** The other player stopped answering, or ended it on their side. */
async function gone(d: RunningDuel) {
  if (finishing) return;
  finishing = true;
  let state = useDuelBattle.getState().state;
  if (engine) {
    engine.abandon("p2");
    state = engine.state("p1");
  } else if (state) state = { ...state, phase: "over", log: [...state.log, `${d.foe.name} left the duel.`] };
  if (state) {
    useDuelBattle.setState({ state });
    showFinal(state, useDuelBattle);
  }
  await endDuel(null);
  useDuelBattle.setState({ after: [resultLine("over")], finished: true, busy: false });
}

function checkGone() {
  const d = useDuels.getState().duel;
  const st = useDuelBattle.getState();
  if (!d || finishing) return;
  // Only while it's the other player's move (or their team / first turn hasn't come).
  const waiting = !st.state || st.state.phase === "wait";
  if (waiting && Date.now() - lastHeard > LEAVE_AFTER) void inTurn(() => gone(d));
}

/** Continue, after the end: back to the team and PC. */
export function closeDuel() {
  const st = useDuelBattle.getState();
  if (st.state && !st.finished) return;
  engine = null;
  live?.watch(null);
  useDuels.setState({ duel: null });
  useDuelBattle.setState(emptyBattle());
}

/** In a duel or a trade, or a request waits (yours or someone's): one at a time. */
export function busyLinking() {
  const s = useDuels.getState();
  return !!(s.duel || s.outgoing || s.incoming || tradeRunning());
}

/** A duel is going on (the team and PC are hidden for it, wild battles wait). */
export const inDuel = () => !!useDuels.getState().duel;
