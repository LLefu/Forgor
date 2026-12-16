import { useEffect, useRef, useState } from "react";
import { GRASS_SKY, useTimeOfDay } from "./TimeOfDay";
import { moonName, moonPhase, skyBody, type TimeOfDay } from "./game/time";
import { CommandButton, PIXEL_FONT, pixelBox } from "./PixelUi";
import { RegionLandmarks, hazed, sceneryOf } from "./RegionScenery";
import { useWeek } from "./regionState";
import { NAME } from "./name";

/**
 * The "something is in the grass" banner, in the battle screen's pixel look:
 * a strip of sky over rows of tall-grass tufts, a few of which rustle now and
 * then (more often the more creatures wait), kicking up a leaf or two.
 */

/** Tall-grass tufts, 10 × 10 pixels: o = outline, g = grass, l = light. Two shapes, alternated. */
const TUFTS = [
  [
    "..........",
    "...o...o..",
    "..olo.olo.",
    "..ogo.ogo.",
    ".olgoolggo",
    ".ogggogggo",
    "olggggglgo",
    "oggglggggo",
    "oggggggggo",
    "oggggggggo",
  ],
  [
    "....o.....",
    "o..olo...o",
    "lo.ogo..ol",
    "go.ogo.olg",
    "googgoolgg",
    "gglgggoggg",
    "gggggggglg",
    "gglggggggg",
    "gggggglggg",
    "gggggggggg",
  ],
];
const TUFT = TUFTS[0];
export const FRONT = { o: "#1f5a28", g: "#48a840", l: "#88d868" } as const;
export const BACK = { o: "#1a4a22", g: "#3a8a36", l: "#5cb050" } as const;

type Colors = Record<"o" | "g" | "l", string>;
/** The grass and hills by time of day (the user's ask): warm at dusk, dark blue-green at night. */
export const GROUND: Record<TimeOfDay, { front: Colors; back: Colors; hills: string }> = {
  day: { front: FRONT, back: BACK, hills: "#9ad078" },
  dusk: { front: { o: "#2a4420", g: "#6c9a38", l: "#b0cc60" }, back: { o: "#243c1c", g: "#5a8030", l: "#8ca850" }, hills: "#c8a868" },
  night: { front: { o: "#102824", g: "#285a48", l: "#4a8468" }, back: { o: "#0c2220", g: "#204a3c", l: "#3a6c58" }, hills: "#34507a" },
};

/** Pixels of a disc of radius `r` (in pixels). */
function disc(r: number) {
  const out: [number, number][] = [];
  const n = r * 2;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const cx = x + 0.5 - r;
      const cy = y + 0.5 - r;
      if (cx * cx + cy * cy > r * r) continue;
      out.push([x, y]);
    }
  return out;
}

function PixelDisc({ r, color, light, glow, className, style }: { r: number; color: string; light?: string; glow?: string; className?: string; style?: React.CSSProperties }) {
  const pad = glow ? 2 : 0;
  const n = r * 2 + pad * 2;
  return (
    <svg viewBox={`0 0 ${n} ${n}`} width={n * PX} height={n * PX} shapeRendering="crispEdges" className={className} style={style} aria-hidden>
      {glow && disc(r + pad).map(([x, y]) => <rect key={`g${x}-${y}`} x={x} y={y} width={1} height={1} fill={glow} />)}
      {disc(r).map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x + pad} y={y + pad} width={1} height={1} fill={light && x < r && y < r && (x - r / 2) ** 2 + (y - r / 2) ** 2 < (r / 2.5) ** 2 ? light : color} />
      ))}
    </svg>
  );
}

/**
 * The real moon (`moonPhase`, the user's ask): each pixel row lit from the terminator on, which runs
 * from the right edge (new) through the middle (quarter) to the left edge (full) and back; the dark
 * part stays faintly visible, like earthshine. Waxing is lit on the right, waning on the left.
 */
