import { onTauriEvent } from "./events";
import { viewLife } from "./viewLife";
import { isTauri } from "./env";

/**
 * Google Calendar plugin: today's meetings from the Google Calendar API (src-tauri/src/gcal.rs,
 * read-only, the Google accounts Gmail Forgor uses too), Google Calendar's own page and Google
 * Meet in child webviews (src-tauri/src/calendar_view.rs). The browser build has a fake
 * (`fakeCalendar`, e2e: `__wn.fakeCalendar`).
 */

/** A meeting (other people's text: show it as text only). */
export interface CalEvent {
  id: string;
  title: string;
  /** Start and end (ms). */
  start: number;
  end: number;
  /** Its Google Meet link. */
  meet: string | null;
  /** A Microsoft Teams or Zoom link (none when it has a Meet link): opens in the browser or their app. Since 2.1.1. */
  call?: string | null;
  /** The event in Google Calendar. */
  link: string | null;
  /** You said no. */
  declined: boolean;
  /** You said yes or maybe in this account (another account's "no" doesn't decline it then). Missing from older builds. */
  accepted?: boolean;
}

/** Errors that mean the account hasn't allowed Forgor to read its calendar yet. */
export const NEEDS_CALENDAR = "needs-calendar:";

export type CalendarEvent = { kind: "shortcut"; id: string } | { kind: "meet"; url: string } | { kind: "call"; on: boolean; left?: boolean };

async function call<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** The browser build's calendar (and e2e's: `__wn.fakeCalendar`). */
export const fakeCalendar = {
  /** Per account: its meetings. */
  events: {} as Record<string, CalEvent[]>,
  /** Meet links opened in the Meet tab, Calendar links in the Calendar tab. */
  meets: [] as string[],
  opened: [] as string[],
  /** Whether the Meet tab's webview exists (closed with its tab). */
  meetOpen: false,
  /** What the Calendar tab's background was last set to. */
  theme: null as { bg: string; dark: boolean } | null,
  handlers: new Set<(e: CalendarEvent) => void>(),
  /** A call connects or ends in the Meet tab (`left`: you left it, Leave in Meet). */
  call(on: boolean, left = false) {
    for (const h of this.handlers) h({ kind: "call", on, left: !on && left });
  },
  /** Calendar's page opens a Meet link ("Join with Google Meet"). */
  join(url: string) {
    for (const h of this.handlers) h({ kind: "meet", url });
  },
  /** Reads the calendars now (set by the plugin while it runs). */
  check: null as null | (() => Promise<void>),
  /** Sends the meeting reminders that are due now (set by the plugin while it runs; it also checks every 15 s). */
  remind: null as null | (() => Promise<void>),
};

/** The meetings between `from` and `to` (ms) in the account's primary calendar. */
export async function calendarEvents(email: string, from: number, to: number): Promise<CalEvent[]> {
  if (!isTauri()) {
    const { fakeGmail } = await import("./gmail");
    if (!fakeGmail.box(email).granted.includes("calendar")) throw new Error(`${NEEDS_CALENDAR} Forgor may not read ${email}'s calendar yet.`);
    return (fakeCalendar.events[email] ?? []).filter((e) => e.end > from && e.start < to).sort((a, b) => a.start - b.start);
  }
  return call<CalEvent[]>("gcal_events", { email, from, to });
}

const calendarView = viewLife(
  () => (isTauri() ? call("calendar_view_start") : Promise.resolve()),
  () => (isTauri() ? call("calendar_view_stop") : Promise.resolve()),
);
export const startCalendarView = () => calendarView.start();
export const stopCalendarView = () => calendarView.stop();

type Rect = { x: number; y: number; width: number; height: number; viewport: number; window: string };
const scaled = (rect: Rect, zoom: number) => ({ x: rect.x * zoom, y: rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom, viewport: rect.viewport * zoom, window: rect.window });

export async function placeCalendarView(rect: Rect, zoom: number) {
  if (isTauri()) await call("calendar_view_place", scaled(rect, zoom));
}

export async function hideCalendarView() {
  if (isTauri()) await call("calendar_view_hide");
}

/** Calendar's background: Forgor's (`#rrggbb`) in this mode, or null (Calendar's own). */
export async function setCalendarTheme(bg: string | null, dark: boolean) {
  if (isTauri()) await call("calendar_view_theme", { bg, dark });
  else fakeCalendar.theme = bg ? { bg, dark } : null;
}

export async function reloadCalendarView() {
  if (isTauri()) await call("calendar_view_reload");
}

/** Shows an event (its Calendar link) in the Calendar tab. */
export async function openInCalendar(url: string) {
  if (!isTauri()) {
    fakeCalendar.opened.push(url);
    return;
  }
  await call("calendar_view_open", { url });
}

/** Opens a call (a Meet link) in the Meet tab's webview. */
export async function openMeetView(url: string) {
  if (!isTauri()) {
    fakeCalendar.meets.push(url);
    fakeCalendar.meetOpen = true;
    return;
  }
  await call("meet_view_open", { url });
}

export async function placeMeetView(rect: Rect, zoom: number) {
  if (isTauri()) await call("meet_view_place", scaled(rect, zoom));
}

export async function hideMeetView() {
  if (isTauri()) await call("meet_view_hide");
}

/** The Meet tab closed: its page closes, the call ends. */
export async function closeMeetView() {
  if (!isTauri()) {
    fakeCalendar.meetOpen = false;
    return;
  }
  await call("meet_view_close");
}

export async function onCalendarEvent(handler: (e: CalendarEvent) => void): Promise<() => void> {
  if (!isTauri()) {
    fakeCalendar.handlers.add(handler);
    return () => void fakeCalendar.handlers.delete(handler);
  }
  return onTauriEvent<CalendarEvent>("calendar://event", handler);
}
