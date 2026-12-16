import type { TimeOfDay } from "./game/time";

/**
 * What stands on the horizon of the grass banner, by the week's region (its API id, 1–10; the user's
 * own API uses the same numbers with its own names): our own pixel landmarks in the spirit of each
 * region's mood (the user's references, never their pictures or names): a harbour, a pagoda in
 * autumn, a volcano island, a snowy peak, a city with a bridge, a lattice tower on a boulevard,
 * palms by the sea, a brick castle and stadium, a frontier village, an academy on a hill.
 * Drawn far away: a haze of the sky's colour over them by day and dusk, dark at night with lit windows.
 */

/** One landmark: a grid of colour keys ('.' = empty), placed with its bottom middle at `x` % from the left. */
interface Landmark {
  rows: string[];
  colors: Record<string, string>;
  x: number;
  /** Pixels it stands lower than the others (its foot hidden by the hills or the sea). */
  sink?: number;
}

interface Scenery {
  landmarks: Landmark[];
  /** Instead of hills: the sea (a flat band with a lighter line of waves). */
  sea?: string;
  /** The hills' colour instead of the grass's own (snow, sand…). */
  hills?: string;
  /** The hills' outline (a CSS polygon), when the landmark needs a hill of its own. */
  hillShape?: string;
  /** The hills' height in px (24 by default). */
  hillHeight?: number;
  /** What the battle field is (grass by default). */
  ground?: Ground;
}

/** What a battle is fought on: the region's ground. */
export type Ground = "grass" | "sand" | "snow";

/** Keys that glow at night: windows, lamps, lava. */
const LIT = new Set(["w", "l"]);

/** A suspension bridge, worked out instead of drawn: two towers, a sagging cable, hangers, a deck. */
function bridge(width: number, tower: number): string[] {
  const h = tower + 3;
  const grid = Array.from({ length: h }, () => Array.from({ length: width }, () => "."));
  const deck = tower;
  const left = 4;
  const right = width - 5;
  for (let x = 0; x < width; x++) grid[deck][x] = "d";
  for (let x = 0; x < width; x++) if (x % 2 === 0) grid[deck + 1][x] = "e";
  for (const tx of [left, right]) for (let y = 0; y < h; y++) grid[y][tx] = "t";
  // The main cable: a parabola from the tower tops down to just over the deck in the middle.
  const mid = (left + right) / 2;
  const half = (right - left) / 2;
  for (let x = left; x <= right; x++) {
    const y = Math.round(1 + (deck - 2) * (1 - ((x - mid) / half) ** 2));
    grid[y][x] = "c";
    if (x % 3 === 0) for (let yy = y + 1; yy < deck; yy++) grid[yy][x] = "h";
  }
  // Side spans down to the ends.
  for (let x = 0; x < left; x++) grid[Math.round(1 + ((left - x) / left) * (deck - 2))][x] = "c";
  for (let x = right + 1; x < width; x++) grid[Math.round(1 + ((x - right) / (width - 1 - right)) * (deck - 2))][x] = "c";
  return grid.map((r) => r.join(""));
}

