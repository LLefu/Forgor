import { useEffect } from "react";
import { isMac } from "@/lib/keys";
import { onAllWindows } from "./allWindows";
import { canGoBack, canGoForward, useUI } from "./store";

/**
 * Two-finger swipe on a Mac trackpad goes back / forward, like Chrome: the
 * page gets the swipe as horizontal wheel events, a round arrow slides in
 * from that side while it builds up, and going past `SWIPE_DISTANCE` goes
 * there. A swipe that starts over something that scrolls sideways (the tab
 * bar, a code block, a board) scrolls that instead, and so does one over an
 * element marked `data-no-swipe` (plugins: a canvas or timeline that uses
 * sideways wheel itself). The page can't tell
 * when the fingers lift (no wheel phases in the web), so a gesture ends after
 * `GESTURE_GAP` without events; the momentum after a swipe that went back is
 * swallowed by the same gesture.
 */

/** Sideways travel (CSS px) that goes back / forward. */
export const SWIPE_DISTANCE = 140;
/** Quiet time (ms) that ends a gesture. */
export const GESTURE_GAP = 180;
/** After going somewhere, no new gesture starts for this long (ms): a swipe's momentum can stall past `GESTURE_GAP`. */
export const COOLDOWN = 700;

export type SwipeDirection = "back" | "forward";

export interface SwipeState {
  /** The current gesture: undecided (null), not ours (skip), building up, or done (went somewhere). */
  mode: null | "skip" | "track" | "done";
  /** Sideways travel so far (negative = back). */
  dx: number;
  last: number;
  /** No new gesture before this time (after going somewhere). */
  quietUntil: number;
}

export const idle = (quietUntil = 0): SwipeState => ({ mode: null, dx: 0, last: 0, quietUntil });

export interface WheelInput {
  dx: number;
  dy: number;
  time: number;
  /** Pinch zoom (ctrl) or Shift + mouse wheel: never a swipe. */
  modified: boolean;
  /** Something under the pointer scrolls sideways in this event's direction. */
  scrollsSideways: boolean;
  canBack: boolean;
  canForward: boolean;
}

/**
 * One wheel event: the new state, how far the arrow is (0–1, signed: back is
 * negative) and where to go when it went far enough. Pure, for tests.
 */
export function swipeStep(state: SwipeState, e: WheelInput): { state: SwipeState; progress: number; go?: SwipeDirection } {
  const fresh = e.time - state.last > GESTURE_GAP;
  // Still cooling down after going somewhere: whatever comes now belongs to that swipe.
  let s = fresh && e.time >= state.quietUntil ? idle(state.quietUntil) : fresh ? { ...state, mode: "done" as const } : state;
  s = { ...s, last: e.time };
  if (s.mode === null) {
    // The first events decide: mostly sideways, nothing to scroll there, somewhere to go.
    if (Math.abs(e.dx) < 0.5 && Math.abs(e.dy) < 0.5) return { state: s, progress: 0 };
    const sideways = Math.abs(e.dx) > Math.abs(e.dy) * 1.5;
    const possible = e.dx < 0 ? e.canBack : e.canForward;
    s.mode = !e.modified && sideways && !e.scrollsSideways && possible ? "track" : "skip";
  }
  if (s.mode !== "track") return { state: s, progress: 0 };
  const dx = s.dx + e.dx;
  // Turned back past the start toward a side it can't go: stop at zero.
  const clamped = dx < 0 ? (e.canBack ? dx : 0) : e.canForward ? dx : 0;
  const progress = Math.max(-1, Math.min(1, clamped / SWIPE_DISTANCE));
  if (Math.abs(progress) >= 1) return { state: { ...s, mode: "done", dx: 0, quietUntil: e.time + COOLDOWN }, progress: 0, go: progress < 0 ? "back" : "forward" };
  return { state: { ...s, dx: clamped }, progress };
}

/** Whether `el` or one of its parents can still scroll sideways toward `dx`. */
function scrollsSideways(el: Element | null, dx: number): boolean {
  // A part that uses sideways wheel itself (a canvas, a timeline): `data-no-swipe`.
  if (el?.closest?.("[data-no-swipe]")) return true;
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth + 1) {
      const overflow = node.ownerDocument.defaultView?.getComputedStyle(node).overflowX;
      if (overflow === "auto" || overflow === "scroll") {
        const room = dx < 0 ? node.scrollLeft > 0 : node.scrollLeft + node.clientWidth < node.scrollWidth - 1;
        if (room) return true;
      }
    }
  }
  return false;
}

/** The indicator's look (also in src-tauri/src/swipe.rs, with fixed colors: the webviews have no Forgor tokens). */
const SIZE = 44;
const RING = 2 * Math.PI * 20;

