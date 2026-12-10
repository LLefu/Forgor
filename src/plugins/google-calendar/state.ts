import { create } from "zustand";
import { useUI } from "@/app/store";
import { onRefresh } from "@/app/refresh";
import { loadGoogleAccounts, refreshGranted, registerGoogleNeeds, useGoogle } from "@/app/google";
import { runShortcutById } from "@/app/shortcuts";
import { showError } from "@/components/Toasts";
import {
  NEEDS_CALENDAR,
  calendarEvents,
  closeMeetView,
  fakeCalendar,
  onCalendarEvent,
  openMeetView,
  startCalendarView,
  stopCalendarView,
  type CalEvent,
} from "@/platform/calendar";
import { dayBounds, mergeMeetings, type Meeting, type Joined } from "./meetings";
import { startCalendarThemeSync } from "./theme";

export const PLUGIN = "google-calendar";

/**
 * Today's meetings for the meeting bar, from the Google Calendar API, for every Google account
 * Forgor has (shared with Gmail Forgor, app/google.ts): every 5 minutes, when Forgor comes to the
 * front, and on the Overview's refresh button. And the Meet tab: which call it shows, and whether
 * that call is connected (its page says so: calendar_view.rs).
 */
export const useCalendar = create<{
  meetings: Meeting[];
  /** The day `meetings` are of (local midnight, ms). */
  day: number;
  /** Accounts that haven't allowed Forgor to read their calendar yet. */
  needsAllow: string[];
  /** Per account: why the last read failed. */
  problems: Record<string, string>;
  loaded: boolean;
  /** The Meet tab: the call it shows (its link and the meeting's title), and whether it's connected. */
  meet: { url: string; title: string } | null;
  inCall: boolean;
  /** Meet calls you were in today (left early: the bar doesn't turn red again). */
  joined: Joined[];
}>(() => ({ meetings: [], day: 0, needsAllow: [], problems: {}, loaded: false, meet: null, inCall: false, joined: [] }));

let reading: Promise<void> | null = null;

/** Reads today's meetings of every account now (one read at a time). */
export function readToday(): Promise<void> {
  reading ??= (async () => {
    try {
      await loadGoogleAccounts();
      const { from, to } = dayBounds(Date.now());
      const byAccount: Record<string, CalEvent[]> = {};
      const needsAllow: string[] = [];
      const problems: Record<string, string> = {};
      for (const email of useGoogle.getState().accounts) {
        try {
          byAccount[email] = await calendarEvents(email, from, to);
        } catch (e) {
          const message = String((e as Error)?.message ?? e);
          if (message.startsWith(NEEDS_CALENDAR)) needsAllow.push(email);
          else {
            problems[email] = message.replace(/^signed-out:\s*/, "");
            // Keep what was read before for this account, rather than an empty day.
            const before = useCalendar.getState();
            if (before.day === from) byAccount[email] = before.meetings.filter((m) => m.email === email);
          }
        }
      }
      const newDay = useCalendar.getState().day !== from;
      useCalendar.setState({ meetings: mergeMeetings(byAccount), day: from, needsAllow, problems, loaded: true, ...(newDay ? { joined: [] } : {}) });
    } finally {
      reading = null;
    }
  })();
  return reading;
}

const isMeetTab = (v: { kind: string; plugin?: string; page?: string } | null | undefined) => v?.kind === "plugin" && v.plugin === PLUGIN && v.page === "meet";

/** Opens a call in the Meet tab (the one call there: another link replaces it). */
export async function openMeet(url: string, title?: string) {
  const known = useCalendar.getState().meetings.find((m) => m.meet === url);
  await openMeetView(url);
  useCalendar.setState({ meet: { url, title: title ?? known?.title ?? "Google Meet" } });
  useUI.getState().setView({ kind: "plugin", plugin: PLUGIN, page: "meet" });
}

/** The Meet tab, as it is (the call going on). */
export function showMeetTab() {
  useUI.getState().setView({ kind: "plugin", plugin: PLUGIN, page: "meet" });
}

/** Accounts that must allow the calendar: asked again after a sign-in. */
export async function recheckAllow() {
  for (const email of useCalendar.getState().needsAllow) await refreshGranted(email);
  await readToday();
}

