import { create } from "zustand";
import { showError, showNotice } from "@/components/Toasts";
import { useUI } from "@/app/store";
import { queryClient } from "@/app/queries";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { listOwned, tradeOwned, type OwnedCreature } from "@/data/creatures";
import { duelsApi, type DuelEvent, type DuelRow } from "@/platform/creatureDuels";
import { agreement, arrived, checkCreature, type ConfirmBody, type TradeEvent } from "./game/trade";
import { evolveTraded, inBattle } from "./battleState";
import { inTurn, link, nameOf, useDuels } from "./duelState";
import { teamLocked } from "./encounterState";
import { SAVE_KEY, speciesName } from "./shared";
import { PLUGIN, dexFor, useCreatures } from "./state";
import { pluginView } from "../host";

/**
 * Trading between players (multiplayer, after duels; the user's ask: "the exact same systems as in
 * the games"). Asked for like a duel (Trade on a player's panel → a notification → Accept), in the
 * same sessions on the server (`kind: "trade"`). Then the games' link trade: each picks one of their
 * creatures (team or PC) and offers it, sees the other's offer (its whole summary), and both say yes
 * to that pair; a new offer asks both again. Once both said yes, the server marks it done
 * (`trade-end`, which checks the yeses itself) and each game swaps on its own: yours leaves, theirs
 * takes its place (team slot or PC slot). Like the games: it keeps its original trainer, nickname
 * and level, its friendship starts again at its species' base value, it gets 1.5× experience as an
 * outsider, and species that evolve by trading evolve (held-item ones don't: no held items yet).
 * One trade per session.
 */

/** The other player gone from the lobby this long (closed Forgor) ends the session. */
const GONE_AFTER = 60_000;

export interface Offer {
  event: number;
  creature: OwnedCreature;
}

export interface TradeSession {
  row: DuelRow;
  foe: { id: string; name: string };
  mine: Offer | null;
  theirs: Offer | null;
  /** Each one said yes to the current pair. */
  myYes: boolean;
  theirYes: boolean;
  /** Choosing; asking (the Yes/No for your yes); trading (the swap's lines); done / over (Continue closes). */
  phase: "choosing" | "trading" | "done" | "over";
  /** What the screen says at the end (the swap, an evolution, or why it stopped). */
  lines: string[];
  /** The creature you got. */
  received: OwnedCreature | null;
}

export const useTrade = create<{
  session: TradeSession | null;
  /** The side panel shows the other player's offer. */
  viewing: boolean;
}>(() => ({ session: null, viewing: false }));

let events: TradeEvent[] = [];
let lastEvent = 0;
let missingSince = 0;
let timer = 0;

export const tradeRunning = () => !!useTrade.getState().session;
/** Mid-trade, while choosing: the team and PC can't be rearranged (an offer is where it is). */
export const inTrade = () => {
  const s = useTrade.getState().session;
  return !!s && (s.phase === "choosing" || s.phase === "trading");
};

const set = (patch: Partial<TradeSession>) => useTrade.setState((s) => (s.session ? { session: { ...s.session, ...patch } } : s));

// ── Starting ────────────────────────────────────────────────────────────────

export async function beginTrade(row: DuelRow) {
  const { me, live } = link();
  if (!me) return;
  const foeId = row.challenger === me.id ? row.opponent : row.challenger;
  const foe = { id: foeId, name: await nameOf(foeId) };
  events = [];
  lastEvent = 0;
  missingSince = 0;
  useTrade.setState({ session: { row, foe, mine: null, theirs: null, myYes: false, theirYes: false, phase: "choosing", lines: [], received: null }, viewing: false });
  useCreatures.setState({ playersOpen: false, dexOpen: false, peek: null });
  useUI.getState().setView(pluginView(PLUGIN, "game"));
  live?.watch(row.id);
  window.clearInterval(timer);
  timer = window.setInterval(checkGone, 5_000);
}

// ── Your side ───────────────────────────────────────────────────────────────

/** Offers one of your creatures (a new offer replaces the old one; both are asked again). */
export async function offer(id: string) {
  const { me } = link();
  const s = useTrade.getState().session;
  if (!me || !s || s.phase !== "choosing") return;
  const c = (await listOwned()).find((x) => x.id === id);
  if (!c) throw new Error("That creature isn't in your save any more.");
  const { at: _at, ...creature } = c;
  const event = await duelsApi().send(me, s.row.id, "offer", { creature });
  take({ id: event, duelId: s.row.id, sender: me.id, kind: "offer", body: { creature } });
}

