import type { ThemeToken } from "./themeTokens";

/**
 * Forgor's own colors as data, the same values as the `:root` / `.dark` /
 * `.soft` rules in index.css (builtinThemes.test.ts keeps them in step). The
 * CSS stays what the app uses; these are for theme previews and as the base a
 * plugin's or custom theme's missing tokens fall back to. `primary` is a
 * placeholder: previews put the highlight color in.
 */
export type TokenMap = Record<ThemeToken, string>;

const LIGHT: TokenMap = {
  background: "#ffffff",
  foreground: "#1b1b1f",
  sidebar: "#f5f5f6",
  muted: "#f1f1f3",
  "muted-foreground": "#6b6f76",
  border: "#e8e8ec",
  input: "#e1e1e6",
  ring: "var(--primary)",
  accent: "color-mix(in srgb, var(--foreground) 6%, var(--background))",
  "accent-foreground": "var(--foreground)",
  primary: "#4f46e5",
  "primary-foreground": "#ffffff",
  destructive: "#dc2626",
  success: "#16a34a",
  warning: "#d97706",
  popover: "#ffffff",
  p1: "#dc2626",
  p2: "#ca8a04",
  p3: "#2563eb",
  p4: "#a1a1aa",
};

const DARK: TokenMap = {
  background: "#141416",
  foreground: "#e6e6e9",
  sidebar: "#0c0c0e",
  muted: "#1d1d20",
  "muted-foreground": "#8a8f98",
  border: "#252529",
  input: "#2e2e33",
  ring: "var(--primary)",
  accent: "color-mix(in srgb, var(--foreground) 8%, var(--background))",
  "accent-foreground": "var(--foreground)",
  primary: "#6366f1",
  "primary-foreground": "#ffffff",
  destructive: "#ef4444",
  success: "#22c55e",
  warning: "#f59e0b",
  popover: "#1b1b1e",
  p1: "#ef4444",
  p2: "#facc15",
  p3: "#60a5fa",
  p4: "#71717a",
};

const LIGHT_SOFT: Partial<TokenMap> = {
  background: "#ececef",
  foreground: "#212125",
  sidebar: "#e2e2e6",
  muted: "#e0e0e4",
  "muted-foreground": "#62626b",
  border: "#d2d2d8",
  input: "#cdcdd4",
  popover: "#f2f2f4",
};

const DARK_SOFT: Partial<TokenMap> = {
  background: "#1f1f23",
  foreground: "#e6e6ea",
  sidebar: "#18181b",
  muted: "#2a2a2f",
  "muted-foreground": "#a3a3ad",
  border: "#33333a",
  input: "#3d3d45",
  popover: "#26262b",
};

export const FORGOR_TOKENS = { light: LIGHT, dark: DARK, lightSoft: LIGHT_SOFT, darkSoft: DARK_SOFT };

/** Forgor's colors for a mode, soft or not. */
export function forgorTokens(mode: "light" | "dark", soft = false): TokenMap {
  const base = mode === "dark" ? DARK : LIGHT;
  return soft ? { ...base, ...(mode === "dark" ? DARK_SOFT : LIGHT_SOFT) } : { ...base };
}

/** Tokens that follow others unless a theme sets them (accent from primary, readable text on primary). */
export const AUTO_TOKENS: readonly ThemeToken[] = ["accent", "accent-foreground", "ring", "primary-foreground"];
