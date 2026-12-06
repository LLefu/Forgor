import { useEffect } from "react";
import { isTauri } from "@/platform/env";
import { isMac } from "@/lib/keys";
import { dragWindow, toggleWindowZoom } from "@/platform/windows";
import { onAllWindows } from "./allWindows";

/**
 * macOS desktop app: no title bar row (windows.rs `overlay_title_bar`). The
 * page reaches the top of the window, the window buttons float over its
 * top-left corner (centred on the sidebar header and the first tab bar), and
 * the empty parts of those bars move the window, like Chrome's tab strip.
 * Windows keeps its native title bar.
 */
export const overlayTitleBar = isTauri() && isMac;

/** Room the window buttons take in the sidebar header (from the window's left edge; they end at 68px, windows.rs). The collapsed sidebar (76px wide) has a row of its own for them. */
export const SIDEBAR_INSET = "pl-[82px]";
/** …and in a tab bar at the window's top-left (it starts 8px in, inside the card). */
export const TABBAR_INSET = "pl-[72px]";

/**
 * `data-window-drag`: the element and everything in it that isn't a control.
 * `data-window-drag-self`: only the element itself (the window's background around the cards).
 */
const CONTROLS = "button, a, input, textarea, select, [role=tab], [role=button], [draggable=true], [contenteditable=true], [data-no-window-drag]";

function regionOf(target: Element): Element | null {
  if (target.hasAttribute("data-window-drag-self")) return target;
  const region = target.closest("[data-window-drag]");
  if (!region) return null;
  const control = target.closest(CONTROLS);
  return control && region.contains(control) ? null : region;
}

/** Mounted once (Shell): presses on the bars move their window, a double click zooms it. */
export function useWindowDragging() {
  useEffect(() => {
    if (!overlayTitleBar) return;
    return onAllWindows("mousedown", (e) => {
      if (e.button !== 0 || e.defaultPrevented) return;
      const target = e.target as Element | null;
      if (!target?.closest || !regionOf(target)) return;
      const id = target.closest("[data-window]")?.getAttribute("data-window") ?? "main";
      e.preventDefault();
      if (e.detail === 2) void toggleWindowZoom(id);
      else if (e.detail === 1) void dragWindow(id);
    });
  }, []);
}
