import type { ThemeToken } from "@/lib/themeTokens";
import { useUI } from "@/app/store";
import { isDarkTheme, readThemeColors, watchTheme } from "@/app/themeColors";
import { setGmailTheme } from "@/platform/gmail";
import { mix } from "../slack-forgor/theme";

/**
 * Gmail in Forgor's colors (`settings.gmailMatchTheme`, on by default): only
 * inside Forgor, Gmail's own theme setting is left alone. Gmail's page is
 * partly drawn with Google's Material 3 tokens (`--gm3-sys-color-*`: dialogs,
 * menus, buttons), mapped here; its main layout uses fixed colors, which the
 * page recolors from Forgor's background, text and primary (`forgor-bg|fg|primary`,
 * src-tauri/src/gmail_view.rs THEME_SCRIPT). Rust checks names and colors.
 */

const TOKENS = [
  "background",
  "foreground",
  "sidebar",
  "muted",
  "muted-foreground",
  "border",
  "primary",
  "primary-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "popover",
] as const satisfies readonly ThemeToken[];

type Colors = Record<(typeof TOKENS)[number], string>;

/** Gmail's variables (names without `--`) from Forgor's colors. */
export function gmailVars(c: Colors, dark: boolean): Record<string, string> {
  const { background: bg, foreground: fg, sidebar, muted, border, primary, accent, destructive, popover } = c;
  const mutedFg = c["muted-foreground"];
  const onPrimary = c["primary-foreground"];
  const accentFg = c["accent-foreground"];
  const sys: Record<string, string> = {
    primary,
    "on-primary": onPrimary,
    "primary-container": accent,
    "on-primary-container": accentFg,
    secondary: mutedFg,
    "on-secondary": bg,
    "secondary-container": accent,
    "on-secondary-container": accentFg,
    tertiary: primary,
    "on-tertiary": onPrimary,
    "tertiary-container": accent,
    "on-tertiary-container": accentFg,
    error: destructive,
    "on-error": bg,
    "error-container": mix(bg, destructive, dark ? 0.2 : 0.12),
    "on-error-container": destructive,
    background: bg,
    "on-background": fg,
    surface: bg,
    "on-surface": fg,
    "surface-variant": muted,
    "on-surface-variant": mutedFg,
    "surface-dim": mix(bg, dark ? "#000000" : fg, 0.06),
    "surface-bright": mix(bg, dark ? fg : "#ffffff", 0.06),
    "surface-container-lowest": dark ? mix(bg, "#000000", 0.2) : bg,
    "surface-container-low": sidebar,
    "surface-container": mix(sidebar, fg, 0.03),
    "surface-container-high": dark ? popover : mix(bg, fg, 0.06),
    "surface-container-highest": mix(bg, fg, dark ? 0.12 : 0.09),
    "inverse-surface": dark ? fg : mix(fg, bg, 0.1),
    "inverse-on-surface": bg,
    "inverse-primary": mix(primary, dark ? "#000000" : "#ffffff", 0.4),
    outline: mutedFg,
    "outline-variant": border,
    "surface-tint": primary,
    scrim: "#000000",
    shadow: "#000000",
  };
  return {
    // What Gmail's own fixed colors are recolored from, in its page (gmail_view.rs THEME_SCRIPT).
    "forgor-bg": bg,
    "forgor-fg": fg,
    "forgor-primary": primary,
    ...Object.fromEntries(Object.entries(sys).map(([k, v]) => [`gm3-sys-color-${k}`, v])),
  };
}

/** Keeps Gmail's page in Forgor's theme while the setting is on (part of the plugin's `start`). */
export function startGmailThemeSync(): () => void {
  let last = "";
  const send = () => {
    let theme: { appearance: "light" | "dark"; vars: Record<string, string> } | null = null;
    if (useUI.getState().settings.gmailMatchTheme) {
      const colors = readThemeColors(TOKENS);
      if (TOKENS.every((t) => colors[t])) {
        const dark = isDarkTheme();
        theme = { appearance: dark ? "dark" : "light", vars: gmailVars(colors as Colors, dark) };
      }
    }
    const key = JSON.stringify(theme);
    if (key === last) return;
    last = key;
    setGmailTheme(theme).catch((e) => console.warn("Gmail theme:", e));
  };
  const unwatch = watchTheme(send);
  const unsubscribe = useUI.subscribe((s, prev) => {
    if (s.settings.gmailMatchTheme !== prev.settings.gmailMatchTheme) send();
  });
  return () => {
    unwatch();
    unsubscribe();
  };
}
