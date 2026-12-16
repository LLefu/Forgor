import { create } from "zustand";
import { showError, showNotice } from "@/components/Toasts";
import { useUI } from "@/app/store";
import { queryClient } from "@/app/queries";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { addOwned, listOwned, releaseOwned, tradeOwned, type OwnedCreature } from "@/data/creatures";
import { duelsApi, type DuelEvent, type DuelRow } from "@/platform/creatureDuels";
import { EMPTY_OFFER, MAX_OFFER_ITEMS, agreement, arrived, checkOffer, offerIsEmpty, type ConfirmBody, type OfferBody, type OfferedItem, type TradeEvent } from "./game/trade";
import { loadBag, tradeBag, useBag } from "./bag";
import { itemName } from "./game/items";
import { evolveTraded, inBattle } from "./battleState";
import { inTurn, link, nameOf, useDuels } from "./duelState";
import { teamLocked } from "./encounterState";
import { SAVE_KEY, speciesName } from "./shared";
import { NO_LAYER, PLUGIN, dexFor, useCreatures } from "./state";
import { pluginView } from "../host";
import { NAME } from "./name";

/**
 * Trading between players (multiplayer, after duels; the user's ask: "the exact same systems as in
 * the games"). Asked for like a duel (Trade on a player's panel → a notification → Accept), in the
 * same sessions on the server (`kind: "trade"`). Then the games' link trade, with more in it (the
 * user's design): each offers at most one creature (team or PC), up to four item stacks from the bag
 * and coins, any of them left out (each starts with an empty offer, so a gift works too); sees the
 * other's offer (a creature's whole summary), and both say yes to that pair; any change is a new
 * offer and asks both again. Once both said yes, the server marks it done
 * (`trade-end`, which checks the yeses itself) and each game swaps on its own: yours leaves, theirs
 * takes its place (team slot or PC slot). Like the games: it keeps its original trainer, nickname
 * and level, its friendship starts again at its species' base value, it gets 1.5× experience as an
 * outsider, and species that evolve by trading evolve (held-item ones don't: no held items yet).
 * One trade per session.
 */

/** The other player gone from the lobby this long (closed Forgor) ends the session. */
const GONE_AFTER = 60_000;

export interface Offer extends OfferBody {
  event: number;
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
/** Offers being sent, one after another (each builds on the one before). */
let queue: Promise<unknown> = Promise.resolve();
let pending = 0;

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
  pending = 0;
  queue = Promise.resolve();
  useTrade.setState({ session: { row, foe, mine: null, theirs: null, myYes: false, theirYes: false, phase: "choosing", lines: [], received: null }, viewing: false });
  useCreatures.setState({ ...NO_LAYER, peek: null });
  useUI.getState().setView(pluginView(PLUGIN, "game"));
  live?.watch(row.id);
  window.clearInterval(timer);
  timer = window.setInterval(checkGone, 5_000);
  // An empty offer to start with: the other side can then give you something for nothing.
  await sendOffer({}).catch((e: unknown) => console.warn("[creatures] couldn't send the empty offer", e));
}

// ── Your side ───────────────────────────────────────────────────────────────

/** Drag data for offering: a creature from the team/PC (its id) or an item from the bag ({ name, id }). */
export const TRADE_CREATURE_DRAG = "application/x-forgor-creature-trade";
export const TRADE_ITEM_DRAG = "application/x-forgor-creature-trade-item";

/**
 * Changes your offer (what isn't named stays as it was); a new offer asks both again. It shows at
 * once (until the server answers, the offer has no event id yet: -1) and goes back if sending fails.
 */
function sendOffer(patch: Partial<OfferBody>): Promise<void> {
  const { me } = link();
  const s = useTrade.getState().session;
  if (!me || !s || s.phase !== "choosing") return Promise.resolve();
  const { event: _event, ...now } = s.mine ?? { event: 0, ...EMPTY_OFFER };
  const body: OfferBody = { ...now, ...patch };
  pending++;
  set({ mine: { event: -1, ...body }, myYes: false, theirYes: false });
  const duel = s.row.id;
  const run = queue.then(async () => {
    try {
      const event = await duelsApi().send(me, duel, "offer", body);
      pending--;
      take({ id: event, duelId: duel, sender: me.id, kind: "offer", body });
    } catch (e) {
      pending--;
      refresh();
      throw e;
    }
  });
  queue = run.catch(() => {});
  return run;
}

