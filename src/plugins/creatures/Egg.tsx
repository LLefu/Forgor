import { cn } from "@/lib/utils";

/**
 * An egg as a 32×32 pixel sprite (our own drawing: cream with green spots, lit from the top left),
 * with cracks by how close it is to hatching (0–3, `crackStage`). Drawn the way the ball is
 * (Ball.tsx): one rect per run of a colour. K outline; shell W shine, H light, E base, e shade,
 * d deep shade; spots T light, S base, s shade.
 */
export const EGG_PIXELS = [
  "................................",
  "................................",
  ".............KKKKK..............",
  "...........KKHHHEEKK............",
  "..........KHHHHHEEEeK...........",
  ".........KHHHHHHTsEEeK..........",
  "........KHWHHHHTTTsEeeK.........",
  ".......KHWWWHHHTTTsEEeeK........",
  ".......KHWWWHHHsTTsEEeeK........",
  "......KHHWWWHHEEssEEEeeeK.......",
  "......KHHWWWHHEEEEEEEeeeK.......",
  ".....KHHHHWHHEEEEEEEEeeeeK......",
  ".....KHHHHHHEEEEEEESSSseeK......",
  ".....KHHHHHEEEEEEESSSSSseK......",
  "....KEHHHHEEEEEEEESSSSSseeK.....",
  "....KEEEETsEEEEEEESSSSSseeK.....",
  "....KEEETTTsEEEEEEsSSSSsedK.....",
  "....KEETTTTTsEEEEEEsssseedK.....",
  "....KEEsTTTTsEEEEEeeeeeeedK.....",
  "....KEEEsTTsEEEEEEeeeeeeedK.....",
  "....KEEEEssEEEEEEeeeeeessdK.....",
  "....KEEEEEEEEEEEeeeeeessssK.....",
  "....KEEEEEEEEEESseeeeessssK.....",
  "....KEEEEEEEEESSSseeeedssdK.....",
  ".....KEESsEEESSSSSseeddddK......",
  ".....KesSSsEesSSSSseeddddK......",
  "......KesseeeesSSseeddddK.......",
  ".......KeeeeeeesseeddddK........",
  "........KeeeeeeeeeddddK.........",
  ".........KKKeeeeeddKKK..........",
  "............KKKKKKK.............",
  "................................",
];
const SIZE = EGG_PIXELS.length;
const COLORS: Record<string, string> = {
  K: "#283040",
  W: "#ffffff",
  H: "#fffdf2",
  E: "#f6eed4",
  e: "#ddd0a8",
  d: "#b8a880",
  T: "#9ad878",
  S: "#6cb050",
  s: "#4a8a3c",
};

/** Crack lines per stage (each stage keeps the ones before): x, y pixels in the outline's colour. */
const CRACKS: [number, number][][] = [
  [],
  // A short zigzag down from the top…
  [
    [15, 3],
    [15, 4],
    [16, 5],
    [16, 6],
    [15, 7],
    [15, 8],
    [16, 9],
    [16, 10],
  ],
  // …that forks…
  [
    [15, 11],
    [14, 12],
    [13, 13],
    [13, 14],
    [17, 11],
    [18, 12],
    [18, 13],
    [19, 14],
  ],
  // …and runs right round the middle.
  [
    [12, 15],
    [11, 15],
    [10, 16],
    [9, 16],
    [8, 17],
    [7, 17],
    [6, 17],
    [5, 17],
    [20, 15],
    [21, 15],
    [22, 16],
    [23, 16],
    [24, 17],
    [25, 17],
  ],
];

function eggRects() {
  const rects: React.ReactNode[] = [];
  EGG_PIXELS.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      const c = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === c) end++;
      if (c !== ".") rects.push(<rect key={`${y}:${x}`} x={x} y={y} width={end - x} height={1} fill={COLORS[c]} />);
      x = end;
    }
  });
  return rects;
}

/** The egg, cracked as far as `stage` says. `wobble` rocks it (one about to hatch). */
export function EggSprite({ stage = 0, className, wobble, title }: { stage?: number; className?: string; wobble?: boolean; title?: string }) {
  const cracks = CRACKS.slice(0, Math.max(0, Math.min(3, stage)) + 1).flat();
  return (
    <svg
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      className={cn(wobble && "creatures-egg-wobble", className)}
      shapeRendering="crispEdges"
      role="img"
      aria-label={title ?? "Egg"}
      data-testid="egg-sprite"
      data-stage={stage}
    >
      {title && <title>{title}</title>}
      {eggRects()}
      {cracks.map(([x, y]) => (
        <rect key={`c${x}:${y}`} x={x} y={y} width={1} height={1} fill="#283040" />
      ))}
    </svg>
  );
}
