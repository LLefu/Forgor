import { useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A Responsive size in the page's own px: `height` null = the whole height. */
export interface ResponsiveSize {
  width: number;
  height: number | null;
}

export const RESPONSIVE_MIN = { width: 280, height: 240 };
export const RESPONSIVE_DEFAULT: ResponsiveSize = { width: 1024, height: null };

/** A saved size, checked (`null` / junk = the default). */
export function readResponsiveSize(raw: string | null): ResponsiveSize {
  try {
    const s = JSON.parse(raw ?? "null") as Partial<ResponsiveSize> | null;
    if (s && typeof s.width === "number" && s.width >= RESPONSIVE_MIN.width) {
      return { width: Math.round(s.width), height: typeof s.height === "number" && s.height >= RESPONSIVE_MIN.height ? Math.round(s.height) : null };
    }
  } catch {
    /* the default size */
  }
  return RESPONSIVE_DEFAULT;
}

type Edge = "left" | "right" | "bottom" | "corner-left" | "corner-right";

/**
 * Responsive (the Hubspot and Browser tabs): a child webview's page at any size, centred, dragged at
 * its sides (both grow together, it stays centred), its bottom, or a bottom corner; double-click a
 * handle for the whole height again. A handle takes pointer capture (and on macOS AppKit sends a
 * drag's moves to the view it started in), so the moves keep coming to this page over the webview,
 * which resizes live. `children` is the element the webview is placed over. `onSize(size, save)`:
 * save at the end of a drag only. `prefix` names the test ids (`<prefix>-responsive`,
 * `<prefix>-resize-<edge>`, `<prefix>-responsive-size`); the area is marked `data-inspector-area`,
 * where a docked Web Inspector goes.
 */
export function ResponsiveFrame({
  size,
  onSize,
  zoom,
  prefix,
  areaTestId,
  children,
}: {
  size: ResponsiveSize;
  onSize: (size: ResponsiveSize, save: boolean) => void;
  zoom: number;
  prefix: string;
  areaTestId: string;
  children: ReactNode;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const start = (edge: Edge, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const win = target.ownerDocument.defaultView ?? window;
    const box = area.current!.getBoundingClientRect();
    const from = { x: e.clientX, y: e.clientY, ...size, height: size.height ?? (box.height - 24) * zoom };
    let last = size;
    let moved = false;
    const move = (m: PointerEvent) => {
      // A click (or the double-click for the whole height) isn't a drag: the cover would take the second click.
      if (!moved && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 3) return;
      if (!moved) setDragging(true);
      moved = true;
      const dx = (m.clientX - from.x) * zoom;
      const dy = (m.clientY - from.y) * zoom;
      const sideways = edge === "bottom" ? 0 : edge === "left" || edge === "corner-left" ? -dx : dx;
      const width = Math.round(Math.min((box.width - 32) * zoom, Math.max(RESPONSIVE_MIN.width, from.width + 2 * sideways)));
      const height = edge === "left" || edge === "right" ? size.height : Math.round(Math.min((box.height - 24) * zoom, Math.max(RESPONSIVE_MIN.height, from.height + dy)));
      last = { width, height };
      onSize(last, false);
    };
    const up = () => {
      win.removeEventListener("pointermove", move);
      win.removeEventListener("pointerup", up);
      setDragging(false);
      if (moved) onSize(last, true);
    };
    win.addEventListener("pointermove", move);
    win.addEventListener("pointerup", up);
  };
  const fullHeight = () => onSize({ ...size, height: null }, true);
  const handle = (edge: Edge, className: string, label: string) => (
    <div
      role="separator"
      aria-label={label}
      onPointerDown={(e) => start(edge, e)}
      onDoubleClick={fullHeight}
      className={cn("absolute z-10 flex items-center justify-center", className)}
      data-testid={`${prefix}-resize-${edge}`}
    >
      <span className={cn("rounded-full bg-muted-foreground/40", edge === "bottom" ? "h-1 w-8" : edge.startsWith("corner") ? "size-2" : "h-8 w-1")} />
    </div>
  );
  // The webview isn't zoomed with Forgor's page: its px are px / zoom here.
  const style = { width: size.width / zoom, height: size.height ? size.height / zoom : undefined };
  return (
    <div ref={area} className="relative flex min-h-0 flex-1 justify-center overflow-hidden bg-muted px-4 pb-6 pt-0" data-testid={areaTestId} data-device="responsive" data-inspector-area>
      <div className={cn("relative flex max-w-full shrink-0 flex-col", !size.height && "h-full")} style={style} data-testid={`${prefix}-responsive`}>
        {children}
        {handle("left", "-left-3 top-0 h-full w-3 cursor-ew-resize", "Drag to change the width")}
        {handle("right", "-right-3 top-0 h-full w-3 cursor-ew-resize", "Drag to change the width")}
        {handle("bottom", "-bottom-3 left-0 h-3 w-full cursor-ns-resize", "Drag to change the height (double-click: the whole height)")}
        {handle("corner-left", "-bottom-3 -left-3 size-3 cursor-nesw-resize", "Drag to change the size")}
        {handle("corner-right", "-bottom-3 -right-3 size-3 cursor-nwse-resize", "Drag to change the size")}
      </div>
      <span className="pointer-events-none absolute bottom-1 right-3 font-mono text-[10px] tabular-nums text-muted-foreground" data-testid={`${prefix}-responsive-size`}>
        {size.width} × {size.height ?? "full"}
      </span>
      {dragging && <div className="absolute inset-0 z-20 cursor-grabbing" />}
    </div>
  );
}