/** Offers one of your creatures or eggs (null = none); never your only hatched one. */
export async function offerCreature(id: string | null) {
  if (id === null) return sendOffer({ creature: null });
  if (useTrade.getState().session?.mine?.creature?.id === id) return;
  const owned = await listOwned();
  const c = owned.find((x) => x.id === id);
  if (!c) throw new Error(`That ${NAME} isn't in your save any more.`);
  if (!c.egg && !owned.some((x) => x.id !== id && !x.egg)) throw new Error(`You can't trade away your only ${NAME}.`);
  if (c.at.place === "daycare") throw new Error("Take it out of the daycare first.");
  const { at: _at, ...creature } = c;
  return sendOffer({ creature });
}

/** Adds `n` of an item from the bag to your offer (a stack of its own, up to four stacks). */
export async function offerItem(item: { name: string; id: number }, n = 1) {
  await loadBag();
  const s = useTrade.getState().session;
  const items = s?.mine?.items ?? [];
  const have = useBag.getState().items[item.name]?.count ?? 0;
  const now = items.find((i) => i.name === item.name)?.count ?? 0;
  if (now + n > have) throw new Error(have ? `You only have ${have}.` : "You don't have any.");
  if (!now && items.length >= MAX_OFFER_ITEMS) throw new Error(`At most ${MAX_OFFER_ITEMS} kinds of items in one trade.`);
  const next: OfferedItem[] = now ? items.map((i) => (i.name === item.name ? { ...i, count: now + n } : i)) : [...items, { name: item.name, id: item.id, count: n }];
  return sendOffer({ items: next });
}

/** Takes `n` of an item back out of your offer (all = the whole stack). */
export async function unofferItem(name: string, n: number | "all" = 1) {
  const items = useTrade.getState().session?.mine?.items ?? [];
  const next = items.flatMap((i) => (i.name !== name ? [i] : n === "all" || i.count <= n ? [] : [{ ...i, count: i.count - n }]));
  return sendOffer({ items: next });
}

/** The coins in your offer (no more than you have). */
export async function offerCoins(n: number) {
  await loadBag();
  const coins = Math.max(0, Math.floor(n));
  if (coins > useBag.getState().coins) throw new Error("You don't have that many coins.");
  if (coins === (useTrade.getState().session?.mine?.coins ?? 0)) return;
  return sendOffer({ coins });
}

/** Yes (or no) to trading your offer for theirs, as they are now. */
export async function confirmTrade(yes: boolean) {
  // After the offers still being sent: the yes is about those.
  await queue;
  const { me } = link();
  const s = useTrade.getState().session;
  if (!me || !s || s.phase !== "choosing" || !s.mine || !s.theirs || s.mine.event < 0) return;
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
  refresh();
}

