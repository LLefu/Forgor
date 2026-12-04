import type { ThemeToken } from "@/lib/themeTokens";
import { useUI } from "@/app/store";
import { setCodeTheme } from "@/platform/codeView";
import { isDarkTheme, readThemeColors, watchTheme } from "@/app/themeColors";

/**
 * T3 Code in Forgor's colors (`settings.codeMatchTheme`, on by default): the
 * colors Forgor actually shows (preset, custom highlight, soft, light/dark) are
 * read from <html>, mapped onto T3's color slots and written into T3's page as
 * a custom theme "Forgor" (src-tauri/src/code_view.rs `code_view_theme`).
 * Watches <html>, so every theme change in Forgor reaches T3 at once.
 */

/** Forgor's color tokens this needs (CSS variables, see index.css). */
type Token = ThemeToken;

/** T3's color slot → the Forgor token it takes. Slots left out keep T3's defaults. */
export const T3_SLOTS: Record<string, Token> = {
  canvas: "background",
  chrome: "background",
  toolbar: "background",
  toolbarForeground: "foreground",
  toolbarBorder: "border",
  toolbarControl: "muted",
  toolbarControlForeground: "foreground",
  toolbarControlHover: "accent",
  surface: "background",
  surfaceRaised: "popover",
  surfaceOverlay: "popover",
  text: "foreground",
  textMuted: "muted-foreground",
  border: "border",
  input: "input",
  focus: "ring",
  accent: "primary",
  accentForeground: "primary-foreground",
  secondary: "muted",
  secondaryForeground: "foreground",
  muted: "muted",
  mutedForeground: "muted-foreground",
  placeholder: "muted-foreground",
  secondaryLabel: "muted-foreground",
  iconMuted: "muted-foreground",
  error: "destructive",
  warning: "warning",
  accentSurface: "accent",
  accentSurfaceForeground: "accent-foreground",
  messageSurface: "muted",
  messageForeground: "foreground",
  codeBackground: "muted",
  codeForeground: "foreground",
  sidebar: "sidebar",
  sidebarForeground: "foreground",
  sidebarMutedForeground: "muted-foreground",
  sidebarControlSurface: "muted",
  sidebarRowHover: "accent",
  sidebarRowActive: "accent",
  sidebarRowSelected: "accent",
  sidebarBorder: "border",
  terminalBackground: "background",
  terminalForeground: "foreground",
  terminalCursor: "primary",
};

/** T3's slots from Forgor's tokens (as `#rrggbb`); slots whose token is missing are left out. */
export function t3Colors(tokens: Partial<Record<Token, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [slot, token] of Object.entries(T3_SLOTS)) {
    const color = tokens[token];
    if (color) out[slot] = color;
  }
  return out;
}

/** Keeps T3's page in Forgor's theme while the setting is on (the plugin's `start`). */
export function startThemeSync(): () => void {
  let last = "";
  const send = () => {
    const on = useUI.getState().settings.codeMatchTheme;
    const theme = on ? { appearance: isDarkTheme() ? ("dark" as const) : ("light" as const), colors: t3Colors(readThemeColors(Object.values(T3_SLOTS))) } : null;
    const key = JSON.stringify(theme);
    if (key === last) return;
    last = key;
    setCodeTheme(theme).catch((e) => console.warn("T3 Code theme:", e));
  };
  const unwatch = watchTheme(send);
  const unsubscribe = useUI.subscribe((s, prev) => {
    if (s.settings.codeMatchTheme !== prev.settings.codeMatchTheme) send();
  });
  return () => {
    unwatch();
    unsubscribe();
  };
}