const EVERY = 5 * 60_000;
const CALENDAR_EVERY = 60_000;

const isCalendarTab = (v: { kind: string; plugin?: string; page?: string } | null | undefined) =>
  v?.kind === "plugin" && v.plugin === PLUGIN && v.page === "main";
/** How long after leaving a call its tab closes (a call that reconnects keeps it). */
export const LEAVE_WAIT = 2_000;

/** Closes the Meet tab (wherever it is) when no call is going on in it. */
function closeMeetTab() {
  if (useCalendar.getState().inCall) return;
  const ui = useUI.getState();
  const tab = ui.tabs.find((t) => isMeetTab(t.view));
  if (tab) ui.closeTab(tab.id);
}

/** The plugin's start: Calendar's page in the background, the meetings, the Meet tab's life. */
export function startCalendar(): () => void {
  let stopped = false;
  const stops: (() => void)[] = [];
  void startCalendarView().catch((e) => console.warn("Google Calendar: couldn't start Calendar", e));
  stops.push(registerGoogleNeeds(PLUGIN, () => ["calendar"]));
  stops.push(startCalendarThemeSync());
  stops.push(onRefresh(PLUGIN, readToday));
  fakeCalendar.check = readToday;

  let last = 0;
  const read = () => {
    last = Date.now();
    void readToday();
  };
  const first = setTimeout(read, 1_500);
  // Every 5 minutes; every minute while the Calendar tab is in front (an answer given there, like
  // declining a meeting, shows on the bar soon instead of up to 5 minutes later).
  const timer = setInterval(() => {
    if (Date.now() - last >= EVERY - 1_000 || isCalendarTab(useUI.getState().view)) read();
  }, CALENDAR_EVERY);
  const onFocus = () => {
    if (Date.now() - last > 60_000) read();
  };
  window.addEventListener("focus", onFocus);
  stops.push(() => {
    clearTimeout(first);
    clearInterval(timer);
    window.removeEventListener("focus", onFocus);
    fakeCalendar.check = null;
  });
  // Leaving the Calendar tab: read again (you may have answered an invitation there).
  let onCalendar = isCalendarTab(useUI.getState().view);
  stops.push(
    useUI.subscribe((s) => {
      const now = isCalendarTab(s.view);
      if (onCalendar && !now && Date.now() - last > 5_000) read();
      onCalendar = now;
    }),
  );
  // An account added or removed (here or in Gmail Forgor).
  stops.push(useGoogle.subscribe((s, before) => s.accounts !== before.accounts && void readToday()));

  let leaving: ReturnType<typeof setTimeout> | undefined;
  stops.push(() => clearTimeout(leaving));
  void onCalendarEvent((e) => {
    if (e.kind === "shortcut") void runShortcutById(e.id);
    else if (e.kind === "meet") void openMeet(e.url).catch((err) => showError(err, "Couldn't open the call"));
    else if (e.kind === "call") {
      const { meet, joined } = useCalendar.getState();
      useCalendar.setState({ inCall: e.on, ...(e.on && meet ? { joined: [...joined, { url: meet.url, at: Date.now() }].slice(-50) } : {}) });
      // You left the call in Meet: its tab closes, unless it connects again right away.
      clearTimeout(leaving);
      if (e.left) leaving = setTimeout(closeMeetTab, LEAVE_WAIT);
    }
  }).then((un) => (stopped ? un() : stops.push(un)));

  // The Meet tab closed (in any window): its page closes, which ends the call.
  let meetOpen = useUI.getState().tabs.some((t) => isMeetTab(t.view));
  stops.push(
    useUI.subscribe((s) => {
      const open = s.tabs.some((t) => isMeetTab(t.view));
      if (meetOpen && !open) {
        void closeMeetView().catch(() => {});
        useCalendar.setState({ inCall: false, meet: null });
      }
      meetOpen = open;
    }),
  );

  return () => {
    stopped = true;
    stops.forEach((s) => s());
    useCalendar.setState({ inCall: false });
    void stopCalendarView().catch(() => {});
  };
}
