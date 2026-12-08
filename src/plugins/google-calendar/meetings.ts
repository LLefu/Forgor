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
 * Every account's meetings as one day: declined ones out, the same meeting in two calendars
 * (an invitation to both your accounts) once, by start.
 */
export function mergeMeetings(byAccount: Record<string, CalEvent[]>): Meeting[] {
  const seen = new Set<string>();
  const out: Meeting[] = [];
  for (const [email, events] of Object.entries(byAccount)) {
    for (const e of events) {
      if (e.declined) continue;
      const key = e.meet ? `meet:${e.meet}` : `${e.title}@${e.start}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...e, email });
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * What the meeting bar shows: the meeting going on now (the one that started last, when they
 * overlap), else the next one today. Null: nothing left today.
 */
export function barMeeting(meetings: Meeting[], now: number): { meeting: Meeting; now: boolean } | null {
  const going = meetings.filter((m) => m.start <= now && now < m.end);
  if (going.length) return { meeting: going[going.length - 1], now: true };
  const next = meetings.find((m) => m.start > now);
  return next ? { meeting: next, now: false } : null;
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
 * plain: a calendar entry without a call isn't something you're missing.
 */
export function barState(
  shown: { meeting: Meeting; now: boolean } | null,
  o: { inCall: boolean; joined: readonly Joined[]; now: number },
): { live: "call" | "started" | null; join: { url: string; meet: boolean } | null } {
  if (o.inCall) return { live: "call", join: null };
  if (!shown?.now) return { live: null, join: null };
  const m = shown.meeting;
  if (m.meet) return wasIn(m, o.joined) ? { live: null, join: null } : { live: "started", join: { url: m.meet, meet: true } };
  if (m.call && o.now - m.start < OTHER_CALL_RED_MS) return { live: "started", join: { url: m.call, meet: false } };
  return { live: null, join: null };
}
