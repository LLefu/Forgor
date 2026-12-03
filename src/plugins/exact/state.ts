import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { showError } from "@/components/Toasts";
import { confirmDialog } from "@/components/ConfirmDialog";
import { track } from "@/app/aiTasks";
import { useUI } from "@/app/store";
import { todayStr } from "@/lib/dates";
import { cancelExact, exactStatus, installSkill, pickSkillFile, runExact, type ExactStatus } from "@/platform/exact";
import { pluginView } from "../host";
import { applyEvent, type Connector, type Entry } from "./stream";
import { forgorContext, isoWeek, workWeek } from "./context";
import { unpackSkill } from "./skill";
import { loadProfile, mergeProfile, profileMarkdown, takeProfileBlocks, updateProfile, useProfile } from "./profile";

/**
 * The Exact page's state: one conversation with Claude (kept in plugin
 * storage), the Claude session it continues, and whether the last proposal
 * was a week (only then can it be saved as draft and submitted).
 */

export const PLUGIN = "exact";
const KEY = "conversation";

interface Saved {
  entries: Entry[];
  session: string | null;
  /** What the current session proposed last: only a week proposal can be saved as draft / submitted. */
  proposal: "day" | "week" | null;
  /** The week that proposal is for ("2026-W49"). */
  week: string | null;
  /** The period the session is about (Forgor's context covers it). */
  range: { from: string; to: string } | null;
  /** The Day | Week switch: what the proposal, Save as draft and Submit work on. */
  scope: Scope;
}

export type Scope = "day" | "week";

interface ExactState extends Saved {
  loaded: boolean;
  busy: boolean;
  status: ExactStatus | null;
  connectors: Connector[] | null;
}

const EMPTY: Saved = { entries: [], session: null, proposal: null, week: null, range: null, scope: "day" };

export const useExact = create<ExactState>(() => ({ ...EMPTY, loaded: false, busy: false, status: null, connectors: null }));

export async function loadExact() {
  void refreshStatus();
  if (useExact.getState().loaded) return;
  const saved = await getPluginValue<Saved>(PLUGIN, KEY, EMPTY);
  useExact.setState({ ...EMPTY, ...saved, loaded: true });
}

export async function refreshStatus() {
  try {
    useExact.setState({ status: await exactStatus() });
  } catch (e) {
    showError(e, "Couldn't check Claude Code");
  }
}

function save() {
  const { entries, session, proposal, week, range, scope } = useExact.getState();
  setPluginValue(PLUGIN, KEY, { entries: entries.slice(-400), session, proposal, week, range, scope } satisfies Saved).catch((e) => showError(e, "Couldn't save the hours conversation"));
}

export async function importSkill() {
  const file = await pickSkillFile();
  if (!file) return;
  try {
    const skill = unpackSkill(file.name, file.bytes);
    // Your details and rules stay: they're Forgor settings (profile.ts), not part of the skill.
    await installSkill(skill.name, skill.files);
    useExact.setState((s) => ({ entries: [...s.entries, { kind: "divider", text: `Skill “${skill.name}” imported` }] }));
    save();
    await refreshStatus();
  } catch (e) {
    showError(e, "Couldn't import the skill");
  }
}

async function run(opts: { prompt: string; shown: string; from: string; to: string; mode: "propose" | "draft" | "submit"; fresh?: { proposal: "day" | "week" | null; week: string | null; divider: string } }) {
  if (useExact.getState().busy) return;
  const before = useExact.getState();
  const entries: Entry[] = [...before.entries];
  if (opts.fresh) entries.push({ kind: "divider", text: opts.fresh.divider });
  entries.push({ kind: "user", text: opts.shown });
  useExact.setState({
    busy: true,
    entries,
    ...(opts.fresh ? { session: null, proposal: opts.fresh.proposal, week: opts.fresh.week, range: { from: opts.from, to: opts.to } } : {}),
  });
  const untrack = track({
    label: opts.shown,
    source: "Exact · Claude Code",
    stop: () => void cancelExact(),
    open: () => useUI.getState().setView(pluginView(PLUGIN, "main")),
  });
  try {
    const context = `${profileMarkdown(await loadProfile())}\n${await forgorContext(opts.from, opts.to)}`;
    await runExact({ prompt: opts.prompt, session: opts.fresh ? null : before.session, mode: opts.mode, context, model: null }, (line) => {
      const s = useExact.getState();
      const { entries, info } = applyEvent(s.entries, line);
      useExact.setState({
        entries,
        ...(info.session ? { session: info.session } : {}),
        ...(info.connectors ? { connectors: info.connectors } : {}),
      });
    });
  } catch (e) {
    useExact.setState((s) => ({ entries: [...s.entries, { kind: "error", text: e instanceof Error ? e.message : String(e) }] }));
  } finally {
    // Also after a stopped or failed run: what Claude had found is still worth keeping.
    saveProfileBlocks(entries.length);
    untrack();
    useExact.setState({ busy: false });
    save();
  }
}

