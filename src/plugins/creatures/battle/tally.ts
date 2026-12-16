import { emptyBattleTally, type BattleTally } from "../game/tally";

/**
 * Counts what evolutions need from a battle, straight from Showdown's log as the turns are played
 * (pure, cheap: a pass over the new lines only): critical hits your creatures land, damage and
 * recoil they take, moves they use, and which of them knocked the wild creature out. Only your
 * side (p1). Exact HP comes from Showdown's private split lines (the public copy after them is skipped).
 */

export interface TallyState {
  /** Your creature that's out (its id). */
  active: string | null;
  /** Your creatures' HP as last seen. */
  hp: Record<string, number>;
  /** What each of your creatures counted this battle. */
  byId: Record<string, BattleTally>;
}

export interface TallyNames {
  /** Your creature's id from a log ident ("p1a: Puddlepup"); null = not yours. */
  id: (ident: string) => string | null;
  /** A move's API name from Showdown's name ("Water Gun" → "water-gun"), for this creature; null = not one of its own (Struggle, a hidden move). */
  move: (id: string, shown: string) => string | null;
  /** The wild creature's species name. */
  foe: string;
}

const hpOf = (cond: string | undefined) => {
  const n = Number((cond ?? "").split(" ")[0].split("/")[0]);
  return Number.isFinite(n) ? n : null;
};

export function newTallyState(active: string | null, hp: Record<string, number>): TallyState {
  return { active, hp: { ...hp }, byId: {} };
}

/** Adds what these new log lines show to `state` (changed in place, and returned). */
export function countLines(state: TallyState, lines: readonly string[], names: TallyNames): TallyState {
  const of = (id: string) => (state.byId[id] ??= emptyBattleTally());
  let skip = 0;
  let afterSplit = false;
  for (const line of lines) {
    if (skip > 0) {
      skip--;
      continue;
    }
    if (afterSplit) {
      afterSplit = false;
      skip = 1;
    }
    if (!line.startsWith("|")) continue;
    const [, cmd, ...a] = line.split("|");
    const mine = a[0]?.startsWith("p1") ? names.id(a[0]) : null;
    switch (cmd) {
      case "split":
        afterSplit = true;
        break;
      case "switch":
      case "drag":
      case "replace":
        if (mine) {
          state.active = mine;
          const hp = hpOf(a[2]);
          if (hp !== null) state.hp[mine] = hp;
        }
        break;
      case "move":
        if (mine) {
          const move = names.move(mine, a[1] ?? "");
          if (move) of(mine).moves[move] = (of(mine).moves[move] ?? 0) + 1;
        }
        break;
      case "-crit":
        // A critical hit on the wild one: your creature that's out landed it.
        if (a[0]?.startsWith("p2") && state.active) of(state.active).crits++;
        break;
      case "-damage": {
        if (!mine) break;
        const hp = hpOf(a[1]);
        if (hp === null) break;
        const lost = Math.max(0, (state.hp[mine] ?? hp) - hp);
        state.hp[mine] = hp;
        if (a.some((x) => x.startsWith("[from]") && /recoil/i.test(x))) of(mine).recoil += lost;
        else of(mine).damage += lost;
        break;
      }
      case "-heal":
      case "-sethp": {
        const hp = mine ? hpOf(a[1]) : null;
        if (mine && hp !== null) state.hp[mine] = hp;
        break;
      }
      case "faint":
        if (mine) of(mine).fainted = true;
        else if (a[0]?.startsWith("p2") && state.active) of(state.active).defeated.push(names.foe);
        break;
    }
  }
  return state;
}
