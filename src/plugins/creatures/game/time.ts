/**
 * The game's times of day (the user's design, Dec 2026), following the drops rather than the sun:
 * night from the last drop (16:30) to the first (8:45), dusk the hour before the last drop
 * (15:30–16:29), day in between. Used by day/night/dusk evolutions and the Dusk Ball, shown on the
 * device (TimeBadge) and in the skies. Pure.
 */
export type TimeOfDay = "day" | "dusk" | "night";

const NIGHT_FROM = 16 * 60 + 30;
const NIGHT_UNTIL = 8 * 60 + 45;
const DUSK_FROM = 15 * 60 + 30;

export function timeOfDay(at: Date = new Date()): TimeOfDay {
  const m = at.getHours() * 60 + at.getMinutes();
  if (m >= NIGHT_FROM || m < NIGHT_UNTIL) return "night";
  if (m >= DUSK_FROM) return "dusk";
  return "day";
}

/** When the time of day changes next, as "8:45", "15:30" or "16:30". */
export function nextChange(at: Date = new Date()): string {
  const t = timeOfDay(at);
  return t === "night" ? "8:45" : t === "dusk" ? "16:30" : "15:30";
}

/** Whether an evolution's `time_of_day` ("" = any) fits now. */
export const timeFits = (wanted: string, now: TimeOfDay) => !wanted || wanted === now;
