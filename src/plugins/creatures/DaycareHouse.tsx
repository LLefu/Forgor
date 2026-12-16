import { cn } from "@/lib/utils";
import { PIXEL_FONT } from "./PixelUi";

/**
 * The daycare's look: a cutaway of a little house seen from the front, in perspective (back wall
 * with a window, side walls, ceiling and floorboards running to the back), with the roof and its
 * sign on top, and the nest the Egg turns up in. Fixed game colours like the battle's, our own
 * drawings. Drawn on a 120 × 100 grid with crisp edges, so the slopes come out as pixel steps.
 */

export const HOUSE_INK = "#283040";
const W = 120;
const H = 100;

// The room: the opening in the front (the cut walls) and the back wall, which set the perspective.
const OPEN = { l: 10, r: 110, t: 36, b: 94 };
const BACK = { l: 36, r: 84, t: 47, b: 70 };
/** A point on the floor at depth d (0 = front edge, 1 = back wall) and across a (0 = left, 1 = right). */
const floorAt = (a: number, d: number) => {
  const l = OPEN.l + (BACK.l - OPEN.l) * d;
  const r = OPEN.r + (BACK.r - OPEN.r) * d;
  return { x: l + (r - l) * a, y: OPEN.b + (BACK.b - OPEN.b) * d };
};
/** The same on the left wall: height h (0 = floor, 1 = ceiling) at depth d. */
const leftWallAt = (h: number, d: number) => ({
  x: OPEN.l + (BACK.l - OPEN.l) * d,
  y: OPEN.b + (BACK.b - OPEN.b) * d - ((OPEN.b - OPEN.t) + ((BACK.b - BACK.t) - (OPEN.b - OPEN.t)) * d) * h,
});
const mirror = (p: { x: number; y: number }) => ({ x: W - p.x, y: p.y });
const pts = (...ps: { x: number; y: number }[]) => ps.map((p) => `${p.x},${p.y}`).join(" ");

function Roof() {
  // Shingle rows clipped to the gable.
  const rows: React.ReactNode[] = [];
  for (let y = 6, i = 0; y < 34; y += 3, i++) {
    rows.push(<rect key={`s${y}`} x={0} y={y} width={W} height={1} fill="#a8322c" />);
    // Staggered shingle gaps.
    for (let x = (i % 2) * 3; x < W; x += 6) rows.push(<rect key={`g${y}:${x}`} x={x} y={y + 1} width={1} height={2} fill="#b83c34" />);
  }
  return (
    <g>
      {/* Chimney, behind the roof. */}
      <rect x={82} y={5} width={11} height={22} fill={HOUSE_INK} />
      <rect x={83} y={8} width={9} height={18} fill="#b85840" />
      {[10, 14, 18, 22].map((y) => (
        <rect key={y} x={83} y={y} width={9} height={1} fill="#8c3c2c" />
      ))}
      {[10, 18].map((y) => (
        <rect key={`v${y}`} x={87} y={y + 1} width={1} height={3} fill="#8c3c2c" />
      ))}
      {[14, 22].map((y) => (
        <rect key={`w${y}`} x={85} y={y + 1} width={1} height={3} fill="#8c3c2c" />
      ))}
      <rect x={80} y={3} width={15} height={4} fill={HOUSE_INK} />
      <rect x={81} y={4} width={13} height={2} fill="#d07858" />
      {/* The gable. */}
      <clipPath id="forgor-daycare-roof">
        <polygon points="60,3 117,33 3,33" />
      </clipPath>
      <polygon points="60,1 120,34 0,34" fill={HOUSE_INK} />
      <g clipPath="url(#forgor-daycare-roof)">
        <rect x={0} y={0} width={W} height={36} fill="#d44c40" />
        {rows}
        {/* Light from the left: the left slope's edge is lighter, the right's darker. */}
        <polygon points="60,3 10,30 16,30 60,7" fill="#ec7a62" />
        <polygon points="60,3 117,33 108,33 60,8" fill="#8e2a26" opacity={0.55} />
      </g>
      {/* Eave board. */}
      <rect x={2} y={33} width={116} height={4} fill={HOUSE_INK} />
      <rect x={3} y={34} width={114} height={2} fill="#7a4e2c" />
      {/* The sign's board and posts (the text is HTML over it). */}
      <rect x={58} y={2} width={4} height={2} fill={HOUSE_INK} />
    </g>
  );
}

