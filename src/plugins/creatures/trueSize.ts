import { create } from "zustand";

/**
 * Sprites at their true size (the user's choice, Dec 2026, over each trimmed and zoomed to fill
 * its box): every sprite in boxes of one size gets the same scale, the largest drawn creature seen
 * so far fills its box, the rest in proportion, so a small creature stays small. The largest drawn
 * part seen (as a fraction of the picture) is kept in localStorage. Sprites with `upscale` (the
 * sidebar's, too tiny otherwise) are still trimmed and zoomed.
 */
const MAX_KEY = "forgor.creatures.true-size-max";
const savedMax = (() => {
  try {
    const m = JSON.parse(localStorage.getItem(MAX_KEY) ?? "null") as { w: number; h: number } | null;
    return m && m.w > 0 && m.h > 0 && m.w <= 1 && m.h <= 1 ? m : { w: 0.3, h: 0.3 };
  } catch {
    return { w: 0.3, h: 0.3 };
  }
})();
export const useTrueSize = create<{ maxW: number; maxH: number }>(() => ({
  maxW: savedMax.w,
  maxH: savedMax.h,
}));
/** A sprite's drawn part, as a fraction of its picture: grows the largest seen. */
export function noteDrawn(w: number, h: number) {
  const { maxW, maxH } = useTrueSize.getState();
  if (w <= maxW && h <= maxH) return;
  const next = { maxW: Math.max(maxW, w), maxH: Math.max(maxH, h) };
  useTrueSize.setState(next);
  localStorage.setItem(MAX_KEY, JSON.stringify({ w: next.maxW, h: next.maxH }));
}