/** What's offered and who said yes, from the events (your offer as shown while one is still being sent). */
function refresh() {
  const { me } = link();
  const s = useTrade.getState().session;
  if (!me || !s || s.phase !== "choosing") return;
  const latest = (sender: string, kind: string) => events.filter((x) => x.sender === sender && x.kind === kind).sort((a, b) => b.id - a.id)[0];
  const offerOf = (sender: string): Offer | null => {
    const o = latest(sender, "offer");
    const body = o && checkOffer(o.body);
    return o && body ? { event: o.id, ...body } : null;
  };
  const sending = pending > 0 && s.mine?.event === -1;
  const mine = sending ? s.mine : offerOf(me.id);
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

/** "Kit, 2 Potions and 500 coins" (nothing = "nothing"). */
async function describe(o: OfferBody): Promise<string> {
  const parts = [
    ...(o.creature ? [await name(o.creature)] : []),
    ...(await Promise.all(o.items.map(async (i) => `${i.count} ${await itemLabel(i, i.count)}`))),
    ...(o.coins ? [`${o.coins.toLocaleString("en-US")} coins`] : []),
  ];
  if (!parts.length) return "nothing";
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

async function itemLabel(i: OfferedItem, count: number) {
  const item = await dexFor(useCreatures.getState().api).get("item", i.id).catch(() => null);
  const label = item ? itemName(item) : i.name.replace(/-/g, " ");
  return count === 1 ? label : /(s|x|sh|ch)$/i.test(label) ? `${label}es` : /[^aeiou]y$/i.test(label) ? `${label.slice(0, -1)}ies` : `${label}s`;
}

/** The trade went through: what you gave leaves, what you got comes (the games' lines), then maybe it evolves. */
async function swap() {
  const s = useTrade.getState().session;
  const { me } = link();
  if (!s || !me) return;
  const agreed = agreement(events, s.row.challenger, s.row.opponent);
  const given = agreed && checkOffer(agreed[me.id].body);
  const got = agreed && checkOffer(agreed[s.foe.id].body);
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
    const gave = await describe(given);
    await say(given.creature && offerIsEmpty({ ...given, creature: null }) ? `You sent ${gave} to ${s.foe.name}. Goodbye, ${gave}!` : `You sent ${gave} to ${s.foe.name}.`);
    const received = await apply(s.row.id, given, got);
    await say(`${s.foe.name} sent over ${await describe(got)}.`);
    if (got.creature) await say(`Take good care of ${await name(got.creature)}!`);
    set({ received });
    if (received) {
      const partner = given.creature
        ? await dexFor(useCreatures.getState().api)
            .get("pokemon-species", given.creature.speciesId)
            .then((x) => x.name)
            .catch(() => null)
        : null;
      await evolveTraded(received.id, partner, say).catch((e: unknown) => showError(e, "Evolving"));
    }
  } catch (e) {
    showError(e, "Trade");
  } finally {
    set({ phase: "done" });
  }
}

/**
 * Does the trade in the save and the bag, once per trade (a restart mid-way may try again): the
 * creature that came takes the given one's place (or the first free one; a creature given for
 * nothing leaves), items and coins move. Returns the creature that came.
 */
async function apply(trade: string, given: OfferBody, got: OfferBody): Promise<OwnedCreature | null> {
  const applied = await getPluginValue<string[]>(PLUGIN, "trades", []);
  if (applied.includes(trade)) return null;
  await setPluginValue(PLUGIN, "trades", [trade, ...applied].slice(0, 50));
  await tradeBag(given, got);
  let arrival: OwnedCreature | null = null;
  if (got.creature) {
    const base = await dexFor(useCreatures.getState().api)
      .get("pokemon-species", got.creature.speciesId)
      .then((x) => x.base_happiness ?? 50)
      .catch(() => 50);
    arrival = arrived(got.creature, base);
    if (given.creature) await tradeOwned(given.creature.id, arrival);
    else await addOwned((await listOwned()).some((x) => x.id === arrival!.id) ? { ...arrival, id: crypto.randomUUID() } : arrival);
  } else if (given.creature) await releaseOwned(given.creature.id);
  await queryClient.invalidateQueries({ queryKey: SAVE_KEY });
  if (!arrival) return null;
  const c = arrival;
  // The arrival may have a new id (when yours already had it).
  const owned = await listOwned();
  return owned.find((x) => x.id === c.id) ?? owned.find((x) => x.speciesId === c.speciesId && x.trainer?.id === c.trainer?.id) ?? null;
}

/**
 * Trades that went through while this game wasn't there to swap (Forgor closed mid-way): done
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
    const given = agreed && checkOffer(agreed[me.id].body);
    const got = agreed && checkOffer(agreed[foe].body);
    if (!given || !got) continue;
    await apply(row.id, given, got);
    showNotice("Trade", `Your trade with ${await nameOf(foe)} went through: ${await describe(given)} for ${await describe(got)}.`);
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
const fast = () => localStorage.getItem("forgor.creatures.fast") === "1";

/** Why you can't trade now (null = you can): for the Trade button. */
export function whyNotTrade(): string | null {
  if (inBattle()) return "Finish your battle first";
  if (teamLocked()) return `A wild ${NAME} is out`;
  return null;
}

/** Shown errors for the trade screen's buttons. */
export const tradeAction = (fn: () => Promise<unknown>) => void fn().catch((e: unknown) => showError(e, "Trade"));