/**
 * The indicator at the window's edge (one per document, made on first use): a
 * round badge that slides in with the swipe, a ring around it filling up, and
 * once far enough it fills with the highlight color and the arrow nudges on.
 */
function indicator(doc: Document): HTMLDivElement {
  const existing = doc.getElementById("forgor-swipe-arrow") as HTMLDivElement | null;
  if (existing) return existing;
  const el = doc.createElement("div");
  el.id = "forgor-swipe-arrow";
  el.setAttribute("aria-hidden", "true");
  el.dataset.testid = "swipe-arrow";
  el.style.cssText = [
    "position:fixed",
    "top:50%",
    `width:${SIZE}px`,
    `height:${SIZE}px`,
    `margin-top:-${SIZE / 2}px`,
    "border-radius:9999px",
    "pointer-events:none",
    "z-index:2147483647",
    "opacity:0",
    "background:var(--popover)",
    "color:var(--foreground)",
    "box-shadow:var(--float-shadow)",
    "transition:opacity 140ms ease, background-color 160ms ease, color 160ms ease, transform 160ms cubic-bezier(.2,.9,.3,1.4)",
  ].join(";");
  el.innerHTML = `<svg width="${SIZE}" height="${SIZE}" viewBox="0 0 44 44" fill="none" style="display:block">
    <circle cx="22" cy="22" r="20" stroke="currentColor" stroke-opacity=".1" stroke-width="2"/>
    <circle data-ring cx="22" cy="22" r="20" stroke="var(--primary)" stroke-width="2" stroke-linecap="round" stroke-dasharray="${RING}" stroke-dashoffset="${RING}" transform="rotate(-90 22 22)" style="transition:opacity 160ms"/>
    <g data-arrow style="transition:transform 160ms cubic-bezier(.2,.9,.3,1.4)"><path d="M25 15l-7 7 7 7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></g>
  </svg>`;
  doc.body.appendChild(el);
  return el;
}

function showArrow(doc: Document, progress: number) {
  const el = indicator(doc);
  if (progress === 0) {
    el.style.opacity = "0";
    return;
  }
  const back = progress < 0;
  const p = Math.abs(progress);
  // Slides in from its edge as the swipe builds up (eased), ending 14px inside.
  const offset = `${-SIZE + (1 - (1 - p) ** 2) * (SIZE + 14)}px`;
  el.style.left = back ? offset : "";
  el.style.right = back ? "" : offset;
  el.style.opacity = String(Math.min(1, p * 2));
  const ready = p > 0.85;
  el.style.background = ready ? "var(--primary)" : "var(--popover)";
  el.style.color = ready ? "var(--primary-foreground)" : "var(--foreground)";
  el.style.transform = `${back ? "" : "scaleX(-1) "}scale(${ready ? 1.08 : 1})`;
  const ring = el.querySelector<SVGCircleElement>("[data-ring]");
  if (ring) {
    ring.setAttribute("stroke-dashoffset", String(RING * (1 - p)));
    ring.style.opacity = ready ? "0" : "1";
  }
  const arrow = el.querySelector<SVGGElement>("[data-arrow]");
  if (arrow) arrow.style.transform = ready ? "translateX(-2px)" : "";
}

/** Mounted once (Shell): swipes in every Forgor window. */
export function useSwipeNavigation() {
  useEffect(() => {
    if (!isMac) return;
    let state = idle();
    let shownIn: Document | null = null;
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      if (shownIn) showArrow(shownIn, 0);
      shownIn = null;
    };
    return onAllWindows(
      "wheel",
      (e) => {
        const target = e.target as Element | null;
        const ui = useUI.getState();
        const result = swipeStep(state, {
          dx: e.deltaX,
          dy: e.deltaY,
          time: e.timeStamp,
          modified: e.ctrlKey || e.shiftKey,
          // Only asked when a gesture starts (the first event decides).
          scrollsSideways: state.mode === null || e.timeStamp - state.last > GESTURE_GAP ? scrollsSideways(target, e.deltaX) || !!target?.closest?.("[role=dialog]") : false,
          canBack: canGoBack(ui),
          canForward: canGoForward(ui),
        });
        state = result.state;
        const doc = target?.ownerDocument ?? document;
        if (shownIn && shownIn !== doc) hide();
        if (result.progress !== 0 || shownIn) {
          shownIn = doc;
          showArrow(doc, result.progress);
        }
        clearTimeout(hideTimer);
        hideTimer = setTimeout(hide, GESTURE_GAP);
        if (result.go) {
          hide();
          if (result.go === "back") ui.goBack();
          else ui.goForward();
        }
      },
      false,
    );
  }, []);
}