const SCENERY: Record<number, Scenery> = {
  // A harbour: a striped lighthouse and a ship at anchor.
  1: {
    sea: "#4a90c8",
    landmarks: [
      {
        x: 30,
        colors: { k: "#404858", w: "#f8e070", r: "#d04838", s: "#f4f0e8", g: "#8a8478" },
        rows: [
          "...k...",
          "..kwk..",
          "..www..",
          ".kkkkk.",
          "..rrr..",
          "..sss..",
          "..rrr..",
          "..sss..",
          ".rrrrr.",
          ".sssss.",
          ".rrrrr.",
          ".sssss.",
          "ggggggg",
          "ggggggg",
        ],
      },
      {
        x: 64,
        sink: 1,
        colors: { f: "#d04838", k: "#303848", s: "#f4f0e8", w: "#f8e070", h: "#2c3c60", r: "#c84838" },
        rows: [
          "............kk..........",
          "............ff..........",
          "............ff..........",
          "......ssssssssssss......",
          "......swswswswswss......",
          "....ssssssssssssssss....",
          "....swswswswswswswss....",
          "hhhhhhhhhhhhhhhhhhhhhhhh",
          ".hhhhhhhhhhhhhhhhhhhhhh.",
          "..rrrrrrrrrrrrrrrrrrrr..",
        ],
      },
    ],
  },
  // A pagoda among autumn maples.
  2: {
    landmarks: [
      {
        x: 48,
        colors: { c: "#d8b040", r: "#7a3428", b: "#f0e0c0", w: "#f8d060", s: "#5a2820" },
        rows: [
          "......c......",
          "......c......",
          ".....ccc.....",
          "..rrrrrrrrr..",
          "...sbbwbbs...",
          ".rrrrrrrrrrr.",
          "...bbwbwbb...",
          "rrrrrrrrrrrrr",
          ".r.bbwbwbb.r.",
          "...bbbbbbb...",
          "...bbbsbbb...",
          "...bbbsbbb...",
        ],
      },
      ...[30, 66, 78].map((x, i) => ({
        x,
        sink: i === 1 ? 1 : 2,
        colors: { o: i === 1 ? "#e07028" : "#d85030", r: "#b83020", y: "#f0a038", t: "#5a3828" },
        rows: ["..ooo....", ".ooryoo..", "oooooroo.", "ooyoooooo", ".ooorooy.", "..ooooo..", "....t....", "....t....", "....t...."],
      })),
    ],
  },
  // A volcano island out at sea, a rocket on its pad.
  3: {
    sea: "#3a88b8",
    landmarks: [
      {
        x: 52,
        sink: 2,
        colors: { s: "#c8c8c8", m: "#6a5448", n: "#82685a", l: "#f06828", g: "#4a8a40" },
        rows: [
          "...........s.s...........",
          "............s.s..........",
          "...........s.............",
          "..........mmlmm..........",
          ".........mmmllmm.........",
          "........mmnmmlmmm........",
          ".......mmnnmmmmmmm.......",
          "......mmnnmmmmmmmmm......",
          ".....mmnmmmmmmmmmmmmm....",
          "...gmmnmmmmmmmmmmmmmmmg..",
          ".gggggmmmmmmmmmmmmmgggggg",
          "ggggggggggggggggggggggggg",
        ],
      },
      {
        x: 76,
        sink: 3,
        colors: { n: "#e8e8f0", r: "#d04838", w: "#80c8f0", k: "#606878" },
        rows: ["..n..", ".nnn.", ".nwn.", ".nnn.", ".nnn.", ".nnn.", ".nrn.", "nnrnn", "n.k.n", "..k..", ".kkk.", "kkkkk"],
      },
    ],
  },
  // A snowy peak over dark pines.
  4: {
    hills: "#e8f0f8",
    ground: "snow",
    landmarks: [
      {
        x: 55,
        sink: 2,
        colors: { v: "#f4f8ff", m: "#6878a0", n: "#8090b8" },
        rows: [
          "..............vv..............",
          ".............vvvv.............",
          "............vvvvvv............",
          "...........vvvnvvvv...........",
          "..........vvnnmvnnvv..........",
          ".........nnnnmmmnnmmm.........",
          "........mnnmmmmmmmmmmm........",
          "......mmnmmmmmmmmmmmmmmm......",
          ".....mnmmmmmmmmmmmmmmmmmmm....",
          "...mmnmmmmmmmmmmmmmmmmmmmmmm..",
          ".mmnmmmmmmmmmmmmmmmmmmmmmmmmmm",
          "mmmmmmmmmmmmmmmmmmmmmmmmmmmmmm",
        ],
      },
      ...[26, 32, 74, 80, 86].map((x, i) => ({
        x,
        sink: i % 2,
        colors: { p: "#2a5a48", s: "#f4f8ff", t: "#4a3428" },
        rows: ["..p..", ".psp.", ".ppp.", "pspps", ".ppp.", "ppspp", "ppppp", "..t.."],
      })),
    ],
  },
  // A city skyline behind a suspension bridge.
  5: {
    sea: "#4a78a8",
    landmarks: [
      {
        x: 40,
        sink: 2,
        colors: { a: "#a8b0c0", b: "#7880a0", c: "#8890b0", d: "#6a7090", e: "#9098b8", w: "#f8e070" },
        rows: [
          "......a.................",
          "......a.................",
          ".....bbb................",
          ".....bwb.........c......",
          ".....bbb........ccc.....",
          ".....bwb...d....cwc.....",
          "..e..bbb..ddd...ccc.....",
          ".eee.bwb..dwd...cwc..ee.",
          ".ewe.bbb..ddd.d.ccc.eee.",
          ".eee.bwb..dwd.d.cwc.ewe.",
          "eewebbbbb.ddddddcccceee.",
          "eeeebwbwbbdwdwddcwcceweb",
          "eeeebbbbbbddddddcccceeeb",
        ],
      },
      { x: 70, sink: 1, colors: { t: "#c04838", c: "#c04838", h: "#d87868", d: "#5a5048", e: "#5a5048" }, rows: bridge(32, 11) },
    ],
  },
  // A lattice tower at the end of a tree-lined boulevard.
  6: {
    landmarks: [
      {
        x: 58,
        colors: { a: "#6a6070", w: "#f8e070" },
        rows: [
          "......a......",
          ".....aaa.....",
          ".....a.a.....",
          ".....awa.....",
          "....aaaaa....",
          "....a.a.a....",
          "....a...a....",
          "...aaaaaaa...",
          "...a.a.a.a...",
          "...a.....a...",
          "..aa.....aa..",
          "..a.......a..",
          ".aaaaaaaaaaa.",
          ".a..a...a..a.",
          "a...........a",
        ],
      },
      ...[22, 31, 40, 76, 85, 94].map((x, i) => ({
        x,
        sink: 1,
        colors: { g: "#4a9848", q: "#78c060", t: "#5a4030", f: i % 2 ? "#e878a8" : "#f8d050" },
        rows: ["..ggg..", ".ggqgg.", "gggqggg", "ggqgggg", ".ggggg.", "...t...", ".f.t.f."],
      })),
    ],
  },
  // Palms by the sea.
  7: {
    sea: "#38a8c0",
    hills: "#e8d090",
    ground: "sand",
    hillShape: "polygon(0 80%,20% 70%,45% 75%,70% 65%,100% 75%,100% 100%,0 100%)",
    landmarks: [
      ...[28, 40, 70, 84].map((x, i) => ({
        x,
        sink: i % 2 ? 0 : 2,
        colors: { p: "#3a8838", q: "#58a848", t: "#8a6040", c: "#6a4028", f: "#e84868" },
        rows: [".pp.....pp.", "p..qp.pq..p", "....pqqp...", "..pp.tc.pp.", ".p...t...p.", "......t....", "......t....", ".....t.....", ".....t.....", ".f..tt..f.."],
      })),
      {
        x: 56,
        sink: 3,
        colors: { s: "#f4f0e8", h: "#e8a040" },
        rows: ["....s...", "...ss...", "..sss...", ".ssss...", "hhhhhhhh", ".hhhhhh."],
      },
    ],
  },
  // A brick castle and a stadium in the countryside.
  8: {
    hillShape: "polygon(0 55%,12% 35%,26% 50%,40% 30%,55% 45%,70% 25%,86% 45%,100% 30%,100% 100%,0 100%)",
    landmarks: [
      {
        x: 36,
        sink: 1,
        colors: { b: "#a85840", d: "#7a3c30", w: "#f8d060", f: "#e8e8e8", r: "#d04838" },
        rows: [
          "..r.............",
          "..rr............",
          "..f.............",
          "b.b.b......b.b.b",
          "bbbbb......bbbbb",
          "bwbbb......bbwbb",
          "bbbbbd.d.d.bbbbb",
          "bbbbbddddddbbbbb",
          "bwbbbdwdddwbbwbb",
          "bbbbbddddddbbbbb",
          "bbbbbdd..ddbbbbb",
          "bbbbbdd..ddbbbbb",
        ],
      },
      {
        x: 68,
        sink: 1,
        colors: { l: "#f8f0c0", k: "#585868", b: "#b06048", d: "#844434", w: "#f8d060" },
        rows: [
          ".lll..............lll.",
          "..k................k..",
          "..k................k..",
          "..k...dddddddddd...k..",
          "..kbbbbbbbbbbbbbbbbk..",
          "..bbbwbbwbbwbbwbbwbb..",
          ".bbbbbbbbbbbbbbbbbbbb.",
          "bbwbbwbbwbbwbbwbbwbbwb",
          "bbbbbbbbbbbbbbbbbbbbbb",
        ],
      },
    ],
  },
  // A frontier village of thatched huts under a mountain.
  9: {
    landmarks: [
      {
        x: 60,
        colors: { m: "#5a6a58", n: "#6e8068", v: "#e8eef0" },
        rows: [
          "...........vv...........",
          "..........vvnv..........",
          ".........vnnmnv.........",
          "........nnmmmmnn........",
          ".......nmmmmmmmmn.......",
          "......nmmmmmmmmmmmn.....",
          "....nnmmmmmmmmmmmmmmn...",
          "..nnmmmmmmmmmmmmmmmmmmn.",
          "nnmmmmmmmmmmmmmmmmmmmmmm",
        ],
      },
      ...[30, 42, 78].map((x, i) => ({
        x,
        sink: i === 1 ? -1 : 0,
        colors: { t: "#c8a050", s: "#a07838", b: "#8a6040", d: "#4a3020", w: "#f8c050", k: "#6a6060" },
        rows: [i === 1 ? "....k...." : ".........", "....k....", "...tts...", "..ttttt..", ".ttstttt.", "ttttttstt", ".bbbdbwb.", ".bbbdbbb."],
      })),
    ],
  },
  // An academy on a hilltop, white walls and orange roofs.
  10: {
    hillShape: "polygon(0 80%,15% 70%,30% 55%,44% 12%,58% 10%,72% 50%,86% 68%,100% 62%,100% 100%,0 100%)",
    hillHeight: 36,
    landmarks: [
      {
        x: 51,
        sink: -4,
        colors: { c: "#d8b040", d: "#e8e0d0", w: "#f8d060", k: "#585060", r: "#d86838", s: "#f4f0e4", g: "#80a8d0" },
        rows: [
          ".........c.........",
          "........rrr........",
          ".......rrrrr.......",
          ".......ddkdd.......",
          ".......dkwkd.......",
          ".......ddkdd.......",
          "....rrrrrrrrrrr....",
          "....sswsswsswss....",
          ".rrrrrrrrrrrrrrrrr.",
          ".sswsswsswsswsswss.",
          ".ssssssssgsssssssss",
          ".sssssssgggssssssss",
        ],
      },
    ],
  },
};

