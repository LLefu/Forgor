import { useEffect, type RefObject } from "react";
import { useUI } from "@/app/store";
import { showError } from "@/components/Toasts";

/**
 * Things from the main page that must not end up behind a child webview (it
 * always draws on top of the page), and the drop zones of a dragged tab
 * (Workspace.tsx). Tooltips are left out: they'd make it flicker while
 * hovering the buttons above it.
 */
const OVERLAYS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]:not(:has([role="tooltip"])), [data-drop-overlay]';

export type Rect = { x: number; y: number; width: number; height: number };

/**
 * Keeps a child webview (T3 Code, Slack: src-tauri/src/code_view.rs,
 * slack_view.rs) over the element `ref` points at: placed on every resize,
 * hidden while a dialog/menu/popover overlaps it and when the page unmounts.
 * `place` gets CSS pixels of this page and the page zoom.
 */
export function useWebviewPlacement(ref: RefObject<HTMLElement | null>, place: (rect: Rect, zoom: number) => Promise<void>, hide: () => Promise<void>) {
  const zoom = useUI((s) => s.settings.zoom);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        const covered = [...document.querySelectorAll(OVERLAYS)].some((o) => overlaps(o.getBoundingClientRect(), r));
        if (covered) return void hide().catch(showError);
        void place({ x: r.left, y: r.top, width: r.width, height: r.height }, zoom).catch(showError);
      });
    };
    update();
    const resize = new ResizeObserver(update);
    resize.observe(el);
    window.addEventListener("resize", update);
    // Dialogs and menus portal into <body>: hide the webview while one covers it.
    const overlays = new MutationObserver(update);
    overlays.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state", "style"] });
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      overlays.disconnect();
      window.removeEventListener("resize", update);
      void hide().catch(showError);
    };
  }, [ref, place, hide, zoom]);
}

function overlaps(a: DOMRect, b: DOMRect) {
  return a.width > 0 && a.height > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}
