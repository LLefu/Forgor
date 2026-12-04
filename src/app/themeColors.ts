import type { ThemeToken } from "@/lib/themeTokens";

/**
 * The colors Forgor shows right now, for pages in child webviews that take
 * Forgor's theme (T3 Code, Slack Forgor).
 */

/**
 * These tokens as `#rrggbb`, as the page shows them. Some are `color-mix()`
 * and the computed value may be `color(srgb …)`, so each is painted on a 1px
 * canvas and read back. `host`: where the tokens are read (a theme preview
 * sets its own on an element).
 */
export function readThemeColors<T extends ThemeToken>(tokens: readonly T[], host: HTMLElement = document.body): Partial<Record<T, string>> {
  const probe = document.createElement("span");
  probe.style.display = "none";
  host.append(probe);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const out: Partial<Record<T, string>> = {};
  try {
    if (!ctx) return out;
    for (const token of new Set(tokens)) {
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

export const isDarkTheme = () => document.documentElement.classList.contains("dark");

/**
 * Calls `changed` now and whenever Forgor's theme may have changed (<html>'s
 * class, inline tokens, preset), a moment after, since useApplyTheme sets
 * several things in a row. Returns the stop function.
 */
export function watchTheme(changed: () => void): () => void {
  let timer = 0;
  const later = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(changed, 50);
  };
  later();
  const observer = new MutationObserver(later);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme-preset"] });
  return () => {
    window.clearTimeout(timer);
    observer.disconnect();
  };
}
