import { useEffect, useRef, useState } from "react";
import { noteDrawn, useTrueSize } from "./trueSize";
import { cn } from "@/lib/utils";
import { FALLBACK_SPRITE } from "./dex/sprites";

// ── Where the creature is in its picture ────────────────────────────────────

/** The drawn part of a picture (alpha above a threshold), in its own pixels, and its natural size. */
export interface SpriteBounds {
  x: number;
  y: number;
  w: number;
  h: number;
  nw: number;
  nh: number;
}

const known = new Map<string, SpriteBounds | null>();
const reading = new Map<string, Promise<SpriteBounds | null>>();

/**
 * Reads a picture's drawn area once per address (cached). null: it can't be read (a site without
 * CORS taints the canvas) or is empty. Read from a copy loaded with CORS, so the shown picture
 * still loads from such sites.
 */
export function spriteBounds(url: string): Promise<SpriteBounds | null> {
  if (known.has(url)) return Promise.resolve(known.get(url)!);
  let p = reading.get(url);
  if (!p) {
    p = new Promise<SpriteBounds | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const nw = img.naturalWidth;
          const nh = img.naturalHeight;
          const canvas = document.createElement("canvas");
          canvas.width = nw;
          canvas.height = nh;
          const ctx = canvas.getContext("2d");
          if (!ctx || !nw || !nh) return resolve(null);
          ctx.drawImage(img, 0, 0);
          const data = ctx.getImageData(0, 0, nw, nh).data;
          let x0 = nw,
            y0 = nh,
            x1 = -1,
            y1 = -1;
          for (let y = 0; y < nh; y++)
            for (let x = 0; x < nw; x++)
              if (data[(y * nw + x) * 4 + 3] > 24) {
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
                if (y < y0) y0 = y;
                if (y > y1) y1 = y;
              }
          resolve(x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, nw, nh });
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    }).then((b) => {
      known.set(url, b);
      reading.delete(url);
      return b;
    });
    reading.set(url, p);
  }
  return p;
}

/** `spriteBounds` as a hook: undefined while reading, null when it can't be read. */
export function useSpriteBounds(url: string | null): SpriteBounds | null | undefined {
  const [bounds, setBounds] = useState(() => (url ? known.get(url) : undefined));
  useEffect(() => {
    if (!url) return setBounds(undefined);
    if (known.has(url)) return setBounds(known.get(url));
    setBounds(undefined);
    let live = true;
    void spriteBounds(url).then((b) => live && setBounds(b));
    return () => {
      live = false;
    };
  }, [url]);
  return bounds;
}

// ── The picture ─────────────────────────────────────────────────────────────

/**
 * A creature's picture; the fallback egg when there's none (null, "") or it doesn't load; nothing
 * while its address is still loading (undefined).
 *
 * Pixel art is drawn with hard pixels only when it's shown at least twice its own size: shrunk (a
 * 96 px sprite in a 48 px key) nearest-neighbour drops every other pixel and looked broken, and
 * between 1× and 2× the pixels come out uneven. Otherwise it's scaled smoothly. `smooth`: always
 * smooth (artwork).
 *
 * `trim`: the empty room around the creature is cut off and it fills the box (sprites are mostly
 * empty: the creature took a third of a PC key). Pictures that can't be read stay whole.
 */
/**
 * `trim`: scaled by the drawn part (see above). `scaleFor` picks that scale itself (default: fill
 * the box); `anchor: "bottom"` stands the drawn part on the box's bottom edge instead of centring it.
 */