/** Claude's `forgor-instellingen` blocks in this run's answers: saved as settings, taken out of the text. */
function saveProfileBlocks(from: number) {
  const all = useExact.getState().entries;
  let profile = useProfile.getState().profile;
  let changed = false;
  const entries = all.map((e, i) => {
    if (i < from || e.kind !== "text") return e;
    const { update, text } = takeProfileBlocks(e.text);
    if (!update) return e;
    profile = mergeProfile(profile, update);
    changed = true;
    return { ...e, text };
  });
  if (!changed) return;
  updateProfile(profile);
  useExact.setState({ entries: [...entries, { kind: "divider", text: "Your Exact settings were updated" }] });
}

/** "today, Thursday 3 Dec", "Wednesday 2 Dec": always with the weekday and date. */
export function dayLabel(date: string, now = new Date()): string {
  const day = new Date(`${date}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });
  const name = day.replace(",", "");
  if (date === todayStr(now)) return `today, ${name}`;
  return name;
}

const weekday = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString("nl-NL", { weekday: "long" });

/** For a period that includes today: the day isn't over, so only count up to now. */
export function stillGoing(from: string, to: string, now = new Date()): string {
  const today = todayStr(now);
  if (today < from || today > to) return "";
  const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  return ` Let op: vandaag (${today}) is nog bezig, het is nu ${time}. Tel voor vandaag alleen wat er tot nu toe is gebeurd: vul niet aan tot het normale aantal uren en zet de rest van de dag niet als Onbekend of als schatting. Zet onder het totaal dat de dag nog niet af is.`;
}

export function proposeDay(date: string) {
  return run({
    prompt: `Dagmodus voor ${weekday(date)} ${date}. Maak het dagvoorstel volgens de skill en sla het op in het weekbestand.${stillGoing(date, date)}`,
    shown: `Day proposal for ${dayLabel(date)}`,
    from: date,
    to: date,
    mode: "propose",
    fresh: { proposal: "day", week: null, divider: `Day ${date}` },
  });
}

export function proposeWeek(date: string) {
  const { from, to } = workWeek(date);
  const week = isoWeek(date);
  return run({
    prompt: `Weekmodus voor week ${week} (${from} t/m ${to}). Bouw het weekvoorstel vanuit het weekbestand (ontbrekende dagen reconstrueer je eerst). Boek nog niet: dat gebeurt pas als ik in Forgor op "Save as draft" en "Submit" druk.${stillGoing(from, to)}`,
    shown: `Week proposal for ${week}`,
    from,
    to,
    mode: "propose",
    fresh: { proposal: "week", week, divider: `Week ${week}` },
  });
}

/** A reply in the conversation (about the last proposal's period, or `date` when there is none). */
export function answer(text: string, date: string) {
  const t = text.trim();
  if (!t) return;
  const range = useExact.getState().range ?? { from: date, to: date };
  return run({ prompt: t, shown: t, ...range, mode: "propose" });
}

/** A warning for the booking dialogs when the week still has a workday to go (today included: it isn't over). */
export function unfinishedDays(range: { from: string; to: string }, workdays: number[], now = new Date()): string {
  const today = todayStr(now);
  if (today > range.to) return "";
  const left: string[] = [];
  for (let d = new Date(`${range.from}T12:00:00`); todayStr(d) <= range.to; d.setDate(d.getDate() + 1)) {
    const date = todayStr(d);
    if (date >= today && workdays.includes(((d.getDay() + 6) % 7) + 1)) left.push(date === today ? "today" : d.toLocaleDateString("en-GB", { weekday: "long" }));
  }
  return left.length ? ` Note: this week isn't over yet (${left.join(", ")}), so those days only have the hours until now.` : "";
}

/** The period the Day | Week switch points at for `date`. */
export function period(scope: Scope, date: string): { from: string; to: string } {
  return scope === "day" ? { from: date, to: date } : workWeek(date);
}

/** Whether "Save as draft" can save `target`: this conversation's last proposal must cover it. */
export function canDraft(s: Pick<Saved, "session" | "range" | "proposal">, target: { from: string; to: string }): boolean {
  return !!s.session && !!s.proposal && !!s.range && s.range.from <= target.from && s.range.to >= target.to;
}

const periodLabel = (scope: Scope, date: string) => (scope === "day" ? dayLabel(date) : `week ${isoWeek(date)}`);

/** Put the switch's day or week from the last proposal in Exact as draft lines (asks first). Nothing is submitted. */
export async function draftPeriod(scope: Scope, date: string) {
  const s = useExact.getState();
  const target = period(scope, date);
  if (s.busy || !canDraft(s, target)) return;
  const label = periodLabel(scope, date);
  const ok = await confirmDialog({
    title: `Save ${label} as draft in Exact?`,
    message: `Claude creates ${label} from the last proposal in this conversation as draft lines in Exact, without submitting them. Lines already in Exact aren't created again. Draft lines can only be changed in Exact itself.${unfinishedDays(target, useProfile.getState().profile.workdays)}`,
    confirmLabel: "Save as draft",
  });
  if (!ok) return;
  const what =
    scope === "week"
      ? `week ${isoWeek(date)} (${target.from} t/m ${target.to}) uit het laatste weekvoorstel`
      : `${weekday(date)} ${date} uit het laatste ${s.proposal === "week" ? "weekvoorstel (alleen die dag)" : "dagvoorstel"}`;
  return run({ ...target, prompt: `Akkoord: zet ${what} in dit gesprek als concept in Exact. Niet indienen.`, shown: `Save ${label} as draft`, mode: "draft" });
}

/**
 * What "Submit" covers: from the Monday of `date`'s week through `date`, so the
 * end of a month in the middle of a week can be submitted on its own.
 */
export function submitRange(date: string): { from: string; to: string } {
  return { from: workWeek(date).from, to: date };
}

/**
 * Submit draft lines (asks first): in Day mode from the week's Monday through
 * `date` (days already submitted are skipped; the end of a month mid-week works),
 * in Week mode the whole week. Continues the conversation when it's about that week.
 */
export async function submitPeriod(scope: Scope, date: string) {
  const s = useExact.getState();
  if (s.busy) return;
  const range = scope === "day" ? submitRange(date) : workWeek(date);
  const week = workWeek(date);
  const label = scope === "day" ? `up to ${dayLabel(date)}` : `week ${isoWeek(date)}`;
  const ok = await confirmDialog({
    title: `Submit ${label} in Exact?`,
    message: `Claude submits the draft lines from ${dayLabel(range.from)} through ${dayLabel(range.to)} in Exact (also ones you made yourself), after checking them against the week file.${scope === "day" ? " Later days stay drafts." : ""} Nothing new is created: save days as draft first. Submitted lines can't be changed.${unfinishedDays(range, useProfile.getState().profile.workdays)}`,
    confirmLabel: "Submit",
  });
  if (!ok) return;
  const sameWeek = !!s.session && !!s.range && s.range.from >= week.from && s.range.to <= week.to;
  return run({
    ...range,
    prompt: `Akkoord: dien de conceptregels van ${range.from} t/m ${range.to} in Exact in.${scope === "day" ? " Regels van latere dagen blijven concept." : ""}`,
    shown: `Submit ${label}`,
    mode: "submit",
    ...(sameWeek ? {} : { fresh: { proposal: null, week: null, divider: `Submit ${label}` } }),
  });
}

export const stopRun = () => void cancelExact().catch((e) => showError(e, "Couldn't stop Claude"));

export function setScope(scope: Scope) {
  useExact.setState({ scope });
  save();
}

export function clearConversation() {
  useExact.setState({ ...EMPTY, scope: useExact.getState().scope });
  save();
}