function Room() {
  const fl = (a: number, d: number) => floorAt(a, d);
  // Floorboards: lines running to the back, and cross seams spaced by perspective.
  const boards: React.ReactNode[] = [];
  for (let k = 1; k < 10; k++) {
    const a = k / 10;
    const f = fl(a, 0);
    const b = fl(a, 1);
    boards.push(<line key={`b${k}`} x1={f.x} y1={f.y} x2={b.x} y2={b.y} stroke="#7c4e26" strokeWidth={0.7} />);
  }
  [0.18, 0.4, 0.62, 0.82].forEach((d, i) => {
    for (let k = i % 2; k < 10; k += 2) {
      const a = fl(k / 10, d);
      const b = fl((k + 1) / 10, d);
      boards.push(<line key={`c${d}:${k}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#8a5a2c" strokeWidth={0.6} />);
    }
  });
  // Wallpaper stripes on the back wall, and on the side walls running to the back.
  const stripes: React.ReactNode[] = [];
  for (let x = BACK.l + 3; x < BACK.r; x += 5) stripes.push(<rect key={`p${x}`} x={x} y={BACK.t} width={1.5} height={BACK.b - BACK.t} fill="#ead09a" />);
  for (let d = 0.12; d < 1; d += 0.16) {
    const top = leftWallAt(1, d);
    const bottom = leftWallAt(0, d);
    stripes.push(<line key={`l${d}`} x1={top.x} y1={top.y} x2={bottom.x} y2={bottom.y} stroke="#d4b47e" strokeWidth={1.4} />);
    stripes.push(<line key={`r${d}`} x1={W - top.x} y1={top.y} x2={W - bottom.x} y2={bottom.y} stroke="#dcc08a" strokeWidth={1.4} />);
  }
  // Wainscoting below a rail at a third of the height.
  const rail = 0.32;
  const railBack = leftWallAt(rail, 1);
  const railFront = leftWallAt(rail, 0);
  const floorBack = leftWallAt(0, 1);
  const floorFront = leftWallAt(0, 0);
  // The window on the back wall.
  const win = { l: 50, r: 70, t: 50, b: 61 };
  return (
    <g>
      {/* Ceiling, with beams running to the back. */}
      <polygon points={pts({ x: OPEN.l, y: OPEN.t }, { x: OPEN.r, y: OPEN.t }, { x: BACK.r, y: BACK.t }, { x: BACK.l, y: BACK.t })} fill="#9c6c3c" />
      {[0.2, 0.5, 0.8].map((a) => (
        <line key={a} x1={OPEN.l + (OPEN.r - OPEN.l) * a} y1={OPEN.t} x2={BACK.l + (BACK.r - BACK.l) * a} y2={BACK.t} stroke="#6e4826" strokeWidth={2} />
      ))}
      {/* Back wall. */}
      <rect x={BACK.l} y={BACK.t} width={BACK.r - BACK.l} height={BACK.b - BACK.t} fill="#f6e4b8" />
      {/* Side walls: the left in shade, the right lit by the window's light. */}
      <polygon points={pts({ x: OPEN.l, y: OPEN.t }, { x: BACK.l, y: BACK.t }, { x: BACK.l, y: BACK.b }, { x: OPEN.l, y: OPEN.b })} fill="#e4c890" />
      <polygon points={pts({ x: OPEN.r, y: OPEN.t }, { x: BACK.r, y: BACK.t }, { x: BACK.r, y: BACK.b }, { x: OPEN.r, y: OPEN.b })} fill="#ecd29c" />
      {stripes}
      {/* Wainscoting: back, left, right. */}
      <rect x={BACK.l} y={railBack.y} width={BACK.r - BACK.l} height={BACK.b - railBack.y} fill="#b07a44" />
      <polygon points={pts(railFront, railBack, floorBack, floorFront)} fill="#9a663a" />
      <polygon points={pts(mirror(railFront), mirror(railBack), mirror(floorBack), mirror(floorFront))} fill="#a46e3e" />
      <line x1={BACK.l} y1={railBack.y} x2={BACK.r} y2={railBack.y} stroke="#6e4826" strokeWidth={1} />
      <line x1={railFront.x} y1={railFront.y} x2={railBack.x} y2={railBack.y} stroke="#6e4826" strokeWidth={1.2} />
      <line x1={W - railFront.x} y1={railFront.y} x2={W - railBack.x} y2={railBack.y} stroke="#6e4826" strokeWidth={1.2} />
      {/* Corners where the walls meet. */}
      <line x1={BACK.l} y1={BACK.t} x2={BACK.l} y2={BACK.b} stroke="#c09860" strokeWidth={0.8} />
      <line x1={BACK.r} y1={BACK.t} x2={BACK.r} y2={BACK.b} stroke="#c09860" strokeWidth={0.8} />
      {/* The window: frame, sky, a cloud, the cross bar, curtains and a sill. */}
      <rect x={win.l - 1.5} y={win.t - 1.5} width={win.r - win.l + 3} height={win.b - win.t + 3} fill="#6e4826" />
      <rect x={win.l} y={win.t} width={win.r - win.l} height={win.b - win.t} fill="#8cc8f0" />
      <rect x={win.l} y={win.b - 4} width={win.r - win.l} height={4} fill="#a8d8f8" />
      <rect x={win.l + 3} y={win.t + 2} width={6} height={2} fill="#ffffff" />
      <rect x={win.l + 4} y={win.t + 1} width={3} height={1} fill="#ffffff" />
      <rect x={(win.l + win.r) / 2 - 0.75} y={win.t} width={1.5} height={win.b - win.t} fill="#6e4826" />
      <rect x={win.l} y={(win.t + win.b) / 2 - 0.75} width={win.r - win.l} height={1.5} fill="#6e4826" />
      <polygon points={pts({ x: win.l - 3, y: win.t - 2 }, { x: win.l + 3, y: win.t - 2 }, { x: win.l + 1, y: win.b + 1 }, { x: win.l - 3, y: win.b + 1 })} fill="#d85860" />
      <polygon points={pts({ x: win.r - 3, y: win.t - 2 }, { x: win.r + 3, y: win.t - 2 }, { x: win.r + 3, y: win.b + 1 }, { x: win.r - 1, y: win.b + 1 })} fill="#d85860" />
      <rect x={win.l - 3} y={win.t - 3} width={win.r - win.l + 6} height={1.5} fill="#6e4826" />
      <rect x={win.l - 3} y={win.b + 1.5} width={win.r - win.l + 6} height={1.5} fill="#8a5a30" />
      {/* A picture on the left wall, in perspective. */}
      <polygon points={pts(leftWallAt(0.78, 0.35), leftWallAt(0.78, 0.65), leftWallAt(0.5, 0.65), leftWallAt(0.5, 0.35))} fill="#6e4826" />
      <polygon points={pts(leftWallAt(0.74, 0.4), leftWallAt(0.74, 0.6), leftWallAt(0.54, 0.6), leftWallAt(0.54, 0.4))} fill="#98c878" />
      {/* Floor. */}
      <polygon points={pts(fl(0, 0), fl(1, 0), fl(1, 1), fl(0, 1))} fill="#b47c44" />
      {boards}
      {/* Skirting along the back. */}
      <line x1={BACK.l} y1={BACK.b} x2={BACK.r} y2={BACK.b} stroke="#5a3a1e" strokeWidth={1} />
      {/* The window's light on the floor. */}
      <polygon points={pts(fl(0.38, 0.9), fl(0.62, 0.9), fl(0.72, 0.35), fl(0.28, 0.35))} fill="#fff4c8" opacity={0.28} />
      {/* Rugs for the two parents and the nest's shadow. */}
      <ellipse cx={fl(0.22, 0.22).x} cy={fl(0.22, 0.22).y} rx={15} ry={4} fill={HOUSE_INK} />
      <ellipse cx={fl(0.22, 0.22).x} cy={fl(0.22, 0.22).y} rx={13.5} ry={3} fill="#5878c0" />
      <ellipse cx={fl(0.22, 0.22).x} cy={fl(0.22, 0.22).y} rx={9} ry={1.8} fill="#7898d8" />
      <ellipse cx={fl(0.78, 0.22).x} cy={fl(0.78, 0.22).y} rx={15} ry={4} fill={HOUSE_INK} />
      <ellipse cx={fl(0.78, 0.22).x} cy={fl(0.78, 0.22).y} rx={13.5} ry={3} fill="#c05868" />
      <ellipse cx={fl(0.78, 0.22).x} cy={fl(0.78, 0.22).y} rx={9} ry={1.8} fill="#d87888" />
      <ellipse cx={60} cy={fl(0.5, 0.12).y} rx={12} ry={2.4} fill="#000000" opacity={0.18} />
    </g>
  );
}

/** The cut front walls around the room, the ground, and the roof. */
function Frame() {
  return (
    <g>
      {/* Ground. */}
      <rect x={0} y={95} width={W} height={5} fill="#68a850" />
      <rect x={0} y={95} width={W} height={1} fill="#88c868" />
      {[6, 15, 100, 111].map((x) => (
        <rect key={x} x={x} y={93} width={1} height={2} fill="#68a850" />
      ))}
      {/* The cut walls: a thick wooden frame with a light inner edge. */}
      <path
        d={`M5 34 H115 V97 H5 Z M${OPEN.l} ${OPEN.t} V${OPEN.b} H${OPEN.r} V${OPEN.t} Z`}
        fill="#8a5a30"
        fillRule="evenodd"
        stroke={HOUSE_INK}
        strokeWidth={1}
      />
      <rect x={OPEN.l - 1.5} y={OPEN.t} width={1.5} height={OPEN.b - OPEN.t} fill="#b07a44" />
      <rect x={OPEN.r} y={OPEN.t} width={1.5} height={OPEN.b - OPEN.t} fill="#6a4224" />
      <rect x={5} y={OPEN.b} width={110} height={3} fill="#6a4224" />
      <rect x={5} y={97} width={110} height={1} fill={HOUSE_INK} />
    </g>
  );
}

/** Where things stand in the room, as % of the scene (for the HTML laid over it). */
export const SPOTS = {
  left: floorAt(0.22, 0.22),
  right: floorAt(0.78, 0.22),
  nest: floorAt(0.5, 0.12),
};
export const pct = (p: { x: number; y: number }) => ({ left: `${(p.x / W) * 100}%`, bottom: `${((H - p.y) / H) * 100}%` });

/**
 * The house with the two parents' places and the nest laid over it. `left`/`right` are drop
 * targets (absolutely placed over that side of the floor), `nest` sits on the floor in front.
 */
export function DaycareScene({ left, right, nest }: { left: React.ReactNode; right: React.ReactNode; nest: React.ReactNode }) {
  return (
    <div className="relative w-full" style={{ aspectRatio: `${W} / ${H}` }} data-testid="daycare-house">
      <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 size-full" shapeRendering="crispEdges" aria-hidden>
        <Room />
        <Frame />
        <Roof />
      </svg>
      <span
        className="absolute left-1/2 top-[19%] -translate-x-1/2 border-2 px-1.5 text-[12px] leading-[15px] tracking-wider shadow-[2px_2px_0_rgba(40,48,64,0.45)]"
        style={{ ...PIXEL_FONT, borderColor: HOUSE_INK, background: "#f8e8b8", color: HOUSE_INK }}
      >
        DAYCARE
      </span>
      {/* The parents' places: each the left/right part of the room, their creature on its rug. */}
      {/* The parents' places, centred on their rugs (a creature's feet on the rug's middle). */}
      {[
        { spot: SPOTS.left, node: left },
        { spot: SPOTS.right, node: right },
      ].map(({ spot, node }, i) => (
        <div key={i} className="absolute top-[34%] w-[36%] -translate-x-1/2" style={{ left: pct(spot).left, bottom: `calc(${pct(spot).bottom} - 1%)` }}>
          {node}
        </div>
      ))}
      <div className="absolute w-[24%] -translate-x-1/2" style={{ ...pct(SPOTS.nest), marginBottom: "-1.5%" }}>
        {nest}
      </div>
    </div>
  );
}

/** "." is empty; one rect per run of a colour, like Egg.tsx / Ball.tsx. */
function pixelRects(rows: string[], colors: Record<string, string>, key = "") {
  const rects: React.ReactNode[] = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      const c = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === c) end++;
      if (c !== "." && colors[c]) rects.push(<rect key={`${key}${y}:${x}`} x={x} y={y} width={end - x} height={1} fill={colors[c]} />);
      x = end;
    }
  });
  return rects;
}

// The nest, 28 × 11: the back (the hollow) and the front rim, drawn apart so an egg sits in it.
const NEST_BACK = [
  "......KKKKKKKKKKKKKKKK......",
  "...KKKDDDdDDDDDDdDDDDDKKK...",
  "..KTDDDdDDDDdDDDDDdDDDDDTK..",
  ".KTtDDDDDDDDDDDDDDDDDDDDtTK.",
];
const NEST_FRONT = [
  "............................",
  "............................",
  "............................",
  "............................",
  "KTTtHTTtTTHtTTtTTHTtTTtHTTtK",
  "KtTHTTtTTtTTHTTtTTtTTHTtTTTK",
  "KTtTTtTTHTTtTTtTHTTtTTtTTtTK",
  ".KtTTtTTtTTTtTTtTTTtTTtTTtK.",
  "..KTtTTtTTtTTtTTtTTtTTtTTK..",
  "...KKKtTTtTTtTTtTTtTTtKKK...",
  "......KKKKKKKKKKKKKKKK......",
];
const NEST_COLORS = { K: "#3a2414", T: "#b88848", t: "#8a5c2c", H: "#d8ac68", D: "#5a3a20", d: "#6e4a2a" };

/** The nest; `children` (the egg) sits inside, the front rim drawn over its bottom. */
export function Nest({ children, className }: { children?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("relative aspect-[28/11]", className)} data-testid="daycare-nest">
      <svg viewBox="0 0 28 11" className="absolute inset-0 size-full" shapeRendering="crispEdges" aria-hidden>
        {pixelRects(NEST_BACK, NEST_COLORS, "b")}
      </svg>
      {children && <div className="absolute bottom-[40%] left-1/2 flex w-[52%] -translate-x-1/2 justify-center">{children}</div>}
      <svg viewBox="0 0 28 11" className="pointer-events-none absolute inset-0 size-full" shapeRendering="crispEdges" aria-hidden>
        {pixelRects(NEST_FRONT, NEST_COLORS, "f")}
      </svg>
    </div>
  );
}
