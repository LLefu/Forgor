import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useUI } from "@/app/store";
import { getAccent } from "@/lib/accents";
import { isHex, readableOn } from "@/lib/colors";
import { forgorTokens, type TokenMap } from "@/lib/builtinThemes";
import { readThemeColors } from "@/app/themeColors";
import type { CustomTheme } from "@/data/types";
import type { ThemeTokens } from "@/plugins/types";
import {
  THEME_TOKENS,
  appearanceOf,
  customKey,
  presetTokens,
  useActivePreset,
  useThemePresets,
  type Appearance,
  type ThemeToken,
} from "@/plugins/themes";

/**
 * Everything the theme picker offers (Settings → Appearance): Forgor's own
 * colors (plain and soft), plugins' themes and the user's custom ones, each
 * with the tokens to draw its preview.
 */
export interface ThemeEntry {
  /** "forgor" / "forgor-soft", or the preset key stored in `settings.themePreset`. */
  key: string;
  name: string;
  /** Where it comes from: "Forgor", the plugin's name, or "Custom". */
  source: string;
  kind: "forgor" | "plugin" | "custom";
  soft?: boolean;
  light?: ThemeTokens;
  dark?: ThemeTokens;
  /** Which modes it comes in (a plugin theme with only `dark` is a dark theme). */
  appearance: Appearance;
  custom?: CustomTheme;
}

export const FORGOR_KEY = "forgor";
export const FORGOR_SOFT_KEY = "forgor-soft";

export function useThemeCatalog(): ThemeEntry[] {
  const presets = useThemePresets();
  const custom = useUI((s) => s.settings.customThemes);
  return useMemo(
    () => [
      { key: FORGOR_KEY, name: "Forgor", source: "Forgor", kind: "forgor", appearance: "both" },
      { key: FORGOR_SOFT_KEY, name: "Forgor Soft", source: "Forgor", kind: "forgor", soft: true, appearance: "both" },
      ...presets.map(
        (p): ThemeEntry => ({ key: p.key, name: p.name, source: p.pluginName, kind: "plugin", light: p.light, dark: p.dark, appearance: appearanceOf(p) }),
      ),
      ...custom
        .filter((t) => t.light || t.dark)
        .map((t): ThemeEntry => ({ key: customKey(t.id), name: t.name, source: "Custom", kind: "custom", light: t.light, dark: t.dark, appearance: appearanceOf(t), custom: t })),
    ],
    [presets, custom],
  );
}

/** The entry in use (a preset whose plugin is off shows as Forgor, as the app does). */
export function useSelectedThemeKey(): string {
  const preset = useActivePreset();
  const soft = useUI((s) => s.settings.themeSoft);
  return preset?.key ?? (soft ? FORGOR_SOFT_KEY : FORGOR_KEY);
}

export async function pickTheme(entry: ThemeEntry) {
  const update = useUI.getState().updateSetting;
  if (entry.kind === "forgor") {
    await update("themeSoft", !!entry.soft);
    await update("themePreset", null);
  } else await update("themePreset", entry.key);
}

/** The mode a theme shows in: its only one, else the user's choice. */
export function entryMode(entry: Pick<ThemeEntry, "appearance">, wantDark: boolean): "light" | "dark" {
  return entry.appearance === "both" ? (wantDark ? "dark" : "light") : entry.appearance;
}

/** Whether the app is asked to be dark (the setting, or the system's when "Follow system"). */
export function useWantDark(): boolean {
  const theme = useUI((s) => s.settings.theme);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setSystemDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return theme === "dark" || (theme === "system" && systemDark);
}

/** Every token for a theme in a mode, the way useApplyTheme would set them. */
export function entryTokens(entry: Pick<ThemeEntry, "key" | "name" | "soft" | "light" | "dark">, mode: "light" | "dark", accentId: string): TokenMap {
  const own = presetTokens({ key: entry.key, name: entry.name, light: entry.light, dark: entry.dark }, mode);
  const out = { ...forgorTokens(mode, entry.soft), ...own };
  if (own.primary) {
    if (!own["primary-foreground"] && isHex(own.primary)) out["primary-foreground"] = readableOn(own.primary);
  } else {
    const accent = getAccent(accentId);
    out.primary = mode === "dark" ? accent.dark : accent.light;
    out["primary-foreground"] = mode === "dark" ? (accent.darkForeground ?? "#ffffff") : (accent.lightForeground ?? "#ffffff");
  }
  return out;
}

/** The tokens as CSS variables on an element: Tailwind's colors (`@theme inline`) follow them inside it. */
export function tokenStyle(tokens: Partial<TokenMap>, mode: "light" | "dark"): CSSProperties {
  const style: Record<string, string> = { colorScheme: mode };
  for (const [k, v] of Object.entries(tokens)) style[`--${k}`] = v;
  return style as CSSProperties;
}

/** Tokens (any CSS color, color-mix…) as "#rrggbb", read from a hidden element that has them. */
export function tokensAsHex(tokens: Partial<TokenMap>, mode: "light" | "dark"): Partial<Record<ThemeToken, string>> {
  const host = document.createElement("div");
  host.style.display = "none";
  host.style.colorScheme = mode;
  for (const [k, v] of Object.entries(tokens)) host.style.setProperty(`--${k}`, v);
  document.body.append(host);
  try {
    return readThemeColors(THEME_TOKENS, host);
  } finally {
    host.remove();
  }
}
