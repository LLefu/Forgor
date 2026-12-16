import type { CalEvent } from "@/platform/calendar";

/** A meeting of today, from one of the connected accounts. */
export interface Meeting extends CalEvent {
  email: string;
}

/** Today: from local midnight to the next one. */
export function dayBounds(now: number): { from: number; to: number } {
  const d = new Date(now);
  const from = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const to = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  return { from, to };
}

/**
 * Every account's meetings as one day, by start: the same meeting in two calendars (an invitation to
 * both your accounts) once. Declined ones stay (the list shows them struck through). A "no" in one
 * account declines the meeting unless another account said yes or maybe (an invitation to both
 * accounts that you declined in one and never answered in the other is declined). Of a meeting's
 * copies the one you said yes with is kept (else one not declined), so its Join and account are right.
 */
export function mergeMeetings(byAccount: Record<string, CalEvent[]>): Meeting[] {
  const rank = (e: CalEvent) => (e.accepted && !e.declined ? 2 : e.declined ? 0 : 1);
  const byKey = new Map<string, Meeting>();
  const accepted = new Set<string>();
  const declined = new Set<string>();
  for (const [email, events] of Object.entries(byAccount)) {
    for (const e of events) {
      const key = e.meet ? `meet:${e.meet}` : `${e.title}@${e.start}`;
      if (e.declined) declined.add(key);
      else if (e.accepted) accepted.add(key);
      const kept = byKey.get(key);
      if (!kept || rank(e) > rank(kept)) byKey.set(key, { ...e, email });
    }
  }
  const out = [...byKey.entries()].map(([key, m]) => ({ ...m, declined: declined.has(key) && !accepted.has(key) }));
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * What the meeting bar shows: a meeting you go to that's going on now (the one that started last,
 * when they overlap), else the next one today; only when there's none of those, a declined one going
 * on or coming (struck through, never red). Null: nothing left today.
 */
export function barMeeting(meetings: Meeting[], now: number): { meeting: Meeting; now: boolean } | null {
  const pick = (list: Meeting[]) => {
    const going = list.filter((m) => m.start <= now && now < m.end);
    if (going.length) return { meeting: going[going.length - 1], now: true };
    const next = list.find((m) => m.start > now);
    return next ? { meeting: next, now: false } : null;
  };
  return pick(meetings.filter((m) => !m.declined)) ?? pick(meetings.filter((m) => m.declined));
}

/** "in 5 min", "in 1 h 20 min" (rounded up to the minute: "in 0 min" never shows). */
export function untilText(ms: number): string {
  const min = Math.max(1, Math.ceil(ms / 60_000));
  if (min < 60) return `in ${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `in ${h} h ${rest} min` : `in ${h} h`;
}

/** "09:30" in the computer's own clock style. */
export function timeText(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** A Meet call you were in: its link and when. */
export interface Joined {
  url: string;
  at: number;
}

/** How early before a meeting joining its call still counts as being in that meeting. */
const EARLY_JOIN_MS = 10 * 60_000;

/**
 * Whether you were in this meeting's Meet call: on its link, during the meeting (or just before). By
 * time too, so a fixed personal Meet room (one link for every meeting) doesn't count for later ones.
 */
export function wasIn(m: Pick<Meeting, "meet" | "start" | "end">, joined: readonly Joined[]): boolean {
  return !!m.meet && joined.some((j) => j.url === m.meet && j.at >= m.start - EARLY_JOIN_MS && j.at < m.end);
}

/** How long a started Teams or Zoom meeting stays red: Forgor can't see whether you're in that call. */
export const OTHER_CALL_RED_MS = 10 * 60_000;

/**
 * The bar's state. Green (`call`): you're in a Meet call. Red (`started`, with Join): a call has started
 * and you're not in it: a Meet call you haven't joined yet, or a Teams/Zoom call in its first 10 minutes.
 * Anything else going on (no call, a Meet call you were in and left, Teams/Zoom after 10 minutes) is
 * plain: a calendar entry without a call isn't something you're missing. So is a meeting you declined.
 */
export function barState(
  shown: { meeting: Meeting; now: boolean } | null,
  o: { inCall: boolean; joined: readonly Joined[]; now: number },
): { live: "call" | "started" | null; join: { url: string; meet: boolean } | null } {
  if (o.inCall) return { live: "call", join: null };
  // Declined: never red, no Join on the bar (the list keeps a plain Join, in case you go anyway).
  if (!shown?.now || shown.meeting.declined) return { live: null, join: null };
  const m = shown.meeting;
  if (m.meet) return wasIn(m, o.joined) ? { live: null, join: null } : { live: "started", join: { url: m.meet, meet: true } };
  if (m.call && o.now - m.start < OTHER_CALL_RED_MS) return { live: "started", join: { url: m.call, meet: false } };
  return { live: null, join: null };
}

/** How long before a meeting its reminder comes (minutes; 0 = when it starts), or none. */
export type RemindBefore = "off" | 0 | 1 | 2 | 5 | 10 | 15;
export const REMIND_CHOICES: readonly RemindBefore[] = ["off", 0, 1, 2, 5, 10, 15];
export const DEFAULT_REMIND: RemindBefore = 1;
/** A reminder missed by more than this (the computer slept, Forgor was closed) isn't sent anymore. */
export const REMIND_LATE_MS = 5 * 60_000;

export const remindLabel = (r: RemindBefore) => (r === "off" ? "Off" : r === 0 ? "When it starts" : `${r} min before`);
export const readRemind = (v: unknown): RemindBefore => (REMIND_CHOICES.includes(v as RemindBefore) ? (v as RemindBefore) : DEFAULT_REMIND);

/** One reminder per meeting: by its call (or title) and start, so a moved meeting reminds again. */
export const reminderKey = (m: Pick<Meeting, "meet" | "call" | "title" | "start">) => `${m.meet ?? m.call ?? m.title}@${m.start}`;

/**
 * The meetings whose reminder is due now: from `before` minutes ahead of the start, for
 * REMIND_LATE_MS, never after the meeting ended. Not for meetings you declined, ones already
 * reminded (`sent`), or a Meet call you're already in (or were in, around its time).
 */
export function dueReminders(meetings: readonly Meeting[], now: number, before: RemindBefore, sent: ReadonlySet<string>, joined: readonly Joined[]): Meeting[] {
  if (before === "off") return [];
  return meetings.filter((m) => {
    if (m.declined || sent.has(reminderKey(m)) || now >= m.end) return false;
    const at = m.start - before * 60_000;
    return now >= at && now - at <= REMIND_LATE_MS && !wasIn(m, joined);
  });
}

/** The call's name for a reminder: "Google Meet", "Teams", "Zoom". */
function callName(m: Pick<Meeting, "meet" | "call">): string | null {
  if (m.meet) return "Google Meet";
  if (!m.call) return null;
  return /teams\./i.test(m.call) ? "Teams" : /zoom/i.test(m.call) ? "Zoom" : "Call";
}

/** "Starts in 5 min · 10:00 · Google Meet", "Starting now · 10:00", "Started at 10:00 · Teams". */
export function reminderText(m: Pick<Meeting, "meet" | "call" | "start">, now: number): string {
  const ms = m.start - now;
  const when = ms > 30_000 ? `Starts ${untilText(ms)} · ${timeText(m.start)}` : ms > -60_000 ? `Starting now · ${timeText(m.start)}` : `Started at ${timeText(m.start)}`;
  const call = callName(m);
  return call ? `${when} · ${call}` : when;
}
