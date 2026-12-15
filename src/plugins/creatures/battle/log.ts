/**
 * Pokémon Showdown's battle protocol (`|move|p1a: Emberkit|Ember|p2a: …`) as
 * sentences, in the main games' wording. Only what a player reads is said:
 * HP shows in the bars, so damage lines are left out unless they come from
 * something (a burn, recoil). The engine sends private and public copies of
 * some lines after `|split|`; the first (private, exact) one is read.
 */

const STATS: Record<string, string> = {
  atk: "Attack",
  def: "Defense",
  spa: "Sp. Atk",
  spd: "Sp. Def",
  spe: "Speed",
  accuracy: "accuracy",
  evasion: "evasiveness",
};

const STATUS_START: Record<string, string> = {
  brn: "was burned!",
  par: "is paralyzed, so it may be unable to move!",
  slp: "fell asleep!",
  frz: "was frozen solid!",
  psn: "was poisoned!",
  tox: "was badly poisoned!",
};

const STATUS_HURT: Record<string, string> = { brn: "was hurt by its burn!", psn: "was hurt by poison!", tox: "was hurt by poison!" };

const effectName = (s: string | undefined) => (s ?? "").replace(/^(move|ability|item): /, "");

export interface LogNames {
  /** A Showdown name ("p1a: Emberkit") as it reads at the start of a sentence and inside one. */
  (who: string, start: boolean): string;
}

/** "p2a: Puddlepup" → "The wild Puddlepup" / "the wild Puddlepup"; your own by name. */
export const defaultNames: LogNames = (who, start) => {
  const [side, name = who] = who.split(": ");
  if (side.startsWith("p2")) return `${start ? "The" : "the"} wild ${name}`;
  return name;
};

/** A duel's names: the other player's creatures are "the opposing …", like the games. */
export const duelNames: LogNames = (who, start) => {
  const [side, name = who] = who.split(": ");
  if (side.startsWith("p2")) return `${start ? "The" : "the"} opposing ${name}`;
  return name;
};

/**
 * The log as player 2 sees it: p1 and p2 swapped everywhere a side is named
 * (`p2a: …`, `|split|p2`, `[of] p1a: …`), so the formatter's "you" is always p1.
 */
export const swapSides = (lines: string[]) => lines.map((l) => l.replace(/(^|[|\s])p([12])([a-z]?)(?=[:|]|$)/g, (_, pre: string, n: string, pos: string) => `${pre}p${n === "1" ? "2" : "1"}${pos}`));

/** Showdown's details ("Emberkit, L12, F, shiny") → level and gender. */
function details(s: string | undefined) {
  const parts = (s ?? "").split(", ");
  const level = Number(parts.find((p) => /^L\d+$/.test(p))?.slice(1) ?? 100);
  const gender = parts.includes("F") ? ("female" as const) : parts.includes("M") ? ("male" as const) : null;
  return { level, gender };
}

/** What one moment of a battle shows: a line of text, an HP bar moving, a creature sent out, the ball. */
export type Step =
  | { text: string }
  | { hp: { side: "p1" | "p2"; hp: number; maxHp: number | null; status: string | null } }
  | { switchIn: { name: string; hp: number; maxHp: number | null; status: string | null; side?: "p1" | "p2"; level?: number; gender?: "male" | "female" | null; look?: unknown } }
  | { ball: "throw" | "shake" | "caught" | "free" };

export const stepTexts = (steps: Step[]) => steps.flatMap((s) => ("text" in s ? [s.text] : []));

/** "21/29 brn" or "0 fnt" → numbers and a status. */
function condition(s: string | undefined) {
  const [amount = "", status] = (s ?? "").split(" ");
  const [hp, max] = amount.split("/").map(Number);
  return { hp: Number.isFinite(hp) ? hp : 0, maxHp: Number.isFinite(max) ? max : null, status: status && status !== "fnt" ? status : null };
}

export function formatLog(lines: string[], names: LogNames = defaultNames, hidden: Set<string> = new Set()): string[] {
  return stepTexts(formatSteps(lines, names, hidden));
}

