import { useUI } from "@/app/store";
import { setCodeTheme } from "@/platform/codeView";

/**
 * T3 Code in Forgor's colors (`settings.codeMatchTheme`, on by default): the
 * colors Forgor actually shows (preset, custom highlight, soft, light/dark) are
 * read from <html>, mapped onto T3's color slots and written into T3's page as
 * a custom theme "Forgor" (src-tauri/src/code_view.rs `code_view_theme`).
 * Watches <html>, so every theme change in Forgor reaches T3 at once.
 */

/** Forgor's color tokens this needs (CSS variables, see index.css). */
type Token = "background" | "foreground" | "sidebar" | "muted" | "muted-foreground" | "border" | "input" | "ring" | "accent" | "accent-foreground" | "primary" | "primary-foreground" | "destructive" | "warning" | "popover";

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

/**
 * The tokens as `#rrggbb`, as the page shows them. Some are `color-mix()` and
 * the computed value may be `color(srgb …)`, so each is painted on a 1px canvas
 * and read back.
 */
function readTokens(): Partial<Record<Token, string>> {
  const tokens = [...new Set(Object.values(T3_SLOTS))];
  const probe = document.createElement("span");
  probe.style.display = "none";
  document.body.append(probe);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const out: Partial<Record<Token, string>> = {};
  try {
    if (!ctx) return out;
    for (const token of tokens) {
      probe.style.color = `var(--${token})`;
      const css = getComputedStyle(probe).color;
      if (!css) continue;
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000000";
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      out[token] = `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
    }
  } finally {
    probe.remove();
  }
  return out;
}

/** Keeps T3's page in Forgor's theme while the setting is on (the plugin's `start`). */
export function startThemeSync(): () => void {
  let last = "";
  let timer = 0;
  const send = () => {
    window.clearTimeout(timer);
    // After the theme has been applied (useApplyTheme sets several things in a row).
    timer = window.setTimeout(() => {
      const on = useUI.getState().settings.codeMatchTheme;
      const theme = on ? { appearance: document.documentElement.classList.contains("dark") ? ("dark" as const) : ("light" as const), colors: t3Colors(readTokens()) } : null;
      const key = JSON.stringify(theme);
      if (key === last) return;
      last = key;
      setCodeTheme(theme).catch((e) => console.warn("T3 Code theme:", e));
    }, 50);
  };
  send();
  const observer = new MutationObserver(send);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme-preset"] });
  const unsubscribe = useUI.subscribe((s, prev) => {
    if (s.settings.codeMatchTheme !== prev.settings.codeMatchTheme) send();
  });
  return () => {
    window.clearTimeout(timer);
    observer.disconnect();
    unsubscribe();
  };
}
