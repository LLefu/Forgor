import { useRef } from "react";
import { useWebviewPlacement } from "@/components/useWebviewPlacement";
import { isTauri } from "@/platform/env";
import { hideCalendarView, hideMeetView, placeCalendarView, placeMeetView } from "@/platform/calendar";
import { useCalendar } from "./state";

/** Google Calendar's own web app, in a webview laid over this page's area. */
export function CalendarPage() {
  const ref = useRef<HTMLDivElement>(null);
  useWebviewPlacement(ref, placeCalendarView, hideCalendarView, "calendar");
  return isTauri() ? (
    <div ref={ref} className="h-full min-h-0" data-testid="calendar-page" />
  ) : (
    <div className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground" data-testid="calendar-page">
      Google Calendar shows in the desktop app.
    </div>
  );
}

/** Google Meet: the call opened from the meeting bar or Calendar. Closing the tab ends it. */
export function MeetPage() {
  const ref = useRef<HTMLDivElement>(null);
  useWebviewPlacement(ref, placeMeetView, hideMeetView, "meet");
  const meet = useCalendar((s) => s.meet);
  const inCall = useCalendar((s) => s.inCall);
  return isTauri() ? (
    <div ref={ref} className="h-full min-h-0" data-testid="meet-page" data-in-call={inCall || undefined} />
  ) : (
    <div className="flex h-full items-center justify-center p-8 text-sm text-muted-foreground" data-testid="meet-page" data-in-call={inCall || undefined}>
      {meet ? `${meet.title}: Google Meet shows in the desktop app.` : "Google Meet shows in the desktop app."}
    </div>
  );
}
