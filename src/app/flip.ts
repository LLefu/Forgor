import { useLayoutEffect, useRef, type RefObject } from "react";
import { takeLanding } from "./dragFloat";

/** Sliding into place: quick, settling softly. */
export const SLIDE = "cubic-bezier(0.22, 1, 0.36, 1)";
/** Popping in, or snapping back: a small overshoot. */
export const SPRING = "cubic-bezier(0.34, 1.4, 0.64, 1)";

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function measure(root: HTMLElement): Map<string, DOMRect> {
  const rects = new Map<string, DOMRect>();
  // A dragged tab hidden out of the layout isn't somewhere to slide from (it sits at the bar's left).
  for (const node of root.querySelectorAll<HTMLElement>("[data-flip]:not([data-flip-hidden])")) rects.set(node.dataset.flip!, node.getBoundingClientRect());
  return rects;
}

/**
 * Animates the `[data-flip]` children of `root` between renders (FLIP): what
 * moved slides from where it was drawn to its new place, what's new pops in.
 * Where things were is read while rendering, before React changes the page,
 * so an animation that's still running is picked up from where it is.
 */
export function useFlip(root: RefObject<HTMLElement | null>) {
  const before = useRef<Map<string, DOMRect> | null>(null);
  if (root.current) before.current = measure(root.current);
  useLayoutEffect(() => {
    const el = root.current;
    const prev = before.current;
    before.current = null;
    if (!el || !prev || reduced()) return;
    for (const node of el.querySelectorAll<HTMLElement>("[data-flip]")) {
      for (const a of node.getAnimations()) if (a.id === "flip") a.cancel();
      const now = node.getBoundingClientRect();
      if (!now.width || node.dataset.flipHidden !== undefined) continue;
      // Just dropped: from where it was let go (the dragged copy, dragFloat.ts), also from above or below.
      const landed = takeLanding(node.dataset.flip!, node.ownerDocument);
      if (landed) {
        const dy = landed.top - now.top;
        node.animate([{ transform: `translate(${landed.left - now.left}px, ${dy}px) scale(1.04)` }, { transform: "none" }], { duration: Math.abs(dy) > 20 ? 320 : 220, easing: SLIDE }).id = "flip";
        continue;
      }
      const was = prev.get(node.dataset.flip!);
      if (!was) {
        if (prev.size) node.animate([{ opacity: 0, transform: "scale(0.8)" }, { opacity: 1, transform: "none" }], { duration: 240, easing: SPRING }).id = "flip";
        continue;
      }
      const dx = was.left - now.left;
      if (Math.abs(dx) > 0.5) node.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], { duration: 260, easing: SLIDE }).id = "flip";
    }
  });
}