/** `foe`: a duel's other player (their switch-ins are shown and said: "Misty sent out Emberkit!"). */
export function formatSteps(lines: string[], names: LogNames = defaultNames, hidden: Set<string> = new Set(), foe?: string): Step[] {
  const out: Step[] = [];
  let skip = 0;
  let afterSplit = false;
  for (const line of lines) {
    if (skip > 0) {
      skip--;
      continue;
    }
    if (afterSplit) {
      afterSplit = false;
      skip = 1; // the public copy that follows
    }
    if (!line.startsWith("|")) continue;
    const [, cmd, ...a] = line.split("|");
    const kv = (key: string) => a.find((x) => x.startsWith(`[${key}]`))?.slice(key.length + 2).trim();
    const who = (s: string | undefined, start = true) => (s ? names(s, start) : "");
    const say = (text: string) => out.push({ text });
    const hp = (who: string | undefined, cond: string | undefined) => {
      if (!who) return;
      out.push({ hp: { side: who.startsWith("p2") ? "p2" : "p1", ...condition(cond) } });
    };
    switch (cmd) {
      case "split":
        afterSplit = true;
        break;
      case "move":
        if (hidden.has(a[1])) break;
        say(`${who(a[0])} used ${a[1]}!`);
        break;
      case "cant":
        if (hidden.has(a[2] ?? "")) break;
        if (a[1] === "slp") say(`${who(a[0])} is fast asleep.`);
        else if (a[1] === "par") say(`${who(a[0])} is paralyzed! It can't move!`);
        else if (a[1] === "frz") say(`${who(a[0])} is frozen solid!`);
        else if (a[1] === "flinch") say(`${who(a[0])} flinched and couldn't move!`);
        else if (a[1] === "recharge") say(`${who(a[0])} must recharge!`);
        else if (a[1] !== "nopp") say(`${who(a[0])} can't move!`);
        break;
      case "-damage": {
        const from = kv("from");
        hp(a[0], a[1]);
        if (!from) break;
        if (STATUS_HURT[from]) say(`${who(a[0])} ${STATUS_HURT[from]}`);
        else if (from === "Recoil") say(`${who(a[0])} was damaged by the recoil!`);
        else if (from === "confusion") say(`It hurt itself in its confusion!`);
        else say(`${who(a[0])} was hurt by ${effectName(from)}!`);
        break;
      }
      case "-heal": {
        const from = kv("from");
        hp(a[0], a[1]);
        if (from === "drain") say(`${who(kv("of"))} had its energy drained!`);
        else if (from) say(`${who(a[0])} restored HP using its ${effectName(from)}!`);
        else say(`${who(a[0])} regained health!`);
        break;
      }
      case "-supereffective":
        say("It's super effective!");
        break;
      case "-resisted":
        say("It's not very effective…");
        break;
      case "-immune":
        say(`It doesn't affect ${who(a[0], false)}…`);
        break;
      case "-crit":
        say("A critical hit!");
        break;
      case "-miss":
        say(`${who(a[1] || a[0])} avoided the attack!`);
        break;
      case "-fail":
        say("But it failed!");
        break;
      case "-status":
        out.push({ hp: { side: a[0].startsWith("p2") ? "p2" : "p1", hp: -1, maxHp: null, status: a[1] } });
        if (STATUS_START[a[1]]) say(`${who(a[0])} ${STATUS_START[a[1]]}`);
        break;
      case "-curestatus":
        out.push({ hp: { side: a[0].startsWith("p2") ? "p2" : "p1", hp: -1, maxHp: null, status: null } });
        if (a[1] === "slp") say(`${who(a[0])} woke up!`);
        else if (a[1] === "frz") say(`${who(a[0])} thawed out!`);
        else say(`${who(a[0])} was cured!`);
        break;
      case "-boost":
      case "-unboost": {
        const n = Number(a[2]);
        const stat = STATS[a[1]] ?? a[1];
        const up = cmd === "-boost";
        if (n === 0) say(`${who(a[0])}'s ${stat} won't go any ${up ? "higher" : "lower"}!`);
        else say(`${who(a[0])}'s ${stat} ${up ? (n >= 3 ? "rose drastically" : n === 2 ? "rose sharply" : "rose") : n >= 3 ? "severely fell" : n === 2 ? "harshly fell" : "fell"}!`);
        break;
      }
      case "-start":
        if (a[1] === "confusion") say(`${who(a[0])} became confused!`);
        else if (effectName(a[1]) === "Leech Seed") say(`${who(a[0])} was seeded!`);
        break;
      case "-end":
        if (a[1] === "confusion") say(`${who(a[0])} snapped out of its confusion!`);
        break;
      case "-activate":
        if (a[1] === "confusion") say(`${who(a[0])} is confused!`);
        break;
      case "-hitcount":
        say(`It hit ${a[1]} time${a[1] === "1" ? "" : "s"}!`);
        break;
      case "-ability":
        say(`[${who(a[0])}'s ${a[1]}]`);
        break;
      case "-message":
        say(a[0]);
        break;
      case "faint":
        say(`${who(a[0])} fainted!`);
        break;
      case "switch":
      case "drag":
        if (a[0].startsWith("p1")) {
          const name = a[0].split(": ")[1];
          out.push({ switchIn: { name, ...condition(a[2]), ...(foe !== undefined ? { side: "p1" as const, ...details(a[1]) } : {}) } });
          say(`Go! ${name}!`);
        } else if (foe !== undefined) {
          const name = a[0].split(": ")[1];
          out.push({ switchIn: { name, ...condition(a[2]), side: "p2", ...details(a[1]) } });
          say(cmd === "drag" ? `${who(a[0])} was dragged out!` : `${foe} sent out ${name}!`);
        }
        break;
    }
  }
  return out;
}
