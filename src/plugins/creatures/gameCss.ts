import { useOwnerWindow } from "@/app/windowContext";
import { usePortalContainer } from "@/components/ui/popover";
import type { GamePackage } from "./host/loader";

/**
 * The game brings its own Tailwind utilities, in the same `utilities` layer as Forgor's and later on
 * the page. Unscoped, its `px-1` beat Forgor's `pl-[72px]` everywhere in the app: tabs slid under the
 * macOS window buttons (2.3.2). So its utilities only count inside the elements marked here.
 */
export const GAME_UI = { "data-crinkle-ui": "" };
const MARKED = "[data-crinkle-ui]";
/** The game's page and popups, and the sprite being dragged (the game puts that copy straight in <body>). */
const SCOPE = `${MARKED}, body > [aria-hidden="true"][style*="2147483000"]`;

/** Index of the `}` closing the block whose `{` is at `open` (strings, comments and escapes skipped); -1 if it never closes. */
function blockEnd(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    const c = css[i];
    if (c === "\\") i++;
    else if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end < 0) return -1;
      i = end + 1;
    } else if (c === '"' || c === "'") {
      for (i++; i < css.length && css[i] !== c; i++) if (css[i] === "\\") i++;
    } else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return -1;
}

/** Puts what's in `@layer utilities` in an `@scope`; the rest (tokens, @property, keyframes, the game's own classes) stays. */
export function scopeUtilities(css: string): string {
  const layer = /@layer\s+utilities\s*\{/g;
  let out = "";
  let at = 0;
  for (let m = layer.exec(css); m; m = layer.exec(css)) {
    const open = layer.lastIndex - 1;
    const end = blockEnd(css, open);
    if (end < 0) break;
    out += `${css.slice(at, open + 1)}@scope (${SCOPE}){${css.slice(open + 1, end)}}`;
    at = end;
    layer.lastIndex = end;
  }
  return out + css.slice(at);
}

/** The (already checked) package with its CSS scoped. A webview without `@scope` (before Safari 17.4) keeps it as it is: a game without styles is worse. */
export function withScopedCss(pkg: GamePackage): GamePackage {
  if (typeof window === "undefined" || !("CSSScopeRule" in window)) return pkg;
  return { ...pkg, files: Object.fromEntries(Object.entries(pkg.files).map(([name, text]) => [name, name.endsWith(".css") ? scopeUtilities(text) : text])) };
}

/** Where the game's popups go: a marked element in the place Forgor's own would go, so the game's utilities reach them. */
export function useGamePortalContainer(): HTMLElement {
  const { win } = useOwnerWindow();
  const parent = usePortalContainer() ?? win.document.body;
  if (parent.closest(MARKED)) return parent;
  const existing = parent.querySelector<HTMLElement>(`:scope > ${MARKED}[data-portal]`);
  if (existing) return existing;
  const el = parent.ownerDocument.createElement("div");
  el.dataset.crinkleUi = "";
  el.dataset.portal = "";
  el.style.display = "contents";
  parent.appendChild(el);
  return el;
}
