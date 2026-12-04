import type { ThemeToken } from "@/lib/themeTokens";
import { useUI } from "@/app/store";
import { isDarkTheme, readThemeColors, watchTheme } from "@/app/themeColors";
import { setSlackTheme } from "@/platform/slackView";

/**
 * Slack in Forgor's colors (`settings.slackMatchTheme`, on by default): only
 * inside Forgor, Slack's own theme setting is left alone. Slack's page draws
 * with CSS variables (`--dt_color-*` design tokens, the older `--sk_*` ones as
 * "r, g, b"); Forgor's colors are mapped onto them here and Rust
 * (src-tauri/src/slack_view.rs `slack_view_theme`) checks the names and
 * colors, builds the stylesheet and puts it in Slack's page with light/dark to
 * match. The names are Slack's internals (read from its stylesheets, Dec 2026):
 * when Slack renames them, parts simply keep Slack's own colors.
 */

const TOKENS = [
  "background",
  "foreground",
  "sidebar",
  "muted",
  "muted-foreground",
  "border",
  "primary",
  "accent",
  "accent-foreground",
  "destructive",
  "success",
  "warning",
  "popover",
] as const satisfies readonly ThemeToken[];

type Colors = Record<(typeof TOKENS)[number], string>;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (n: number[]) => `#${n.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
/** `a` with `w` of `b` mixed in. */
export const mix = (a: string, b: string, w: number) => {
  const [x, y] = [rgb(a), rgb(b)];
  return toHex(x.map((v, i) => v * (1 - w) + y[i] * w));
};
/** `#rrggbbaa`. */
export const alpha = (hex: string, a: number) => hex.slice(0, 7) + Math.round(a * 255).toString(16).padStart(2, "0");

