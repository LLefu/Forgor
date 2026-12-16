/**
 * Pokémon Showdown's battle protocol (`|move|p1a: Emberkit|Ember|p2a: …`) as
 * sentences, in the main games' wording. Only what a player reads is said:
 * HP shows in the bars, so damage lines are left out unless they come from
 * something (a burn, recoil). The engine sends private and public copies of
 * some lines after `|split|`; the first (private, exact) one is read.
 */

import type { FieldChange } from "./field";
import { NAME } from "../name";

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

/** The weather's lines, by Showdown id: starting, going on (each turn), stopping. */
const WEATHER_TEXT: Record<string, [string, string, string]> = {
  raindance: ["It started to rain!", "Rain continues to fall.", "The rain stopped."],
  primordialsea: ["A heavy rain began to fall!", "The heavy rain continues to fall.", "The heavy rain has lifted!"],
  sunnyday: ["The sunlight turned harsh!", "The sunlight is strong.", "The harsh sunlight faded."],
  desolateland: ["The sunlight turned extremely harsh!", "The sunlight is extremely harsh.", "The extremely harsh sunlight faded!"],
  sandstorm: ["A sandstorm kicked up!", "The sandstorm is raging.", "The sandstorm subsided."],
  hail: ["It started to hail!", "Hail continues to fall.", "The hail stopped."],
  snow: ["It started to snow!", "Snow continues to fall.", "The snow stopped."],
  deltastream: [`Mysterious strong winds are protecting Flying-type ${NAME}!`, "The mysterious strong winds blow on regardless.", "The mysterious strong winds have dissipated!"],
};

/** Terrains and "rooms": starting and ending (`$` = the creature that started it). */
const FIELD_TEXT: Record<string, [string, string]> = {
  electricterrain: ["An electric current ran across the battlefield!", "The electricity disappeared from the battlefield."],
  grassyterrain: ["Grass grew to cover the battlefield!", "The grass disappeared from the battlefield."],
  mistyterrain: ["Mist swirled around the battlefield!", "The mist disappeared from the battlefield."],
  psychicterrain: ["The battlefield got weird!", "The weirdness disappeared from the battlefield!"],
  trickroom: ["$ twisted the dimensions!", "The twisted dimensions returned to normal!"],
  gravity: ["Gravity intensified!", "Gravity returned to normal!"],
  magicroom: [`It created a bizarre area in which ${NAME}'s held items lose their effects!`, "Magic Room wore off, and held items' effects returned to normal!"],
  wonderroom: ["It created a bizarre area in which Defense and Sp. Def stats are swapped!", "Wonder Room wore off, and Defense and Sp. Def stats returned to normal!"],
  mudsport: ["Electricity's power was weakened!", "The effects of Mud Sport have faded."],
  watersport: ["Fire's power was weakened!", "The effects of Water Sport have faded."],
};

/** A side's screens and hazards: starting and ending (`#` = "your team" / "the opposing team"). */
const SIDE_TEXT: Record<string, [string, string]> = {
  reflect: ["Reflect made # stronger against physical moves!", "#'s Reflect wore off!"],
  lightscreen: ["Light Screen made # stronger against special moves!", "#'s Light Screen wore off!"],
  auroraveil: ["Aurora Veil made # stronger against physical and special moves!", "#'s Aurora Veil wore off!"],
  safeguard: ["# cloaked itself in a mystical veil!", "# is no longer protected by Safeguard!"],
  mist: ["# became shrouded in mist!", "# is no longer protected by mist!"],
  tailwind: ["The Tailwind blew from behind #!", "#'s Tailwind petered out!"],
  spikes: ["Spikes were scattered on the ground all around #!", "The spikes disappeared from the ground around #!"],
  toxicspikes: ["Poison spikes were scattered on the ground all around #!", "The poison spikes disappeared from the ground around #!"],
  stealthrock: ["Pointed stones float in the air around #!", "The pointed stones disappeared from around #!"],
  stickyweb: ["A sticky web has been laid out on the ground around #!", "The sticky web has disappeared from the ground around #!"],
};

