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
