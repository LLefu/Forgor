import { useUI } from "@/app/store";
import { isDarkTheme, readThemeColors, watchTheme } from "@/app/themeColors";
import { setCalendarTheme } from "@/platform/calendar";

/**
 * Calendar in Forgor's look (`settings.calendarMatchTheme`, on by default): Forgor's light/dark
 * mode (since Google Calendar 1.1.0, inside Forgor only: the Google account's own setting is left
 * alone) and its background, nothing more on purpose. Rust and the page script put Calendar's own
 * dark class on or off and set Google's surface variables (calendar_view.rs).
 */
export function startCalendarThemeSync(): () => void {
  let last = "";
  const send = () => {
    const on = useUI.getState().settings.calendarMatchTheme;
    const bg = on ? (readThemeColors(["background"]).background ?? null) : null;
    const dark = isDarkTheme();
    const key = `${bg}:${dark}`;
    if (key === last) return;
    last = key;
    setCalendarTheme(bg, dark).catch((e) => console.warn("Calendar theme:", e));
  };
  const unwatch = watchTheme(send);
  const unsubscribe = useUI.subscribe((s, prev) => {
    if (s.settings.calendarMatchTheme !== prev.settings.calendarMatchTheme) send();
  });
  return () => {
    unwatch();
    unsubscribe();
  };
}
