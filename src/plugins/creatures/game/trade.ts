// Trading between players (the games' link trade), the parts without the network: what an offer
// may hold, when both players have agreed, and what changes for a creature that arrives.
// Pure: the server function checks the same things (supabase/functions/_shared/creatures.ts).

import { MAX_FRIENDSHIP, type OwnedCreature } from "@/data/creatures";
import { MAX_EV, MAX_EV_TOTAL, MAX_IV, MAX_LEVEL, MAX_MOVES, STAT_NAMES } from "./rules";

/** One event of a trade session, as the server keeps them (offer / confirm). */
export interface TradeEvent {
  id: number;
  sender: string;
  kind: string;
  body: unknown;
}

/** An offer: the creature as it is in its owner's save (no place). */
export interface OfferBody {
  creature: OwnedCreature;
}

/** Yes to trading this offer of yours (`mine`) for that one of theirs (`theirs`): their event ids. */
export interface ConfirmBody {
  yes: boolean;
  mine: number;
  theirs: number;
}

const int = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const text = (v: unknown, max: number) => typeof v === "string" && v.length > 0 && v.length <= max;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A creature that came from another player, checked field by field and rebuilt from what's known
 * (anything else is dropped); null when it isn't a creature a save could hold.
 */
export function checkCreature(v: unknown): OwnedCreature | null {
  if (!v || typeof v !== "object") return null;
  const c = v as Record<string, unknown>;
  const stats = (s: unknown, max: number, total: number) => {
    if (!s || typeof s !== "object") return null;
    const o = s as Record<string, unknown>;
    if (!STAT_NAMES.every((k) => int(o[k], 0, max))) return null;
    const out = Object.fromEntries(STAT_NAMES.map((k) => [k, o[k] as number])) as OwnedCreature["ivs"];
    return STAT_NAMES.reduce((a, k) => a + out[k], 0) <= total ? out : null;
  };
  const ivs = stats(c.ivs, MAX_IV, MAX_IV * 6);
  const evs = stats(c.evs, MAX_EV, MAX_EV_TOTAL);
  const moves = Array.isArray(c.moves) && c.moves.length >= 1 && c.moves.length <= MAX_MOVES ? c.moves : null;
  const okMoves = moves?.every((m) => {
    const x = m as Record<string, unknown>;
    return x && text(x.name, 60) && int(x.maxPp, 1, 64) && int(x.pp, 0, x.maxPp as number);
  });
  const t = c.trainer as Record<string, unknown> | null | undefined;
  const trainer = t && typeof t === "object" && typeof t.id === "string" && UUID.test(t.id) && text(t.name, 12) && int(t.number, 0, 999_999) ? { id: t.id.toLowerCase(), name: t.name as string, number: t.number as number } : null;
  if (
    typeof c.id !== "string" ||
    !UUID.test(c.id) ||
    !int(c.speciesId, 1, 100_000) ||
    !int(c.pokemonId, 1, 1_000_000) ||
    !(c.formId === null || c.formId === undefined || int(c.formId, 1, 1_000_000)) ||
    !int(c.level, 1, MAX_LEVEL) ||
    !int(c.xp, 0, 10_000_000) ||
    !text(c.nature, 40) ||
    !text(c.ability, 60) ||
    !(c.gender === "male" || c.gender === "female" || c.gender === null) ||
    !ivs ||
    !evs ||
    !moves ||
    !okMoves ||
    !int(c.hp, 0, 10_000) ||
    !(c.status === null || (typeof c.status === "string" && ["brn", "par", "slp", "frz", "psn", "tox"].includes(c.status))) ||
    !int(c.size, 0, 255) ||
    !int(c.friendship, 0, MAX_FRIENDSHIP) ||
    !text(c.ball, 40) ||
    !trainer
  )
    return null;
  const nickname = typeof c.nickname === "string" ? c.nickname.trim().slice(0, 24) || null : null;
  return {
    id: c.id.toLowerCase(),
    speciesId: c.speciesId as number,
    pokemonId: c.pokemonId as number,
    formId: (c.formId as number | null | undefined) ?? null,
    nickname,
    level: c.level as number,
    xp: c.xp as number,
    nature: c.nature as string,
    ability: c.ability as string,
    gender: c.gender as OwnedCreature["gender"],
    shiny: c.shiny === true,
    ivs,
    evs,
    moves: moves.map((m) => {
      const x = m as { name: string; pp: number; maxPp: number };
      return { name: x.name, pp: x.pp, maxPp: x.maxPp };
    }),
    hp: c.hp as number,
    status: (c.status as string | null) ?? null,
    size: c.size as number,
    friendship: c.friendship as number,
    ball: c.ball as string,
    hiddenAbility: c.hiddenAbility === true,
    trainer,
    caughtAt: typeof c.caughtAt === "string" && !Number.isNaN(Date.parse(c.caughtAt)) ? c.caughtAt : new Date().toISOString(),
    origin: c.origin === "starter" || c.origin === "wild" ? c.origin : "debug",
  };
}

/**
 * The trade both players said yes to, from a session's events: each one's latest offer, and each
 * one's latest confirm saying yes to exactly those two. A newer offer makes older yeses count for
 * nothing (the games: changing your pick asks both again). null = not agreed (yet).
 */
export function agreement(events: TradeEvent[], a: string, b: string): { [player: string]: TradeEvent } | null {
  const offer = new Map<string, TradeEvent>();
  const confirm = new Map<string, TradeEvent>();
  for (const e of [...events].sort((x, y) => x.id - y.id)) {
    if (e.sender !== a && e.sender !== b) continue;
    if (e.kind === "offer") offer.set(e.sender, e);
    if (e.kind === "confirm") confirm.set(e.sender, e);
  }
  const fits = (me: string, them: string) => {
    const c = confirm.get(me)?.body as Partial<ConfirmBody> | undefined;
    return !!c && c.yes === true && c.mine === offer.get(me)?.id && c.theirs === offer.get(them)?.id;
  };
  if (!offer.has(a) || !offer.has(b) || !fits(a, b) || !fits(b, a)) return null;
  return { [a]: offer.get(a)!, [b]: offer.get(b)! };
}

/**
 * A creature that just arrived: like the games, its friendship starts again at its species' base
 * value (`baseFriendship`); everything else (its original trainer, nickname, level…) comes along.
 */
export function arrived(c: OwnedCreature, baseFriendship: number): OwnedCreature {
  return { ...c, friendship: Math.max(0, Math.min(MAX_FRIENDSHIP, baseFriendship)) };
}

/** Someone else is its original trainer: it gets the outsiders' experience boost. */
export const isOutsider = (c: Pick<OwnedCreature, "trainer">, me: string | undefined) => !!c.trainer && !!me && c.trainer.id !== me;