export function Sprite({
  src,
  alt,
  className,
  smooth,
  trim,
  scaleFor,
  anchor = "center",
  upscale,
}: {
  src: string | null | undefined;
  alt: string;
  className?: string;
  smooth?: boolean;
  trim?: boolean;
  scaleFor?: (bounds: SpriteBounds, box: { w: number; h: number }) => number;
  anchor?: "center" | "bottom";
  /** Trimmed and zoomed to fill its box instead of at its true size (the sidebar's tiny sprites). */
  upscale?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const missing = !src || failed === src;
  // True size (trueSize.ts) for pixel sprites, never artwork; `upscale` keeps the old trim and zoom.
  const trueSize = !smooth && !upscale;
  if (upscale) trim = true;
  const boxed = trim || trueSize;
  if (trueSize) trim = false;
  const url = missing ? FALLBACK_SPRITE : src;
  const bounds = useSpriteBounds(boxed ? url : null);
  const { maxW, maxH } = useTrueSize();
  useEffect(() => {
    if (trueSize && bounds) noteDrawn(bounds.w / bounds.nw, bounds.h / bounds.nh);
  }, [trueSize, bounds]);
  const box = useRef<HTMLElement>(null);
  const [size, setSize] = useState<{ w: number; h: number; nw: number; nh: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const img = el instanceof HTMLImageElement ? el : el.querySelector("img");
    const measure = () => setSize((old) => {
      const next = { w: el.clientWidth, h: el.clientHeight, nw: img?.naturalWidth ?? 0, nh: img?.naturalHeight ?? 0 };
      return old && old.w === next.w && old.h === next.h && old.nw === next.nw && old.nh === next.nh ? old : next;
    });
    measure();
    img?.addEventListener("load", measure);
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => {
      img?.removeEventListener("load", measure);
      watch.disconnect();
    };
  }, [url, boxed]);

  const img = (style: React.CSSProperties | undefined, scale: number | null, extra?: string) => (
    <img
      ref={boxed ? undefined : (box as React.RefObject<HTMLImageElement>)}
      src={url}
      alt={alt}
      title={missing ? `${alt}: no picture${src ? ` at ${src}` : ""}` : undefined}
      draggable={false}
      onError={() => src && setFailed(src)}
      className={cn("shrink-0", !smooth && !missing && scale !== null && scale >= 2 && "[image-rendering:pixelated]", extra)}
      style={style}
      data-fallback={missing || undefined}
    />
  );

  // Still loading (undefined, unlike null = no picture): an empty space of the same size, not the egg.
  if (src === undefined) return <span className={cn("block shrink-0", className)} aria-hidden data-loading />;

  if (trueSize) {
    // One scale for every sprite in boxes of this size: the largest drawn creature seen fills the
    // box (with a pixel to spare), the rest in proportion; each drawn part centred (or standing on
    // the bottom). A picture that can't be read counts as drawn edge to edge.
    const b = bounds ?? (size?.nw && size.nh ? { x: 0, y: 0, w: size.nw, h: size.nh, nw: size.nw, nh: size.nh } : null);
    const scale = b && size?.w && size.h ? Math.min((size.w - 2) / (maxW * b.nw), (size.h - 2) / (maxH * b.nh), size.w / b.w, size.h / b.h) : null;
    return (
      <span ref={box as React.RefObject<HTMLSpanElement>} className={cn("relative block shrink-0 overflow-hidden", className)}>
        {scale === null || !b || !size
          ? img({ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", visibility: "hidden" }, null)
          : img(
              {
                position: "absolute",
                maxWidth: "none",
                width: b.nw * scale,
                height: b.nh * scale,
                left: (size.w - b.w * scale) / 2 - b.x * scale,
                top: (anchor === "bottom" ? size.h - b.h * scale : (size.h - b.h * scale) / 2) - b.y * scale,
              },
              scale,
            )}
      </span>
    );
  }

  if (!trim) return img(undefined, size?.nw ? size.w / size.nw : null, cn("object-contain", className));

  // Trimmed: the picture sits in a box of the given size, scaled so its drawn part fills it, centred.
  const fit =
    bounds && size?.w && size.h
      ? (() => {
          const scale = scaleFor ? scaleFor(bounds, size) : Math.min(size.w / (bounds.w + 2), size.h / (bounds.h + 2));
          return {
            scale,
            style: {
              position: "absolute",
              maxWidth: "none",
              width: bounds.nw * scale,
              height: bounds.nh * scale,
              left: (size.w - bounds.w * scale) / 2 - bounds.x * scale,
              top: (anchor === "bottom" ? size.h - bounds.h * scale : (size.h - bounds.h * scale) / 2) - bounds.y * scale,
            } satisfies React.CSSProperties,
          };
        })()
      : null;
  return (
    <span ref={box as React.RefObject<HTMLSpanElement>} className={cn("relative block shrink-0 overflow-hidden", className)}>
      {fit
        ? img(fit.style, fit.scale)
        : img({ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", objectPosition: anchor === "bottom" ? "50% 100%" : undefined, visibility: bounds === undefined ? "hidden" : undefined }, size?.nw ? Math.min(size.w, size.h) / size.nw : null)}
    </span>
  );
}
