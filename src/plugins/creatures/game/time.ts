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

/**
 * Whether an evolution's `time_of_day` ("" = any) fits now. "full-moon" (PokeAPI, the games' Peat
 * Block evolution) = night while the real moon is full (`isFullMoon`, the user's choice).
 */
export const timeFits = (wanted: string, now: TimeOfDay, at: Date = new Date()) =>
  !wanted || wanted === now || (wanted === "full-moon" && now === "night" && isFullMoon(at));

/* ---------- The real moon ---------- */

/** The synodic month (new moon to new moon), in days. */
export const SYNODIC_MONTH = 29.530588853;
/** A known new moon: 6 January 2000, 18:14 UTC. */
const NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);

/** Where the real moon is in its cycle: 0 = new, 0.25 = first quarter, 0.5 = full, 0.75 = last quarter. */
export function moonPhase(at: Date = new Date()): number {
  const days = (at.getTime() - NEW_MOON) / 86_400_000;
  const p = (days / SYNODIC_MONTH) % 1;
  return p < 0 ? p + 1 : p;
}

/** Full for about a day either side of the exact full moon (it looks full to the eye then). */
export const isFullMoon = (at: Date = new Date()) => Math.abs(moonPhase(at) - 0.5) * SYNODIC_MONTH <= 1.1;

/** The phase's name, as calendars say it. */
export function moonName(at: Date = new Date()): string {
  const days = moonPhase(at) * SYNODIC_MONTH;
  if (isFullMoon(at)) return "Full moon";
  if (days < 1.1 || days > SYNODIC_MONTH - 1.1) return "New moon";
  if (Math.abs(days - SYNODIC_MONTH / 4) <= 1.1) return "First quarter";
  if (Math.abs(days - (3 * SYNODIC_MONTH) / 4) <= 1.1) return "Last quarter";
  if (days < SYNODIC_MONTH / 4) return "Waxing crescent";
  if (days < SYNODIC_MONTH / 2) return "Waxing gibbous";
  if (days < (3 * SYNODIC_MONTH) / 4) return "Waning gibbous";
  return "Waning crescent";
}

/**
 * Where the sun or moon is (the banner's sky, live): the sun crosses from the first drop (8:45,
 * rising on the left) to the last (16:30, setting on the right), the moon the night after. `t` 0–1
 * along its way.
 */
export function skyBody(at: Date = new Date()): { body: "sun" | "moon"; t: number } {
  const m = at.getHours() * 60 + at.getMinutes() + at.getSeconds() / 60;
  if (m >= NIGHT_UNTIL && m < NIGHT_FROM) return { body: "sun", t: (m - NIGHT_UNTIL) / (NIGHT_FROM - NIGHT_UNTIL) };
  const night = 24 * 60 - NIGHT_FROM + NIGHT_UNTIL;
  return { body: "moon", t: ((m - NIGHT_FROM + 24 * 60) % (24 * 60)) / night };
}