/** Yes (or no) to trading your offer for theirs, as they are now. */
export async function confirmTrade(yes: boolean) {
  const { me } = link();
  const s = useTrade.getState().session;
  if (!me || !s || s.phase !== "choosing" || !s.mine || !s.theirs) return;
  const body: ConfirmBody = { yes, mine: s.mine.event, theirs: s.theirs.event };
  const event = await duelsApi().send(me, s.row.id, "confirm", body);
  take({ id: event, duelId: s.row.id, sender: me.id, kind: "confirm", body });
}

/** Stops trading (nothing changes). */
export async function quitTrade() {
  const { me } = link();
  const s = useTrade.getState().session;
  if (!me || !s) return;
  if (s.phase !== "choosing") return closeTrade();
  set({ phase: "over", lines: ["You stopped trading."] });
  await duelsApi()
    .endTrade(me, s.row.id, false)
    .catch((e: unknown) => console.warn("[creatures] couldn't end the trade", e));
}

/** Continue, after the end: back to the team and PC. */
export function closeTrade() {
  const s = useTrade.getState().session;
  if (s && (s.phase === "choosing" || s.phase === "trading")) return;
  window.clearInterval(timer);
  link().live?.watch(null);
  useTrade.setState({ session: null, viewing: false });
}

// ── What comes in ───────────────────────────────────────────────────────────

export async function onTradeEvent(e: DuelEvent) {
  take(e);
}

/** An event (yours or theirs; Realtime and polling may bring one twice): what's offered, who said yes. */
function take(e: DuelEvent) {
  const { me } = link();
  const s = useTrade.getState().session;
  if (!me || !s || e.duelId !== s.row.id || events.some((x) => x.id === e.id)) return;
  events.push({ id: e.id, sender: e.sender, kind: e.kind, body: e.body });
  if (e.sender !== me.id) missingSince = 0;
  lastEvent = Math.max(lastEvent, e.id);
  if (s.phase !== "choosing") return;
  const latest = (sender: string, kind: string) => events.filter((x) => x.sender === sender && x.kind === kind).sort((a, b) => b.id - a.id)[0];
  const offerOf = (sender: string): Offer | null => {
    const o = latest(sender, "offer");
    const c = o && checkCreature((o.body as { creature?: unknown }).creature);
    return o && c ? { event: o.id, creature: c } : null;
  };
  const mine = offerOf(me.id);
  const theirs = offerOf(s.foe.id);
  const yes = (sender: string, own: Offer | null, other: Offer | null) => {
    const c = latest(sender, "confirm")?.body as Partial<ConfirmBody> | undefined;
    return !!c && c.yes === true && c.mine === own?.event && c.theirs === other?.event;
  };
  set({ mine, theirs, myYes: yes(me.id, mine, theirs), theirYes: yes(s.foe.id, theirs, mine) });
  // Both said yes: the server marks it done (both games may ask; it checks the yeses itself).
  if (agreement(events, s.row.challenger, s.row.opponent))
    void duelsApi()
      .endTrade(me, s.row.id, true)
      .catch((err: unknown) => console.warn("[creatures] couldn't complete the trade", err));
}

export async function onTradeRow(row: DuelRow) {
  const s = useTrade.getState().session;
  if (!s || s.row.id !== row.id) return;
  set({ row });
  if (s.phase !== "choosing") return;
  if (row.status === "done") await swap();
  else if (row.status === "cancelled" || row.status === "expired") set({ phase: "over", lines: [`${s.foe.name} stopped trading.`] });
}

export async function pollTrade() {
  const { me } = link();
  const s = useTrade.getState().session;
  if (!me || !s) return;
  for (const e of await duelsApi().events(s.row.id, lastEvent).catch(() => [])) void inTurn(() => onTradeEvent(e));
  const row = await duelsApi().get(s.row.id).catch(() => null);
  if (row) void inTurn(() => onTradeRow(row));
}

/** The other player left the lobby (closed Forgor) a while ago: the trade ends. */
function checkGone() {
  const s = useTrade.getState().session;
  const { me } = link();
  if (!s || !me || s.phase !== "choosing") return;
  const lobby = useDuels.getState().presence;
  // Only when the lobby works at all (it lists you): without Realtime nobody shows.
  if (!lobby[me.id] || lobby[s.foe.id]) {
    missingSince = 0;
    return;
  }
  missingSince ||= Date.now();
  if (Date.now() - missingSince > GONE_AFTER) {
    set({ phase: "over", lines: [`${s.foe.name} left.`] });
    void duelsApi().endTrade(me, s.row.id, false).catch(() => {});
  }
}

