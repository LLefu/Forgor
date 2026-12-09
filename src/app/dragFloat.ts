import { onAllWindows } from "./allWindows";

/**
 * The tab being dragged, drawn by us instead of the browser's drag picture:
 * that picture was a second copy (WebKit drew it a tab's height below the
 * pointer under the overlay title bar) next to the tab still in the bar. The
 * copy here follows the pointer: along the tab bar at its height (held back at
 * its group's edge while the bar holds it there), freely over a page, in
 * whichever Forgor window the pointer is in. On a drop, the tab slides from
 * where it was let go into its place (`takeLanding`, used by useFlip).
 */

const SLIDE = "cubic-bezier(0.22, 1, 0.36, 1)";

/** A transparent picture for setDragImage: the browser draws nothing of its own. */
const EMPTY =
  typeof Image === "undefined" ? null : Object.assign(new Image(1, 1), { src: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" });

type Float = {
  el: HTMLElement;
  copy: HTMLElement;
  /** Held by its group (letting go pops it). */
  ringed: boolean;
  /** Where it was grabbed, from its top left. */
  dx: number;
  dy: number;
  w: number;
  h: number;
  /** Its `[data-flip]` parts, by their left inside it (a whole group's tabs). */
  parts: { id: string; left: number; width: number }[];
  x: number;
  y: number;
  mode: "" | "bar" | "held" | "free";
};

/** How far (px) the pointer can go above or below a tab bar before the tab lets go of it. */
export const STICK = 72;

type BarHooks = { over: (x: number) => void; drop: (x: number) => void; leave: () => void };
const bars = new Map<HTMLElement, BarHooks>();

/** A tab bar takes part: it plans and drops for the tab held by it while the pointer is above or below it. */
export function registerBar(el: HTMLElement, hooks: BarHooks): () => void {
  bars.set(el, hooks);
  return () => {
    if (bars.get(el) === hooks) bars.delete(el);
  };
}

/** How far the pointer is above (−) or below (+) `bar`; null beside it or in another window. */
export function offBar(bar: HTMLElement, x: number, y: number, doc: Document): number | null {
  if (bar.ownerDocument !== doc) return null;
  const b = bar.getBoundingClientRect();
  if (x < b.left || x > b.right) return null;
  return y < b.top ? y - b.top : y > b.bottom ? y - b.bottom : 0;
}

let float: Float | null = null;
/** The bar it was last over, and whether it was pulled away from it (up/down past STICK, or sideways). */
let stuck: HTMLElement | null = null;
let torn = false;
/** Off `stuck` by this much (− above, + below) while still held by it; 0 = over a bar or free. */
let away = 0;
let tracked: Event | null = null;

/** The pointer left the tab bar up or down, but not far: the bar still holds the tab (drop zones stay off). */
export const heldOffBar = () => !!float && !!stuck && !torn && away !== 0;
/** The group still holding the tab (left/right of its run in the bar): the tab stays inside it until it lets go. */
let hold: { left: number; right: number; pull: number } | null = null;
let stopMoving: (() => void) | null = null;
const landings = new Map<string, { rect: DOMRect; doc: Document; at: number }>();

/** Called from the drag's dragstart: hides the browser's picture and lifts a copy of `source`. */
export function liftTab(e: React.DragEvent, source: HTMLElement) {
  dropFloat(false);
  if (EMPTY) e.dataTransfer.setDragImage(EMPTY, 0, 0);
  const r = source.getBoundingClientRect();
  const doc = source.ownerDocument;
  const copy = source.cloneNode(true) as HTMLElement;
  // A copy, not a tab: tests, drop planning and FLIP must not find it.
  for (const n of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) {
    for (const a of ["data-testid", "data-drop-item", "data-flip", "data-tab-id", "data-chip", "data-run-tabs", "id"]) n.removeAttribute(a);
  }
  copy.style.width = `${r.width}px`;
  copy.style.opacity = "1";
  const el = doc.createElement("div");
  el.setAttribute("aria-hidden", "true");
  el.className = "pointer-events-none fixed left-0 top-0 z-[2147483000]";
  copy.classList.add("rounded-md", "bg-background", "shadow-float");
  el.style.cssText += `width:${r.width}px;height:${r.height}px;will-change:transform;`;
  el.appendChild(copy);
  const parts = [source, ...source.querySelectorAll<HTMLElement>("[data-flip]")]
    .filter((n) => n.dataset.flip)
    .map((n) => {
      const b = n.getBoundingClientRect();
      return { id: n.dataset.flip!, left: b.left - r.left, width: b.width };
    });
  stuck = source.closest<HTMLElement>('[data-testid="tabbar"]');
  torn = false;
  away = 0;
  float = { el, copy, ringed: false, dx: e.clientX - r.left, dy: e.clientY - r.top, w: r.width, h: r.height, parts, x: r.left, y: r.top, mode: "bar" };
  place(r.left, r.top, "bar");
  doc.body.appendChild(el);
  // A little lift as it comes out of the bar.
  // On the copy, not the moved element: there the scale also scaled its distance from the window's left.
  copy.style.scale = "1.04";
  copy.animate([{ scale: "1" }, { scale: "1.04" }], { duration: 160, easing: SLIDE });
  stopMoving ??= startMoving();
}

/** The tab's own group holds it (its borders in the bar; `pull` 0–1: how far sideways towards letting go), null when it has let go or isn't in one. */
export function holdFloat(next: { left: number; right: number; pull: number } | null) {
  hold = next;
}

function place(x: number, y: number, mode: Float["mode"]) {
  if (!float) return;
  // Switching between following the bar, being held and floating free: a short glide, else it jumps.
  float.el.style.transition = float.mode && mode !== float.mode ? `transform 180ms ${SLIDE}` : "none";
  float.x = x;
  float.y = y;
  float.mode = mode;
  float.el.style.transform = `translate(${x}px, ${y}px)`;
}

/** Before anything else sees the event (capture): is the tab still held by its bar? Then the bar plans from here. */
function track(e: DragEvent) {
  if (!float || e === tracked) return;
  tracked = e;
  const target = e.target as Element | null;
  const bar = target?.closest?.<HTMLElement>('[data-testid="tabbar"]');
  if (bar) {
    stuck = bar;
    torn = false;
    away = 0;
    return;
  }
  away = 0;
  if (!stuck || torn) return;
  const off = offBar(stuck, e.clientX, e.clientY, target?.ownerDocument ?? document);
  if (off !== null && Math.abs(off) < STICK) {
    away = off;
    // Let go here, it lands in the bar.
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    bars.get(stuck)?.over(e.clientX);
    return;
  }
  torn = true;
  hold = null;
  bars.get(stuck)?.leave();
}

/** Letting go of its group: a little pop as it comes loose (the group's box edge glowed while it was pulled, TabBar). */
function ring() {
  if (!float) return;
  const held = !!hold;
  if (held === float.ringed) return;
  float.ringed = held;
  if (!held) float.copy.animate([{ scale: "1.04" }, { scale: "1.1" }, { scale: "1.04" }], { duration: 260, easing: "cubic-bezier(0.34, 1.4, 0.64, 1)" });
}

/** Kept inside the group holding it: it catches on the border it's pulled towards. */
function inGroup(x: number): number {
  if (!float || !hold) return x;
  return Math.max(hold.left, Math.min(x, hold.right - float.w));
}

function startMoving(): () => void {
  const over = (e: DragEvent) => {
    if (!float) return;
    const target = e.target as Element | null;
    const doc = target?.ownerDocument ?? document;
    if (float.el.ownerDocument !== doc || !float.el.isConnected) doc.body.appendChild(float.el);
    float.el.style.visibility = "";
    const bar = target?.closest?.<HTMLElement>('[data-testid="tabbar"]');
    if (bar) {
      const b = bar.getBoundingClientRect();
      const y = b.top + (b.height - float.h) / 2;
      place(inGroup(e.clientX - float.dx), y, "bar");
    } else if (stuck && heldOffBar()) {
      // Held by the bar above or below: it stays on the bar until it lets go.
      const b = stuck.getBoundingClientRect();
      place(inGroup(e.clientX - float.dx), b.top + (b.height - float.h) / 2, "bar");
    } else {
      place(e.clientX - float.dx, e.clientY - float.dy, "free");
    }
    ring();
  };
  const drop = (e: DragEvent) => {
    track(e);
    if (!heldOffBar() || !stuck) return;
    // Let go just above or below the bar: into the bar, not the page underneath (its drop zones).
    e.preventDefault();
    e.stopPropagation();
    bars.get(stuck)?.drop(e.clientX);
  };
  const leave = (e: DragEvent) => {
    if (!float || e.relatedTarget) return;
    const w = (e.target as Element | null)?.ownerDocument?.defaultView;
    // Out of the window (WebKit's dragleave has no relatedTarget inside it either).
    if (w && (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= w.innerWidth || e.clientY >= w.innerHeight)) float.el.style.visibility = "hidden";
  };
  // Bubbling, so the bar has planned (and set `hold`) first.
  const stops = [onAllWindows("dragover", track, true), onAllWindows("dragover", over), onAllWindows("dragleave", leave), onAllWindows("drop", drop, true)];
  return () => stops.forEach((s) => s());
}

/** The drag ended: the copy goes; `land` (a drop) lets the tab slide from where it was into its place. */
export function dropFloat(land = true) {
  const f = float;
  float = null;
  hold = null;
  stuck = null;
  torn = false;
  away = 0;
  stopMoving?.();
  stopMoving = null;
  if (!f) return;
  if (land && f.el.style.visibility !== "hidden") {
    const doc = f.el.ownerDocument;
    for (const p of f.parts) landings.set(p.id, { rect: new DOMRect(f.x + p.left, f.y, p.width, f.h), doc, at: performance.now() });
  }
  f.el.remove();
}

/** Where a dropped tab (by its `data-flip` id) was let go, once, for the next render of its bar. */
export function takeLanding(id: string, doc: Document): DOMRect | null {
  const l = landings.get(id);
  if (!l) return null;
  landings.delete(id);
  return l.doc === doc && performance.now() - l.at < 600 ? l.rect : null;
}