/** The time of day's haze: what the far landmarks are mixed towards, and how much. */
const HAZE: Record<TimeOfDay, { to: string; by: number }> = {
  day: { to: "#c8e4f4", by: 0.3 },
  dusk: { to: "#d88870", by: 0.4 },
  night: { to: "#1c2848", by: 0.62 },
};
const NIGHT_LIGHT = "#ffd860";

export function mix(a: string, b: string, t: number) {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

/** Pixel size of the far scenery (smaller than the grass's 4: it's far away). */
const PX = 4;

function LandmarkSvg({ mark, time, bottom, px }: { mark: Landmark; time: TimeOfDay; bottom: number; px: number }) {
  const w = Math.max(...mark.rows.map((r) => r.length));
  const h = mark.rows.length;
  const haze = HAZE[time];
  const color = (k: string) => (time === "night" && LIT.has(k) ? NIGHT_LIGHT : mix(mark.colors[k] ?? "#808080", haze.to, haze.by));
  const fills = new Map<string, string>();
  for (const k of Object.keys(mark.colors)) fills.set(k, color(k));
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      width={w * px}
      height={h * px}
      shapeRendering="crispEdges"
      style={{ position: "absolute", left: `${mark.x}%`, bottom: bottom - (mark.sink ?? 0) * px, translate: "-50% 0" }}
      aria-hidden
    >
      {mark.rows.flatMap((row, y) =>
        [...row].map((k, x) => (k === "." || !fills.has(k) ? null : <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={fills.get(k)} />)),
      )}
    </svg>
  );
}

/** The scenery of a region id (ids past 10 take one of the ten in turn). */
export function sceneryOf(id: number | null | undefined): Scenery | null {
  if (!id || id < 1) return null;
  return SCENERY[((id - 1) % 10) + 1] ?? null;
}

/** Hazed colour for the sea or snowy hills of a region at this time of day. */
export const hazed = (color: string, time: TimeOfDay) => mix(color, HAZE[time].to, HAZE[time].by * 0.6);

/** The landmarks, standing on the horizon (`bottom` px from the scene's bottom), `px` screen pixels per pixel (4; bigger in battles). */
export function RegionLandmarks({ id, time, bottom, px = PX }: { id: number | null | undefined; time: TimeOfDay; bottom: number; px?: number }) {
  const scenery = sceneryOf(id);
  if (!scenery) return null;
  return (
    <div className="contents" data-testid="region-scenery" data-region={id}>
      {scenery.landmarks.map((m, i) => (
        <LandmarkSvg key={i} mark={m} time={time} bottom={bottom} px={px} />
      ))}
    </div>
  );
}