// ── The swap ────────────────────────────────────────────────────────────────

const name = async (c: OwnedCreature) => {
  if (c.nickname) return c.nickname;
  const species = await dexFor(useCreatures.getState().api).get("pokemon-species", c.speciesId).catch(() => null);
  return species ? speciesName(species) : "it";
};

/** The trade went through: yours leaves, theirs comes (the games' lines), then maybe it evolves. */
async function swap() {
  const s = useTrade.getState().session;
  const { me } = link();
  if (!s || !me) return;
  const agreed = agreement(events, s.row.challenger, s.row.opponent);
  const given = agreed && checkCreature((agreed[me.id].body as { creature?: unknown }).creature);
  const got = agreed && checkCreature((agreed[s.foe.id].body as { creature?: unknown }).creature);
  if (!given || !got) {
    set({ phase: "over", lines: ["Something went wrong: the trade didn't come through here."] });
    return;
  }
  set({ phase: "trading", lines: [] });
  const say = async (line: string) => {
    set({ lines: [...(useTrade.getState().session?.lines ?? []), line] });
    await wait(fast() ? 0 : 1200);
  };
  try {
    const gave = await name(given);
    await say(`You sent ${gave} to ${s.foe.name}. Goodbye, ${gave}!`);
    const received = await apply(s.row.id, given.id, got);
    const gotName = await name(got);
    await say(`${s.foe.name} sent over ${gotName}.`);
    await say(`Take good care of ${gotName}!`);
    set({ received });
    if (received) {
      const partner = await dexFor(useCreatures.getState().api)
        .get("pokemon-species", given.speciesId)
        .then((x) => x.name)
        .catch(() => null);
      await evolveTraded(received.id, partner, say).catch((e: unknown) => showError(e, "Evolving"));
    }
  } catch (e) {
    showError(e, "Trade");
  } finally {
    set({ phase: "done" });
  }
}

/** Swaps in the save, once per trade (a restart mid-way may try again). Returns the creature that came. */
async function apply(trade: string, give: string, got: OwnedCreature): Promise<OwnedCreature | null> {
  const applied = await getPluginValue<string[]>(PLUGIN, "trades", []);
  if (applied.includes(trade)) return null;
  const dex = dexFor(useCreatures.getState().api);
  const base = await dex
    .get("pokemon-species", got.speciesId)
    .then((x) => x.base_happiness ?? 50)
    .catch(() => 50);
  const c = arrived(got, base);
  await tradeOwned(give, c);
  await setPluginValue(PLUGIN, "trades", [trade, ...applied].slice(0, 50));
  await queryClient.invalidateQueries({ queryKey: SAVE_KEY });
  // The arrival may have a new id (when yours already had it).
  return (await listOwned()).find((x) => x.id === c.id) ?? (await listOwned()).find((x) => x.speciesId === c.speciesId && x.trainer?.id === c.trainer?.id) ?? null;
}

/**
 * Trades that went through while this game wasn't there to swap (Forgor closed mid-way): swapped
 * now, quietly, with a notice. Called when the connection starts.
 */
export async function recoverTrades() {
  const { me } = link();
  if (!me) return;
  const applied = await getPluginValue<string[]>(PLUGIN, "trades", []);
  for (const row of await duelsApi().doneTrades(me.id)) {
    if (applied.includes(row.id)) continue;
    const all = await duelsApi().events(row.id, 0);
    const agreed = agreement(all, row.challenger, row.opponent);
    const foe = row.challenger === me.id ? row.opponent : row.challenger;
    const given = agreed && checkCreature((agreed[me.id].body as { creature?: unknown }).creature);
    const got = agreed && checkCreature((agreed[foe].body as { creature?: unknown }).creature);
    if (!given || !got) continue;
    await apply(row.id, given.id, got);
    showNotice("Trade", `Your trade with ${await nameOf(foe)} went through: ${await name(given)} for ${await name(got)}.`);
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
const fast = () => localStorage.getItem("forgor.creatures.fast") === "1";

/** Why you can't trade now (null = you can): for the Trade button. */
export function whyNotTrade(): string | null {
  if (inBattle()) return "Finish your battle first";
  if (teamLocked()) return "A wild creature is out";
  return null;
}

/** Shown errors for the trade screen's buttons. */
export const tradeAction = (fn: () => Promise<unknown>) => void fn().catch((e: unknown) => showError(e, "Trade"));
