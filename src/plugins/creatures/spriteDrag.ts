/**
 * A dragged creature is its picture (the user's ask, Dec 2026): from the team, the PC and the
 * daycare alike, the browser's own drag picture (a ghost of the whole card or key) is swapped for
 * a copy of the sprite as it is drawn, following the pointer. The creature left behind dims.
 *
 * The draggable element marks its picture with `data-drag-sprite`; without one its first `<img>`'s box is used.
 */

/** A transparent picture for setDragImage: the browser draws nothing of its own. */
const EMPTY =
  typeof Image === "undefined" ? null : Object.assign(new Image(1, 1), { src: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" });

let stop: (() => void) | null = null;

/** From a dragstart: lift the sprite of `e.currentTarget`. */
export function liftSprite(e: React.DragEvent) {
  stop?.();
  const card = e.currentTarget as HTMLElement;
  const source = card.querySelector<HTMLElement>("[data-drag-sprite]") ?? card.querySelector("img")?.parentElement ?? null;
  const r = source?.getBoundingClientRect();
  if (!source || !r || !r.width || !r.height) return;
  if (EMPTY) e.dataTransfer.setDragImage(EMPTY, 0, 0);
  const doc = source.ownerDocument;

  const copy = source.cloneNode(true) as HTMLElement;
  for (const n of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) n.removeAttribute("data-testid");
  copy.style.cssText += "width:100%;height:100%;opacity:1;";
  const el = doc.createElement("div");
  el.setAttribute("aria-hidden", "true");
  el.style.cssText = `position:fixed;left:0;top:0;width:${r.width}px;height:${r.height}px;pointer-events:none;z-index:2147483000;will-change:transform;filter:drop-shadow(3px 3px 0 rgba(16,20,32,0.35));`;
  el.appendChild(copy);
  const dx = e.clientX - r.left;
  const dy = e.clientY - r.top;
  const move = (x: number, y: number) => {
    el.style.transform = `translate(${x - dx}px, ${y - dy}px) scale(1.08)`;
  };
  move(e.clientX, e.clientY);
  doc.body.appendChild(el);
  // Later: the browser takes its (empty) picture of the page first.
  requestAnimationFrame(() => {
    if (el.isConnected) source.style.opacity = "0.25";
  });

  const over = (ev: DragEvent) => {
    // The last events of a drag can come without a position.
    if (ev.clientX || ev.clientY) move(ev.clientX, ev.clientY);
  };
  const end = () => stop?.();
  // A moved card unmounts before its dragend: the drop (any target in this document) ends it too.
  const events = ["drop", "dragend", "pointerdown", "mousedown"] as const;
  doc.addEventListener("dragover", over, true);
  for (const name of events) doc.addEventListener(name, end, true);
  stop = () => {
    stop = null;
    el.remove();
    source.style.opacity = "";
    doc.removeEventListener("dragover", over, true);
    for (const name of events) doc.removeEventListener(name, end, true);
  };
}
