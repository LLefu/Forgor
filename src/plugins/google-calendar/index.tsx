import calendarFavicon from "./favicon.png";
import { CalendarDays, Video } from "lucide-react";
import { NavItem } from "@/components/NavItem";
import type { Plugin } from "../types";
import { pluginIcon, pluginView } from "../host";
import { reloadCalendarView } from "@/platform/calendar";
import { CalendarPage, MeetPage, useMeetWorkSubject } from "./pages";
import { CalendarSettings } from "./CalendarSettings";
import { MeetingBar } from "./MeetingBar";
import { PLUGIN, REMINDER, startCalendar, useCalendar } from "./state";

/**
 * Google Calendar (plugin id `google-calendar`): Google Calendar's own web app in a tab (a child
 * webview, src-tauri/src/calendar_view.rs), Google Meet calls in a tab of their own, and the
 * meeting bar above the sidebar's buttons: today's next meeting from the Google Calendar API
 * (src-tauri/src/gcal.rs), through the Google accounts Gmail Forgor uses too (app/google.ts).
 */
function CalendarNavItem() {
  return <NavItem icon={pluginIcon(PLUGIN)} label="Calendar" target={pluginView(PLUGIN, "main")} testId="nav-google-calendar" />;
}

export const googleCalendarPlugin: Plugin = {
  id: PLUGIN,
  name: "Google Calendar",
  description: "Google Calendar itself in a tab, and Google Meet calls in a tab of their own. The meeting bar above the sidebar's buttons shows your next meeting today and how long until it starts; click it for today's meetings with Join buttons.",
  version: "1.3.0",
  author: "Forgor",
  icon: CalendarDays,
  favicon: calendarFavicon,
  builtIn: true,
  sidebar: () => <CalendarNavItem />,
  sidebarBottom: MeetingBar,
  pages: {
    main: {
      useTab: () => ({ label: "Calendar", icon: CalendarDays }),
      component: () => <CalendarPage />,
      tabMenu: [{ label: "Reload Calendar", run: reloadCalendarView, reload: true }],
    },
    meet: {
      useTab: () => {
        const title = useCalendar((s) => s.meet?.title);
        const live = useCalendar((s) => s.inCall);
        return { label: title ?? "Google Meet", icon: Video, live };
      },
      component: () => <MeetPage />,
      useWorkSubject: useMeetWorkSubject,
    },
  },
  settings: CalendarSettings,
  notifications: [{ kind: REMINDER, label: "Meeting reminders", hint: "Before a meeting you're going to (not declined ones), at the time picked in the plugin's settings. With Forgor in front, a notice with Join." }],
  start: startCalendar,
};