/** Slack's variables (names without `--`) from Forgor's colors. */
export function slackVars(c: Colors, dark: boolean): Record<string, string> {
  const { background: bg, foreground: fg, sidebar, muted, border, primary, accent, success, warning, destructive, popover } = c;
  const mutedFg = c["muted-foreground"];
  const accentFg = c["accent-foreground"];
  const tint = dark ? 0.18 : 0.1;
  const baseSec = mix(bg, muted, 0.5);
  const contentSec = mix(fg, mutedFg, 0.5);
  const dt: Record<string, string> = {
    // Backgrounds.
    "base-pry": bg,
    "base-sec": baseSec,
    "base-ter": muted,
    "base-hgl-1": accent,
    "base-hgl-2": mix(bg, success, tint),
    "base-hgl-3": mix(bg, warning, tint),
    "base-imp": mix(bg, destructive, tint),
    "base-inv-pry": dark ? popover : fg,
    "base-inv-hgl-1": primary,
    // Slack's green action color (Send, primary buttons): Forgor's primary.
    "base-inv-hgl-2": primary,
    "base-inv-hgl-3": warning,
    "base-inv-imp": destructive,
    "base-pry-hover": alpha(fg, 0.06),
    "base-pry-pressed": alpha(fg, 0.13),
    "base-sec-hover": alpha(fg, 0.06),
    "base-sec-pressed": alpha(fg, 0.13),
    "base-ter-hover": alpha(fg, 0.06),
    "base-ter-pressed": alpha(fg, 0.13),
    "base-hgl-1-hover": alpha(primary, 0.06),
    "base-hgl-1-pressed": alpha(primary, 0.13),
    // See-through layers (hovers, chips, selected messages).
    "surf-pry": alpha(fg, 0.06),
    "surf-sec": alpha(fg, 0.25),
    "surf-hgl-1": alpha(primary, 0.13),
    "surf-hgl-2": alpha(success, 0.25),
    "surf-hgl-3": alpha(warning, 0.18),
    "surf-imp": alpha(destructive, 0.13),
    "surf-pry-hover": alpha(fg, 0.22),
    "surf-pry-pressed": alpha(fg, 0.28),
    "surf-hgl-1-hover": alpha(primary, 0.09),
    "surf-hgl-1-pressed": alpha(primary, 0.13),
    // Containers (menus, cards, the message box).
    "ctr-pry": dark ? popover : bg,
    "ctr-sec": dark ? popover : baseSec,
    // Text and icons.
    "content-pry": fg,
    "content-sec": contentSec,
    "content-ter": mutedFg,
    "content-hgl-1": accentFg,
    "content-hgl-2": success,
    "content-imp": destructive,
    "content-inv-pry": dark ? fg : bg,
    "content-inv-sec": dark ? mutedFg : mix(bg, fg, 0.2),
    "content-inv-hgl-1": dark ? accentFg : mix(primary, bg, 0.6),
    // Lines.
    "otl-pry": mutedFg,
    "otl-sec": alpha(mutedFg, 0.45),
    "otl-ter": border,
    "otl-hgl-1": primary,
    "otl-hgl-1-sec": alpha(primary, 0.2),
    "otl-hgl-2": success,
    "otl-imp": destructive,
    "otl-imp-sec": alpha(destructive, 0.3),
    // Slack's "theme" (its colored frame: top bar, rail, sidebar, huddle
    // panel) takes Forgor's sidebar; "inv" are the colors on that frame.
    "theme-base-pry": bg,
    "theme-base-sec": baseSec,
    "theme-base-pry-hover": alpha(fg, 0.06),
    "theme-base-hgl-1": accent,
    "theme-base-hgl-1-hover": mix(accent, fg, 0.04),
    "theme-base-imp": mix(bg, destructive, tint),
    "theme-base-imp-hover": mix(bg, destructive, tint + 0.04),
    "theme-base-inv-pry": sidebar,
    "theme-base-inv-pry-hover": mix(sidebar, fg, 0.06),
    "theme-base-inv-pry-pressed": mix(sidebar, fg, 0.1),
    "theme-base-inv-sec": mix(sidebar, fg, 0.05),
    "theme-base-inv-sec-hover": mix(sidebar, fg, 0.09),
    "theme-base-inv-sec-pressed": mix(sidebar, fg, 0.13),
    "theme-base-inv-hgl-1": accent,
    "theme-base-inv-hgl-1-hover": mix(accent, fg, 0.05),
    "theme-base-inv-hgl-1-pressed": mix(accent, fg, 0.1),
    "theme-base-inv-hgl-2": success,
    "theme-base-inv-imp": destructive,
    "theme-content-pry": fg,
    "theme-content-sec": contentSec,
    "theme-content-ter": mutedFg,
    "theme-content-hgl-1": accentFg,
    "theme-content-imp": destructive,
    "theme-content-inv-pry": fg,
    "theme-content-inv-sec": contentSec,
    "theme-content-inv-ter": mutedFg,
    "theme-content-inv-imp": destructive,
    "theme-content-inv-imp-sec": destructive,
    "theme-surf-pry": alpha(fg, 0.06),
    "theme-surf-pry-hover": alpha(fg, 0.1),
    "theme-surf-pry-pressed": alpha(fg, 0.14),
    "theme-surf-sec": alpha(fg, 0.13),
    "theme-surf-sec-pressed": alpha(fg, 0.18),
    "theme-surf-ter": alpha(fg, 0.2),
    "theme-surf-ter-pressed": alpha(fg, 0.25),
    "theme-surf-inv-pry": alpha(fg, 0.05),
    "theme-surf-inv-pry-hover": alpha(fg, 0.12),
    "theme-surf-inv-pry-pressed": alpha(fg, 0.16),
    "theme-surf-inv-sec": alpha(fg, 0.14),
    "theme-surf-inv-sec-hover": alpha(fg, 0.18),
    "theme-surf-inv-sec-pressed": alpha(fg, 0.22),
    "theme-surf-inv-ter": alpha(fg, 0.2),
    "theme-surf-inv-ter-hover": alpha(fg, 0.24),
    "theme-otl-inv-pry": border,
    "theme-otl-hgl-1": primary,
  };
  // Slack's palette for its frame, which it makes from the user's Slack
  // theme (0 = the far end from the text, 100 = the text's end; the frame
  // itself is step 10): Forgor's background at 10, its text at 100.
  for (const step of [0, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]) {
    dt[`plt-primary-${step}`] = step >= 10 ? mix(bg, fg, (step - 10) / 90) : mix(bg, dark ? "#000000" : "#ffffff", ((10 - step) / 10) * 0.4);
  }
  // The older variables (Rust writes them, and the palette, as "r, g, b").
  const sk: Record<string, string> = {
    primary_foreground: fg,
    primary_background: bg,
    inverted_foreground: bg,
    inverted_background: fg,
    foreground_max: fg,
    foreground_high: fg,
    foreground_mid: fg,
    foreground_low: fg,
    foreground_soft: fg,
    foreground_min: fg,
    foreground_max_solid: mix(bg, fg, 0.7),
    foreground_high_solid: mix(bg, fg, 0.53),
    foreground_mid_solid: mix(bg, fg, 0.3),
    foreground_low_solid: mix(bg, fg, 0.15),
    foreground_soft_solid: mix(bg, fg, 0.06),
    foreground_min_solid: mix(bg, fg, 0.03),
    highlight: dark ? mix(primary, fg, 0.25) : primary,
    highlight_hover: mix(primary, fg, dark ? 0.4 : 0.2),
    highlight_accent: primary,
  };
  return {
    // Our own rules in Rust (FIXED): the channel list.
    "forgor-sidebar": sidebar,
    ...Object.fromEntries(Object.entries(dt).map(([k, v]) => [`dt_color-${k}`, v])),
    ...Object.fromEntries(Object.entries(sk).map(([k, v]) => [`sk_${k}`, v])),
  };
}

/** Keeps Slack's page in Forgor's theme while the setting is on (part of the plugin's `start`). */
export function startSlackThemeSync(): () => void {
  let last = "";
  const send = () => {
    let theme: { appearance: "light" | "dark"; vars: Record<string, string> } | null = null;
    if (useUI.getState().settings.slackMatchTheme) {
      const colors = readThemeColors(TOKENS);
      if (TOKENS.every((t) => colors[t])) {
        const dark = isDarkTheme();
        theme = { appearance: dark ? "dark" : "light", vars: slackVars(colors as Colors, dark) };
      }
    }
    const key = JSON.stringify(theme);
    if (key === last) return;
    last = key;
    setSlackTheme(theme).catch((e) => console.warn("Slack theme:", e));
  };
  const unwatch = watchTheme(send);
  const unsubscribe = useUI.subscribe((s, prev) => {
    if (s.settings.slackMatchTheme !== prev.settings.slackMatchTheme) send();
  });
  return () => {
    unwatch();
    unsubscribe();
  };
}