function PixelMoon({ r, phase, style }: { r: number; phase: number; style?: React.CSSProperties }) {
  const n = r * 2;
  const cos = Math.cos(2 * Math.PI * phase);
  // One run per row and side: see-through pixels side by side left seams (a grid) where they overlap
  // at the edges, so the faint unlit part is opaque runs in a group that is see-through as a whole.
  const lit: React.ReactNode[] = [];
  const dark: React.ReactNode[] = [];
  for (let y = 0; y < n; y++) {
    const row: boolean[] = [];
    let first = -1;
    for (let x = 0; x < n; x++) {
      const cx = x + 0.5 - r;
      const cy = y + 0.5 - r;
      if (cx * cx + cy * cy > r * r) continue;
      if (first < 0) first = x;
      const edge = Math.sqrt(r * r - cy * cy) * cos;
      row.push(phase < 0.5 ? cx > edge : cx < -edge);
    }
    for (let i = 0; i < row.length; ) {
      let end = i + 1;
      while (end < row.length && row[end] === row[i]) end++;
      (row[i] ? lit : dark).push(<rect key={`${y}-${i}`} x={first + i} y={y} width={end - i} height={1} />);
      i = end;
    }
  }
  return (
    <svg viewBox={`0 0 ${n} ${n}`} width={n * PX} height={n * PX} shapeRendering="crispEdges" className="absolute" style={style} aria-hidden>
      <g fill="rgb(160,176,216)" opacity={0.22}>
        {dark}
      </g>
      <g fill="#f4f0d8">{lit}</g>
    </svg>
  );
}

/** A pixel cloud: rows of runs (start, length) on a 4 px grid. */
const CLOUD = [
  [3, 4],
  [1, 9],
  [0, 12],
];
function Cloud({ color, className, style }: { color: string; className?: string; style?: React.CSSProperties }) {
  return (
    <svg viewBox="0 0 12 3" width={12 * PX} height={3 * PX} shapeRendering="crispEdges" className={className} style={style} aria-hidden>
      {CLOUD.map(([x, w], y) => (
        <rect key={y} x={x} y={y} width={w} height={1} fill={color} />
      ))}
    </svg>
  );
}

/** Where the night's stars are: left in %, top in px. */
const STARS = [
  [6, 10], [14, 30], [21, 8], [27, 22], [33, 42], [45, 12], [52, 34], [58, 6], [63, 24], [71, 40], [77, 14], [84, 30], [90, 8], [96, 22],
] as const;