/** Damage from the field, said the games' way (`$` = who was hurt), with the animation that goes with it. */
const FIELD_HURT: Record<string, [string, string]> = {
  sandstorm: ["$ is buffeted by the sandstorm!", "sandhurt"],
  hail: ["$ is pelted by hail!", "hailhurt"],
  stealthrock: ["Pointed stones dug into $!", "rockhurt"],
  spikes: ["$ is hurt by the spikes!", "spikehurt"],
};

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
  | { ball: "throw" | "shake" | "caught" | "free" }
  | { anim: AnimStep }
  /** What lasts on the field changes (weather, terrain, a side's screens and hazards, a substitute): battle/field.ts. */
  | { field: FieldChange };

/**
 * An animation to play (Showdown's own, battle/anims): a move's (`move`; `prepare` = a two-turn
 * move's first turn; `residual` = what it does later: Wish's healing), a generic one (`other`:
 * heal, leech, bound, consume, itemoff, selfstatus, and Forgor's own: statup, statdown,
 * substitute, transform, sandhurt…) or a status one (`status`: brn, psn, par, frz, slp, flinch,
 * confused, confusedselfhit, attracted, cursed), by Showdown id, from one side's creature at the
 * other's (`to`; null = itself). `miss`: the move missed, it flies past.
 */
export interface AnimStep {
  kind: "move" | "prepare" | "residual" | "other" | "status";
  id: string;
  from: "p1" | "p2";
  to: "p1" | "p2" | null;
  miss?: boolean;
}

