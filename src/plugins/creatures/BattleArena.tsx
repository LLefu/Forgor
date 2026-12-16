import { memo, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { GRASS_SKY } from "./TimeOfDay";
import type { TimeOfDay } from "./game/time";
import { GROUND, Skyline, Tuft } from "./GrassBanner";
import { RegionLandmarks, hazed, mix, sceneryOf, type Ground } from "./RegionScenery";
import { useWeek } from "./regionState";

/**
 * The battle field (the user's ask, Dec 2026: it looked basic next to the rest): the grass banner's
 * live sky (the sun crossing it, the real moon and stars, clouds) over the week's region on the
 * horizon (its landmarks, sea and hills), then the region's ground (grass, sand or snow) running
 * towards you in bands, with tufts or pebbles, and pixel platforms the creatures stand on (a top with
 * a rim and a light spot, its side showing below). Everything follows the time of day.
 */

/** Where the horizon is, in % of the field's height from the top. */
export const HORIZON_PCT = 46;

type Floor = { a: string; b: string; fill: string; light: string; rim: string; side: string; speck: string; bits: string };

/** The ground by day; dusk and night are mixed from it (`floorAt`). */
const FLOOR: Record<Ground, Floor> = {
  grass: { a: "#a8dc88", b: "#98d078", fill: "#88c868", light: "#b0e090", rim: "#4c8a3c", side: "#9a7448", speck: "#78b858", bits: "#5a9a48" },
  sand: { a: "#f4e0a8", b: "#ead092", fill: "#ecd494", light: "#f8ecc0", rim: "#b89458", side: "#a07848", speck: "#dcc080", bits: "#c8a468" },
  snow: { a: "#f4f8fc", b: "#e4eef8", fill: "#eaf2fb", light: "#ffffff", rim: "#9cb0cc", side: "#8094b8", speck: "#d4e2f2", bits: "#b8c8dc" },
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

/** The ground in bands, narrow far away and wide close by (a bit of perspective). */
function bands(a: string, b: string) {
  const n = 11;
  const sizes = Array.from({ length: n }, (_, i) => 1.27 ** i);
  const total = sizes.reduce((x, y) => x + y, 0);
  let at = 0;
  const stops = sizes.map((s, i) => {
    const from = (at / total) * 100;
    at += s;
    const c = i % 2 ? b : a;
    return `${c} ${from.toFixed(2)}% ${((at / total) * 100).toFixed(2)}%`;
  });
  return `linear-gradient(180deg, ${stops.join(", ")})`;
}

/** Tufts (or pebbles) on the ground: left %, top % of the ground, pixel size. Clear of the platforms. */
const BITS = [
  [7, 6, 2], [24, 3, 2], [41, 10, 2], [50, 2, 2], [97, 4, 2], [16, 22, 3], [44, 34, 3], [3, 40, 3], [97, 52, 3], [60, 50, 3], [74, 66, 4], [56, 86, 4], [95, 84, 4], [29, 16, 2],
] as const;

/** The week's region's ground (grass outside the snowy and beach regions). */
export function useGround(): Ground {
  return sceneryOf(useWeek()?.regions[0]?.id)?.ground ?? "grass";
}

/** The field behind the creatures: sky, horizon, ground. */
export const ArenaBackdrop = memo(function ArenaBackdrop({ time }: { time: TimeOfDay }) {
  const region = useWeek()?.regions[0];
  const scenery = sceneryOf(region?.id);
  const ground = scenery?.ground ?? "grass";
  const floor = floorAt(ground, time);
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
      <div className="absolute inset-x-0 bottom-0" style={{ top: `${HORIZON_PCT}%`, background: bands(floor.a, floor.b) }}>
        {/* far away the ground fades into the sky's haze */}
        <div className="absolute inset-0" style={{ background: `linear-gradient(180deg, ${SKY_LOW[time]}b0 0%, ${SKY_LOW[time]}00 32%)` }} />
        {BITS.map(([left, top, px], i) => (
          <div key={i} className="absolute" style={{ left: `${left}%`, top: `${top}%`, translate: "-50% -100%" }}>
            {ground === "grass" ? <Tuft colors={GROUND[time].back} shape={i} px={px} /> : <Pebble color={floor.bits} light={floor.light} px={px} />}
          </div>
        ))}
      </div>
    </div>
  );
});

function Pebble({ color, light, px }: { color: string; light: string; px: number }) {
  return (
    <svg viewBox="0 0 4 2" width={4 * px} height={2 * px} shapeRendering="crispEdges" className="block" aria-hidden>
      <rect x={1} y={0} width={2} height={1} fill={light} />
      <rect x={0} y={1} width={4} height={1} fill={color} />
    </svg>
  );
}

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