/** The sun's or moon's place, read again every minute. */
function useSkyBody() {
  const [now, setNow] = useState(() => skyBody());
  useEffect(() => {
    const timer = setInterval(() => setNow(skyBody()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Where the horizon is (px from the bottom): the top of the back row of grass, so the sun rises and sets behind it. */
const HORIZON = 62;

/**
 * What's in the sky (the user's ask): the sun crossing it live from 8:45 (left) to 16:30 (right,
 * going down orange at dusk), the moon and stars at night, clouds by day and at dusk. `horizon`: px
 * from the bottom where it rises and sets (the banner's back row of grass; the battle's ground line).
 */
export function Skyline({ time, height, horizon = HORIZON }: { time: TimeOfDay; height: number; horizon?: number }) {
  const { body, t } = useSkyBody();
  const r = body === "moon" ? 5 : time === "dusk" ? 6 : 4;
  const pad = body === "sun" ? 2 : 0;
  const size = (r * 2 + pad * 2) * PX;
  // Along an arc: its middle on the horizon at both ends (half behind the grass), near the top halfway.
  const top = Math.max(horizon, height - 4 - size / 2);
  const centre = horizon + Math.sin(Math.PI * t) * (top - horizon);
  const place: React.CSSProperties = { left: `${4 + t * 92}%`, bottom: centre - size / 2, translate: "-50% 0" };
  const disc =
    body === "moon" ? (
      <PixelMoon r={5} phase={moonPhase()} style={place} />
    ) : time === "dusk" ? (
      <PixelDisc r={6} color="#ff8a48" light="#ffb070" glow="rgba(255,200,120,0.35)" className="absolute" style={place} />
    ) : (
      <PixelDisc r={4} color="#ffd850" light="#fff4a8" glow="rgba(255,240,170,0.45)" className="absolute" style={place} />
    );
  return (
    <div data-testid="sky" data-body={body} data-t={t.toFixed(3)} data-moon={body === "moon" ? moonName() : undefined} className="contents">
      {time === "night" &&
        STARS.map(([left, top], i) => (
          <span
            key={i}
            className="creatures-star absolute bg-[#f4f0d0]"
            style={{ left: `${left}%`, top, width: i % 3 ? PX / 2 : PX, height: i % 3 ? PX / 2 : PX, animationDelay: `${(i * 0.7) % 3}s` }}
          />
        ))}
      {disc}
      {time !== "night" && (
        <>
          <Cloud color={time === "dusk" ? "#f8b8a0" : "#ffffff"} className="creatures-cloud absolute left-[22%] top-3" />
          <Cloud color={time === "dusk" ? "#f0a898" : "#f4fbff"} className="creatures-cloud absolute left-[62%] top-7" style={{ animationDelay: "-14s" }} />
        </>
      )}
    </div>
  );
}

const PX = 4;
const TUFT_W = TUFT[0].length * PX;
const PER_ROW = 64;

/** One tuft, drawn at `px` screen pixels per pixel. */
export function Tuft({ colors, shape = 0, px = PX }: { colors: Record<"o" | "g" | "l", string>; shape?: number; px?: number }) {
  const rows = TUFTS[shape % TUFTS.length];
  return (
    <svg viewBox={`0 0 ${TUFT[0].length} ${TUFT.length}`} width={TUFT[0].length * px} height={TUFT.length * px} shapeRendering="crispEdges" className="block shrink-0" aria-hidden>
      {rows.flatMap((row, y) =>
        [...row].map((c, x) => (c === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={colors[c as "o" | "g" | "l"]} />)),
      )}
    </svg>
  );
}

export const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A leaf pixel: light green with a dark edge, so it reads against the grass. */
const leafSvg = (size: number) => `<svg viewBox="0 0 4 3" width="${4 * size}" height="${3 * size}" shape-rendering="crispEdges"><path d="M1 0h3v1h-1v1h-1v1h-2v-1h1z" fill="${FRONT.o}"/><path d="M2 1h1v1h-1z" fill="${FRONT.l}"/><path d="M1 1h1v1h-1z" fill="#c8f0a0"/></svg>`;

/**
 * The "!" in pixels (K outline, W white): a bar narrowing towards the bottom, then a dot apart from
 * it. The first drawing (a rounded bar with a thin white line) read as a 0.
 */
const MARK = [
  ".KKK.",
  "KWWWK",
  "KWWWK",
  "KWWWK",
  "KWWWK",
  ".KWK.",
  ".KWK.",
  "..K..",
  ".KKK.",
  ".KWK.",
  ".KKK.",
];

/** The games' "!" popping up at (x, y) in `layer` (its bottom middle), gone after `duration` ms. */
export function popMark(layer: HTMLElement, x: number, y: number, duration = 1300) {
  const mark = document.createElement("div");
  const px = 4;
  mark.innerHTML = `<svg viewBox="0 0 ${MARK[0].length} ${MARK.length}" width="${MARK[0].length * px}" height="${MARK.length * px}" shape-rendering="crispEdges">${MARK.flatMap((row, y) =>
    [...row].map((c, x) => (c === "." ? "" : `<rect x="${x}" y="${y}" width="1" height="1" fill="${c === "K" ? "#283040" : "#f8f8f0"}"/>`)),
  ).join("")}</svg>`;
  mark.style.cssText = `position:absolute;left:${x - (MARK[0].length * px) / 2}px;top:${y - MARK.length * px}px;pointer-events:none;z-index:20;line-height:0`;
  layer.appendChild(mark);
  mark
    .animate(
      [
        { transform: "translateY(10px)", opacity: 0 },
        { transform: "translateY(-4px)", opacity: 1, offset: 0.1 },
        { transform: "translateY(0)", opacity: 1, offset: 0.2 },
        { transform: "translateY(0)", opacity: 1, offset: 0.85 },
        { transform: "translateY(0)", opacity: 0 },
      ],
      { duration, easing: "steps(8, end)" },
    )
    .finished.then(() => mark.remove(), () => mark.remove());
}

/**
 * Shakes a tuft (barely) and kicks up leaves, like the games' rustling grass.
 * `px` is the tuft's pixel size: everything scales with it.
 */
/**
 * Runs `fn` every `ms`, but only on a frame that's actually drawn: timers keep ticking while the window
 * is covered or in the background (Forgor keeps background throttling off), and WebKit holds the
 * animations started meanwhile until the window shows again, then played every queued leaf at once.
 * At most one waits for a frame, so coming back plays one rustle, not all of them.
 */
export function everyDrawnTick(ms: number, fn: () => void): () => void {
  let waiting = 0;
  const timer = window.setInterval(() => {
    if (waiting || document.hidden) return;
    waiting = requestAnimationFrame(() => {
      waiting = 0;
      fn();
    });
  }, ms);
  return () => {
    window.clearInterval(timer);
    if (waiting) cancelAnimationFrame(waiting);
  };
}

export function rustle(tuft: HTMLElement, layer: HTMLElement, { px = PX, leaves = 5 }: { px?: number; leaves?: number } = {}) {
  // Jumps sideways a whole pixel step and hops, lit up while it shakes.
  // Barely shakes, only left to right (the user's choice: the leaves are the effect; a bigger
  // jump with a hop looked erratic).
  const d = Math.max(1, px / 3);
  const at = (dx: number) => ({ transform: `translateX(${dx}px)` });
  tuft.animate([at(0), at(-d), at(d), at(-d), at(d), at(0)], { duration: 700, easing: "ease-in-out" });
  const box = tuft.getBoundingClientRect();
  const home = layer.getBoundingClientRect();
  throwLeaves(layer, box.left - home.left + box.width / 2, box.top - home.top, { px, leaves });
}

/** Pixel leaves flying up from (x, y) in `layer` (positioned) and drifting down, fading out. */
export function throwLeaves(layer: HTMLElement, x: number, y: number, { px = PX, leaves = 5 }: { px?: number; leaves?: number } = {}) {
  const k = px / PX;
  const size = Math.max(1, Math.round(3 * k));
  for (let i = 0; i < leaves; i++) {
    const leaf = document.createElement("div");
    leaf.innerHTML = leafSvg(size);
    leaf.style.cssText = `position:absolute;left:${x - 2 * size}px;top:${y}px;pointer-events:none;z-index:4;line-height:0`;
    layer.appendChild(leaf);
    const dx = (Math.random() - 0.5) * 70 * k;
    const up = (24 + Math.random() * 26) * k;
    const turn = Math.random() < 0.5 ? 90 : -90;
    leaf
      .animate(
        [
          { transform: "translate(0,0) rotate(0deg)", opacity: 1 },
          { transform: `translate(${dx * 0.6}px,${-up}px) rotate(${turn}deg)`, opacity: 1, offset: 0.4 },
          { transform: `translate(${dx}px,${-up + 18 * k}px) rotate(${turn * 2}deg)`, opacity: 1, offset: 0.8 },
          { transform: `translate(${dx * 1.1}px,${-up + 26 * k}px) rotate(${turn * 2}deg)`, opacity: 0 },
        ],
        { duration: 1000 + i * 120, easing: "steps(10, end)" },
      )
      .finished.then(() => leaf.remove(), () => leaf.remove());
  }
}

/**
 * The grass scene shared by the banner and the wild creature's card: sky, distant hills,
 * a back and a front row of tufts. `middle` stands between the two rows (in the grass),
 * `children` on top. Tufts of both rows are marked `data-tuft` for `rustle`.
 */
export function GrassScene({
  sceneRef,
  height,
  middle,
  children,
  ...props
}: { sceneRef?: React.Ref<HTMLElement>; height: number; middle?: React.ReactNode; children?: React.ReactNode } & React.HTMLAttributes<HTMLElement> & { "data-testid"?: string }) {
  // The sky follows the game's time of day (dusk orange, night blue); the horizon the week's (main) region.
  const time = useTimeOfDay();
  const region = useWeek()?.regions[0];
  const scenery = sceneryOf(region?.id);
  const hills = scenery?.hills ? hazed(scenery.hills, time) : GROUND[time].hills;
  const hillHeight = scenery?.hillHeight ?? 24;
  return (
    <section
      ref={sceneRef}
      {...props}
      className="relative overflow-hidden border-[3px] border-[#283040] shadow-[4px_4px_0_0_rgba(16,20,32,0.25)]"
      style={{ ...PIXEL_FONT, height, background: GRASS_SKY[time] }}
    >
      <Skyline time={time} height={height} />
      {/* the region's sea, with a line of waves */}
      {scenery?.sea && (
        <div className="absolute inset-x-0 bottom-[42px] h-[30px]" style={{ background: hazed(scenery.sea, time) }}>
          <div className="h-[3px]" style={{ background: hazed("#e8f4ff", time), opacity: 0.6, maskImage: "repeating-linear-gradient(90deg,#000 0 12px,transparent 12px 20px)" }} />
        </div>
      )}
      {/* the region's landmarks, far away on the horizon */}
      <RegionLandmarks id={region?.id} time={time} bottom={scenery?.sea ? 66 : 60} />
      {/* distant hills (none at sea, unless the region has its own: a beach) */}
      {(!scenery?.sea || scenery.hills) && (
        <div
          className="absolute inset-x-0 bottom-[42px]"
          style={{ height: hillHeight, background: hills, clipPath: scenery?.hillShape ?? "polygon(0 60%,8% 30%,18% 55%,30% 20%,42% 50%,55% 25%,68% 55%,80% 15%,92% 45%,100% 30%,100% 100%,0 100%)" }}
        />
      )}
      {/* back row, offset half a tuft */}
      <div className="absolute bottom-[22px] flex" style={{ left: -TUFT_W / 2 }}>
        {Array.from({ length: PER_ROW }, (_, i) => (
          <div key={i} data-tuft>
            <Tuft colors={GROUND[time].back} shape={i + 1} />
          </div>
        ))}
      </div>
      {middle}
      {/* front row */}
      <div className="absolute bottom-0 left-0 flex items-end">
        {Array.from({ length: PER_ROW }, (_, i) => (
          <div key={i} data-tuft style={{ marginTop: (i * 7) % 3 === 0 ? 0 : PX }}>
            <Tuft colors={GROUND[time].front} shape={i % 3 === 1 ? 1 : 0} />
          </div>
        ))}
      </div>
      {children}
    </section>
  );
}

/** Tufts of both rows that are on screen (the rows run past the edges). */
export function shownTufts(scene: HTMLElement) {
  const { left, right } = scene.getBoundingClientRect();
  return [...scene.querySelectorAll<HTMLElement>("[data-tuft]")].filter((t) => {
    const r = t.getBoundingClientRect();
    return r.left >= left && r.right <= right;
  });
}

export const BANNER_HEIGHT = 132;

/** The region label's tooltip: what the week means for the grass. */
function weekTitle(week: NonNullable<ReturnType<typeof useWeek>>) {
  const where = week.regions.map((r) => r.title).join(" & ");
  return `${week.generation.title}${where ? ` (${where})` : ""} until Monday: only its ${NAME}${where ? " and its regional forms" : ""} are in the grass. A new generation every week.`;
}

/**
 * The grass banner, always on the device (the user's ask): calm while nothing waits (no rustling, no
 * text); a drop makes the grass rustle and asks you to take a look. The week's region(s) in the top right.
 */
export function GrassBanner({ waiting, searching, onOpen }: { waiting: number; searching?: boolean; onOpen?: () => void }) {
  const layer = useRef<HTMLElement>(null);
  const week = useWeek();
  const calm = !waiting && !searching;
  useEffect(() => {
    const el = layer.current;
    if (!el || reduced() || calm) return;
    // Busier grass with more waiting; while searching, it all goes.
    const every = searching ? 260 : Math.max(450, 1300 - waiting * 120);
    return everyDrawnTick(every, () => {
      const shown = shownTufts(el);
      if (!shown.length) return;
      const n = searching ? 2 : 1;
      for (let i = 0; i < n; i++) rustle(shown[Math.floor(Math.random() * shown.length)], el);
    });
  }, [waiting, searching, calm]);

  const text = searching ? "Looking in the grass…" : waiting === 1 ? "Something is moving in the grass!" : `${waiting} wild ${NAME} wait in the grass!`;
  return (
    <GrassScene sceneRef={layer} height={BANNER_HEIGHT} data-testid={searching ? "encounter-searching" : calm ? "encounter-calm" : "encounter-waiting"}>
      <div className="relative z-10 flex items-start gap-3 p-3">
        {!calm && <div className={`${pixelBox} min-w-0 w-fit px-3 py-1.5 text-[17px] leading-6`}>{text}</div>}
        <div className="flex-1" />
        <div className="flex shrink-0 flex-col items-end gap-2">
          {week && (
            <span
              className="border-2 border-[#283040] bg-[#f8f8f0]/90 px-1.5 text-[12px] leading-[18px] text-[#283040]"
              title={weekTitle(week)}
              data-testid="region-label"
              data-region={week.regions[0]?.id}
              data-generation={week.generation.id}
            >
              {week.regions.length ? week.regions.map((r) => r.title).join(" & ") : week.generation.title}
            </span>
          )}
          {onOpen && !searching && !calm && <CommandButton label="Take a look" color="#e86838" className="px-3 py-1 text-[16px]" onClick={onOpen} data-testid="encounter-open" />}
        </div>
      </div>
    </GrassScene>
  );
}