/** Showdown's ids: "Water Gun" → "watergun". */
export const toId = (s: string | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Status animations Showdown plays when a creature can't move (`cant`). */
const CANT_ANIMS = new Set(["slp", "par", "frz", "flinch", "attracted"]);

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

/**
 * `foe`: a duel's other player (their switch-ins are shown and said: "Misty sent out Emberkit!").
 * `weather`: the weather before these lines, kept up to date (its end line names it: "The rain
 * stopped."); the caller keeps one across turns.
 */
export function formatSteps(lines: string[], names: LogNames = defaultNames, hidden: Set<string> = new Set(), foe?: string, weather: { weather: string | null } = { weather: null }): Step[] {
  const out: Step[] = [];
  /** A stat change's arrows play once per creature in a row (Dragon Dance raises two stats). */
  let lastBoost = "";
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
    const sideOf = (s: string | undefined) => (s?.startsWith("p2") ? ("p2" as const) : ("p1" as const));
    const anim = (kind: AnimStep["kind"], id: string, from: string | undefined, to: string | undefined | null, miss?: boolean) => {
      if (from && id) out.push({ anim: { kind, id, from: sideOf(from), to: to ? sideOf(to) : null, ...(miss ? { miss: true } : {}) } });
    };
    const flag = (key: string) => a.some((x) => x === `[${key}]` || x.startsWith(`[${key}] `));
    const hp = (who: string | undefined, cond: string | undefined) => {
      if (!who) return;
      out.push({ hp: { side: who.startsWith("p2") ? "p2" : "p1", ...condition(cond) } });
    };
    const field = (change: FieldChange) => out.push({ field: change });
    /** "Your team" / "the opposing team", in a side's line. */
    const team = (text: string, side: string | undefined) =>
      text.replace(/(^|.)#/g, (_, before: string) => {
        const start = before === "";
        return before + (sideOf(side) === "p1" ? (start ? "Your team" : "your team") : start ? "The opposing team" : "the opposing team");
      });
    const byAbility = () => {
      const from = kv("from");
      if (from?.startsWith("ability: ")) say(`[${who(kv("of") || a[0])}'s ${effectName(from)}]`);
    };
    if (cmd !== "-boost" && cmd !== "-unboost") lastBoost = "";
    switch (cmd) {
      case "split":
        afterSplit = true;
        break;
      case "move": {
        if (hidden.has(a[1])) break;
        say(`${who(a[0])} used ${a[1]}!`);
        // Like Showdown's client: no animation for [still] / [notarget]; [anim] plays another move's.
        if (flag("still") || flag("notarget")) break;
        const target = a[2] && a[2].startsWith("p") ? a[2] : a[0].startsWith("p2") ? "p1a" : "p2a";
        anim("move", toId(kv("anim") || a[1]), a[0], target, flag("miss"));
        break;
      }
      case "-prepare":
        anim("prepare", toId(a[1]), a[0], a[2] || (a[0].startsWith("p2") ? "p1a" : "p2a"));
        break;
      case "cant":
        if (hidden.has(a[2] ?? "")) break;
        if (CANT_ANIMS.has(toId(effectName(a[1])))) anim("status", toId(effectName(a[1])), a[0], null);
        else if (a[1] === "recharge") anim("other", "selfstatus", a[0], null);
        if (a[1] === "slp") say(`${who(a[0])} is fast asleep.`);
        else if (a[1] === "par") say(`${who(a[0])} is paralyzed! It can't move!`);
        else if (a[1] === "frz") say(`${who(a[0])} is frozen solid!`);
        else if (a[1] === "flinch") say(`${who(a[0])} flinched and couldn't move!`);
        else if (a[1] === "recharge") say(`${who(a[0])} must recharge!`);
        else if (a[1] !== "nopp") say(`${who(a[0])} can't move!`);
        break;
      case "-damage": {
        const from = kv("from");
        const fromId = toId(effectName(from));
        if (fromId === "brn") anim("status", "brn", a[0], null);
        else if (fromId === "psn" || fromId === "tox") anim("status", "psn", a[0], null);
        else if (fromId === "curse" || fromId === "baddreams") anim("status", "cursed", a[0], null);
        else if (fromId === "confusion") anim("status", "confusedselfhit", a[0], null);
        else if (fromId === "leechseed") anim("other", "leech", kv("of") || (a[0].startsWith("p2") ? "p1a" : "p2a"), a[0]);
        else if (fromId === "bind" || fromId === "wrap") anim("other", "bound", a[0], null);
        else if (FIELD_HURT[fromId]) anim("other", FIELD_HURT[fromId][1], a[0], null);
        hp(a[0], a[1]);
        if (!from) break;
        if (FIELD_HURT[fromId]) {
          const text = FIELD_HURT[fromId][0];
          say(text.replace("$", who(a[0], text.startsWith("$"))));
        }
        else if (STATUS_HURT[from]) say(`${who(a[0])} ${STATUS_HURT[from]}`);
        else if (from === "Recoil") say(`${who(a[0])} was damaged by the recoil!`);
        else if (from === "confusion") say(`It hurt itself in its confusion!`);
        else say(`${who(a[0])} was hurt by ${effectName(from)}!`);
        break;
      }
      case "-heal": {
        const from = kv("from");
        const fromId = toId(effectName(from));
        // Like Showdown's client: Wish and Healing Wish play their own healing first.
        if (fromId === "wish" || fromId === "healingwish" || fromId === "lunardance") anim("residual", fromId === "wish" ? "wish" : "healingwish", a[0], null);
        anim("other", "heal", a[0], null);
        hp(a[0], a[1]);
        if (from === "drain") say(`${who(kv("of"))} had its energy drained!`);
        else if (fromId === "wish") say(kv("wisher") ? `${kv("wisher")}'s wish came true!` : "The wish came true!");
        else if (fromId === "healingwish") say(`The healing wish came true for ${who(a[0], false)}!`);
        else if (fromId === "lunardance") say(`${who(a[0])} became cloaked in mystical moonlight!`);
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
        if (["brn", "par", "frz", "psn"].includes(a[1])) anim("status", a[1], a[0], null);
        else if (a[1] === "tox") anim("status", "psn", a[0], null);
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
        if (n > 0 && lastBoost !== `${cmd}|${a[0]}`) anim("other", up ? "statup" : "statdown", a[0], null);
        lastBoost = `${cmd}|${a[0]}`;
        if (n === 0) say(`${who(a[0])}'s ${stat} won't go any ${up ? "higher" : "lower"}!`);
        else say(`${who(a[0])}'s ${stat} ${up ? (n >= 3 ? "rose drastically" : n === 2 ? "rose sharply" : "rose") : n >= 3 ? "severely fell" : n === 2 ? "harshly fell" : "fell"}!`);
        break;
      }
      case "-start": {
        const id = toId(effectName(a[1]));
        if (a[1] === "confusion" && !flag("already")) anim("status", "confused", a[0], null);
        else if (id === "attract") anim("status", "attracted", a[0], null);
        else if (id === "substitute") {
          anim("other", "substitute", a[0], null);
          field({ side: sideOf(a[0]), id: "substitute", on: true });
        } else if (id === "bide") anim("other", "bidecharge", a[0], null);
        if (a[1] === "confusion") say(`${who(a[0])} became confused!`);
        else if (effectName(a[1]) === "Leech Seed") say(`${who(a[0])} was seeded!`);
        else if (id === "substitute") say(`${who(a[0])} put in a substitute!`);
        break;
      }
      case "-end": {
        const id = toId(effectName(a[1]));
        if (a[1] === "confusion") say(`${who(a[0])} snapped out of its confusion!`);
        else if (id === "substitute") {
          anim("other", "subfade", a[0], null);
          field({ side: sideOf(a[0]), id: "substitute", on: false });
          say(`${who(a[0])}'s substitute faded!`);
        } else if (id === "bide") anim("other", "bideunleash", a[0], null);
        else if (id === "futuresight" || id === "doomdesire") anim("other", `${id}hit`, a[0], null);
        break;
      }
      case "-activate": {
        const id = toId(effectName(a[1]));
        if (a[1] === "confusion") say(`${who(a[0])} is confused!`);
        else if (id === "substitute" && flag("damage")) say(`The substitute took damage for ${who(a[0], false)}!`);
        else if (id === "bide") anim("other", "bidecharge", a[0], null);
        else if (id === "stickyweb") {
          anim("other", "webhit", a[0], null);
          say(`${who(a[0])} was caught in a sticky web!`);
        }
        break;
      }
      case "-singleturn":
        if (toId(effectName(a[1])) === "beakblast") anim("other", "bidecharge", a[0], null);
        break;
      case "-clearpositiveboost":
        if (toId(effectName(a[2])) === "spectralthief") anim("other", "spectralthiefboost", a[1], a[0]);
        break;
      case "-transform":
        anim("other", "transform", a[0], null);
        field({ side: sideOf(a[0]), id: "transform", on: true });
        say(`${who(a[0])} transformed into ${who(a[1], false)}!`);
        break;
      case "-weather": {
        const id = toId(a[0]);
        if (id === "none" || !id) {
          const was = weather.weather;
          weather.weather = null;
          field({ weather: null });
          if (was && WEATHER_TEXT[was]) say(WEATHER_TEXT[was][2]);
          break;
        }
        if (!WEATHER_TEXT[id]) break;
        if (flag("upkeep")) {
          weather.weather = id;
          say(WEATHER_TEXT[id][1]);
          break;
        }
        byAbility();
        weather.weather = id;
        field({ weather: id });
        say(WEATHER_TEXT[id][0]);
        break;
      }
      case "-fieldstart":
      case "-fieldend": {
        const id = toId(effectName(a[0]));
        const text = FIELD_TEXT[id];
        if (!text) break;
        const on = cmd === "-fieldstart";
        if (on) byAbility();
        field(id.endsWith("terrain") ? { terrain: on ? id : null } : { room: id, on });
        // Like Showdown's client: Gravity pulls every creature down as it starts.
        if (on && id === "gravity") {
          anim("other", "gravity", "p1a", null);
          anim("other", "gravity", "p2a", null);
        }
        say((on ? text[0] : text[1]).replace("$", who(kv("of")) || "It"));
        break;
      }
      case "-sidestart":
      case "-sideend": {
        const id = toId(effectName(a[1]));
        const text = SIDE_TEXT[id];
        if (!text) break;
        const on = cmd === "-sidestart";
        field({ side: sideOf(a[0]), id, on });
        say(team(on ? text[0] : text[1], a[0]));
        break;
      }
      case "-swapsideconditions":
        field({ swap: true });
        say("The effects on both sides of the field were swapped!");
        break;
      case "-enditem":
        if (flag("eat")) anim("other", "consume", a[0], null);
        else if (toId(effectName(kv("from"))) === "knockoff") anim("other", "itemoff", a[0], null);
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
        field({ leave: sideOf(a[0]) });
        say(`${who(a[0])} fainted!`);
        break;
      case "switch":
      case "drag":
        field({ leave: sideOf(a[0]) });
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
