import { useUI } from "@/app/store";
import { isDarkTheme, readThemeColors, watchTheme } from "@/app/themeColors";
import { setCalendarTheme } from "@/platform/calendar";

/**
 * Calendar's background in Forgor's (`settings.calendarMatchTheme`, on by default): only the
 * background, on purpose (the user asked for nothing more). Rust sets Google's surface
 * variables, only while Calendar is in the same light/dark mode as Forgor (calendar_view.rs).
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
