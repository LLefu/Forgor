import { memo, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { GRASS_SKY } from "./TimeOfDay";
import type { TimeOfDay } from "./game/time";
import { GROUND, Skyline } from "./GrassBanner";
import { RegionLandmarks, hazed, mix, sceneryOf, type Ground } from "./RegionScenery";
import { useWeek } from "./regionState";

/**
 * The battle field (the user's ask, Dec 2026: it looked basic next to the rest): the grass banner's
 * live sky (the sun crossing it, the real moon and stars, clouds) over the week's region on the
 * horizon (its landmarks, sea and hills), then the region's ground (grass, sand or snow) running
 * towards you as shaded pixel art (`paintGround`; no tufts or pebbles: they looked out of place), and pixel platforms the creatures stand on (a top with
 * a rim and a light spot, its side showing below). Everything follows the time of day.
 */

/** Where the horizon is, in % of the field's height from the top. */
export const HORIZON_PCT = 46;

type Floor = { a: string; fill: string; light: string; rim: string; side: string; speck: string };

/** The ground by day; dusk and night are mixed from it (`floorAt`). */
const FLOOR: Record<Ground, Floor> = {
  grass: { a: "#a8dc88", fill: "#88c868", light: "#b0e090", rim: "#4c8a3c", side: "#9a7448", speck: "#78b858" },
  sand: { a: "#f4e0a8", fill: "#ecd494", light: "#f8ecc0", rim: "#b89458", side: "#a07848", speck: "#dcc080" },
  snow: { a: "#f4f8fc", fill: "#eaf2fb", light: "#ffffff", rim: "#9cb0cc", side: "#8094b8", speck: "#d4e2f2" },
};

const TINT: Record<TimeOfDay, { to: string; by: number }> = {
  day: { to: "#ffffff", by: 0 },
  dusk: { to: "#e07850", by: 0.2 },
  night: { to: "#22305a", by: 0.55 },
};

function floorAt(ground: Ground, time: TimeOfDay): Floor {
  const { to, by } = TINT[time];
  return Object.fromEntries(Object.entries(FLOOR[ground]).map(([k, c]) => [k, by ? mix(c, to, by) : c])) as Floor;
}

/** The sky's lowest colour (the haze over the far ground). */
const SKY_LOW: Record<TimeOfDay, string> = { day: "#e0f2fc", dusk: "#f8dcc0", night: "#5c70a8" };

/** The ground's own pixel size, in the field's px (the tufts are 2–4). */
const GROUND_PX = 3;

/** Per ground: four tones from shade to light, and the texture's dark and light marks. */
const RAMP: Record<Ground, { tones: [string, string, string, string]; mark: string; tip: string }> = {
  grass: { tones: ["#4e8c3e", "#68a84e", "#84c062", "#a0d47c"], mark: "#3c7434", tip: "#b8e494" },
  sand: { tones: ["#c4a064", "#d8b87c", "#e8d094", "#f4e2b2"], mark: "#ae8a52", tip: "#fff2cc" },
  snow: { tones: ["#a4b8d6", "#c4d4ea", "#dee8f6", "#f6faff"], mark: "#94a8c6", tip: "#ffffff" },
};

/** 4×4 ordered dither: the classic pixel-art way of shading between two tones. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

/** A fixed noise per pixel (the same ground every time). */
const noise = (x: number, y: number) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/**
 * The ground as pixel art, `w` × `h` pixels: perspective stripes, lit in the middle and shaded
 * towards the front and the sides (four tones, dithered), blades of grass with a light tip (sand:
 * ripples, snow: sparkles) that grow towards you, the far edge in the sky's haze, and a shoreline
 * (foam, wet sand) when the region is by the sea. Tinted by the time of day.
 */
function paintGround(canvas: HTMLCanvasElement, w: number, h: number, ground: Ground, time: TimeOfDay, sea: boolean) {
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { to, by } = TINT[time];
  const tint = (c: string) => (by ? mix(c, to, by) : c);
  const ramp = RAMP[ground];
  const tones = ramp.tones.map(tint);
  const mark = tint(ramp.mark);
  const tip = tint(ramp.tip);
  const haze = SKY_LOW[time];
  const sand = RAMP.sand.tones.map(tint);
  const foam = tint("#f4fbff");
  const shore = sea ? 3 : 0;
  const r = 1.27;
  const n = 9;
  const grid: string[] = new Array(w * h);
  for (let y = 0; y < h; y++) {
    const t = y / Math.max(1, h - 1);
    // stripes in perspective: narrow far away, wide close by
    const band = Math.floor(Math.log(1 + t * (r ** n - 1)) / Math.log(r)) % 2;
    for (let x = 0; x < w; x++) {
      const side = (x / Math.max(1, w - 1) - 0.5) * 2;
      let light = 0.62 + (band ? 0.07 : -0.03) - 0.38 * Math.max(0, t - 0.55) / 0.45 - 0.22 * side * side * (0.3 + t);
      light = Math.min(0.999, Math.max(0, light));
      const level = light * 3;
      const lo = Math.floor(level);
      const tone = Math.min(3, lo + (level - lo > BAYER[(y % 4) * 4 + (x % 4)] ? 1 : 0));
      let c = tones[tone];
      if (y < shore) c = y === 0 ? (noise(x >> 1, 7) < 0.55 ? foam : sand[1]) : y === 1 ? sand[1] : sand[2];
      else if (sea && y < shore + 2 && ground !== "sand") c = noise(x, y) < (y === shore ? 0.6 : 0.25) ? sand[2] : c;
      grid[y * w + x] = c;
    }
  }
  // texture marks, more and taller close by
  for (let y = shore + 2; y < h; y++) {
    const t = y / Math.max(1, h - 1);
    for (let x = 0; x < w; x++) {
      if (noise(x, y) > 0.012 + 0.05 * t) continue;
      const at = (dx: number, dy: number, c: string) => {
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && xx < w && yy > shore && yy < h) grid[yy * w + xx] = c;
      };
      if (ground === "grass") {
        const tall = t > 0.35 ? 2 : 1;
        for (let k = 0; k < tall; k++) at(0, -k, mark);
        at(0, -tall, tip);
        if (t > 0.6 && noise(y, x) < 0.5) {
          at(1, -1, mark);
          at(1, -2, tip);
        }
      } else if (ground === "sand") {
        const len = t > 0.4 ? 3 : 2;
        for (let k = 0; k < len; k++) at(k, 0, mark);
        for (let k = 0; k < len - 1; k++) at(k, -1, tip);
      } else {
        at(0, 0, noise(y, x) < 0.5 ? tip : mark);
        if (t > 0.5) at(1, 0, mark);
      }
    }
  }
  for (let y = 0; y < h; y++) {
    // far away the ground fades into the sky's haze, in steps
    const t = y / Math.max(1, h - 1);
    const fade = t < 0.3 ? Math.round((1 - t / 0.3) * 4) / 4 * 0.55 : 0;
    for (let x = 0; x < w; x++) {
      ctx.fillStyle = fade ? mix(grid[y * w + x], haze, fade) : grid[y * w + x];
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

/** The week's region's ground (grass outside the snowy and beach regions). */
export function useGround(): Ground {
  return sceneryOf(useWeek()?.regions[0]?.id)?.ground ?? "grass";
}

/** The field behind the creatures: sky, horizon, ground. */
export const ArenaBackdrop = memo(function ArenaBackdrop({ time }: { time: TimeOfDay }) {
  const region = useWeek()?.regions[0];
  const scenery = sceneryOf(region?.id);
  const ground = scenery?.ground ?? "grass";
  const sky = useRef<HTMLDivElement>(null);
  const [skyH, setSkyH] = useState(200);
  useEffect(() => {
    const el = sky.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSkyH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const hills = scenery?.hills ? hazed(scenery.hills, time) : GROUND[time].hills;
  const hillHeight = (scenery?.hillHeight ?? 24) * 1.5;
  return (
    <div className="pointer-events-none absolute inset-0" data-testid="battle-arena" data-ground={ground} data-region={region?.id}>
      <div ref={sky} className="absolute inset-x-0 top-0 overflow-hidden" style={{ height: `${HORIZON_PCT}%`, background: GRASS_SKY[time] }}>
        <Skyline time={time} height={skyH} horizon={10} />
        {scenery?.sea && (
          <div className="absolute inset-x-0 bottom-0 h-[38px]" style={{ background: hazed(scenery.sea, time) }}>
            <div className="h-[3px]" style={{ background: hazed("#e8f4ff", time), opacity: 0.6, maskImage: "repeating-linear-gradient(90deg,#000 0 12px,transparent 12px 20px)" }} />
          </div>
        )}
        <RegionLandmarks id={region?.id} time={time} bottom={scenery?.sea ? 32 : 24} px={6} />
        {(!scenery?.sea || scenery.hills) && (
          <div
            className="absolute inset-x-0 bottom-0"
            style={{ height: hillHeight, background: hills, clipPath: scenery?.hillShape ?? "polygon(0 60%,8% 30%,18% 55%,30% 20%,42% 50%,55% 25%,68% 55%,80% 15%,92% 45%,100% 30%,100% 100%,0 100%)" }}
          />
        )}
      </div>
      <PixelGround ground={ground} time={time} sea={!!scenery?.sea} />
    </div>
  );
});

/** The ground under the horizon, painted once per size, region and time of day on a canvas shown with hard pixels. */
const PixelGround = memo(function PixelGround({ ground, time, sea }: { ground: Ground; time: TimeOfDay; sea: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = Math.max(1, Math.round(el.offsetWidth / GROUND_PX));
      const h = Math.max(1, Math.round(el.offsetHeight / GROUND_PX));
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (size && canvas.current) paintGround(canvas.current, size.w, size.h, ground, time, sea);
  }, [size, ground, time, sea]);
  const base = useMemo(() => floorAt(ground, time).a, [ground, time]);
  return (
    <div ref={box} className="absolute inset-x-0 bottom-0" style={{ top: `${HORIZON_PCT}%`, background: base }}>
      <canvas ref={canvas} className="block size-full [image-rendering:pixelated]" data-testid="battle-ground" />
    </div>
  );
});

/** A platform's pixels, as runs per row (fewer rects): its side first, then the top with a rim and a light spot. */
function platformRuns(w: number, h: number, floor: Floor) {
  const depth = Math.max(2, Math.round(h * 0.2));
  const ry = (h - depth) / 2;
  const rx = w / 2;
  const inside = (x: number, y: number, cy: number, ax: number, ay: number) => ((x + 0.5 - rx) / ax) ** 2 + ((y + 0.5 - cy) / ay) ** 2 <= 1;
  const colorAt = (x: number, y: number): string | null => {
    if (inside(x, y, ry, rx, ry)) {
      if (!inside(x, y, ry, rx - 1.6, ry - 1)) return floor.rim;
      if (inside(x, y, ry * 0.8, rx * 0.6, ry * 0.45)) return floor.light;
      if ((x * 7 + y * 13) % 11 === 0) return floor.speck;
      return floor.fill;
    }
    if (inside(x, y, ry + depth, rx, ry)) return y > ry + depth + ry * 0.55 ? mix(floor.side, "#000000", 0.25) : floor.side;
    return null;
  };
  const runs: { x: number; y: number; len: number; fill: string }[] = [];
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      const c = colorAt(x, y);
      let end = x + 1;
      while (end < w && colorAt(end, y) === c) end++;
      if (c) runs.push({ x, y, len: end - x, fill: c });
      x = end;
    }
  }
  return runs;
}

/** The platform a creature stands on, filling its box (`className` places it). */
export const Platform = memo(function Platform({ className, time, ground, w = 64, h = 16 }: { className: string; time: TimeOfDay; ground: Ground; w?: number; h?: number }) {
  const floor = floorAt(ground, time);
  const runs = platformRuns(w, h, floor);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" shapeRendering="crispEdges" className={cn("absolute", className)} aria-hidden>
      {runs.map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.len} height={1} fill={r.fill} />
      ))}
    </svg>
  );
});
