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
  foreground: "#18181b",
  sidebar: "#f7f7f8",
  muted: "#f4f4f5",
  "muted-foreground": "#71717a",
  border: "#e4e4e7",
  input: "#e4e4e7",
  ring: "var(--primary)",
  accent: "color-mix(in srgb, var(--primary) 10%, var(--background))",
  "accent-foreground": "color-mix(in srgb, var(--primary) 72%, var(--foreground))",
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
  background: "#131316",
  foreground: "#ececef",
  sidebar: "#19191d",
  muted: "#232329",
  "muted-foreground": "#9a9aa3",
  border: "#2c2c33",
  input: "#34343c",
  ring: "var(--primary)",
  accent: "color-mix(in srgb, var(--primary) 20%, var(--background))",
  "accent-foreground": "color-mix(in srgb, var(--primary) 45%, var(--foreground))",
  primary: "#6366f1",
  "primary-foreground": "#ffffff",
  destructive: "#ef4444",
  success: "#22c55e",
  warning: "#f59e0b",
  popover: "#1c1c21",
  p1: "#ef4444",
  p2: "#facc15",
  p3: "#60a5fa",
  p4: "#71717a",
};

const LIGHT_SOFT: Partial<TokenMap> = {
  background: "#e4e4e8",
  foreground: "#212125",
  sidebar: "#dadade",
  muted: "#d6d6db",
  "muted-foreground": "#62626b",
  border: "#c6c6cd",
  input: "#c6c6cd",
  popover: "#ebebee",
};

const DARK_SOFT: Partial<TokenMap> = {
  background: "#222227",
  foreground: "#e6e6ea",
  sidebar: "#28282e",
  muted: "#313138",
  "muted-foreground": "#a3a3ad",
  border: "#3a3a42",
  input: "#44444d",
  popover: "#2b2b31",
};

export const FORGOR_TOKENS = { light: LIGHT, dark: DARK, lightSoft: LIGHT_SOFT, darkSoft: DARK_SOFT };

/** Forgor's colors for a mode, soft or not. */
export function forgorTokens(mode: "light" | "dark", soft = false): TokenMap {
  const base = mode === "dark" ? DARK : LIGHT;
  return soft ? { ...base, ...(mode === "dark" ? DARK_SOFT : LIGHT_SOFT) } : { ...base };
}

/** Tokens that follow others unless a theme sets them (accent from primary, readable text on primary). */
export const AUTO_TOKENS: readonly ThemeToken[] = ["accent", "accent-foreground", "ring", "primary-foreground"];
