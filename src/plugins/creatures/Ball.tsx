/**
 * The ball as a 16×16 pixel sprite (12×12 looked square) (our own drawing: red top, white bottom, dark band and button).
 * Used in battles (thrown at a wild creature) and as the plugin's icon.
 * K outline, R red, r red shade, H highlight, W white, w white shade, B button.
 */
export const BALL_PIXELS = [
  ".....KKKKKK.....",
  "...KKRRRRRRKK...",
  "..KRRHHRRRRRrK..",
  ".KRRHHRRRRRRRrK.",
  ".KRHHRRRRRRRRrK.",
  "KRRRRRRRRRRRRRrK",
  "KRRRRRKKKKRRRRrK",
  "KKKKKKKBBKKKKKKK",
  "KKKKKKKBBKKKKKKK",
  "KWWWWWKKKKWWWWwK",
  "KWWWWWWWWWWWWWwK",
  ".KWWWWWWWWWWWwK.",
  ".KWWWWWWWWWWwwK.",
  "..KWWWWWWWWwwK..",
  "...KKwwwwwwKK...",
  ".....KKKKKK.....",
];
const SIZE = BALL_PIXELS.length;
const COLORS: Record<string, string> = { K: "#283040", R: "#e04838", r: "#a82820", H: "#f8b8a8", W: "#f8f8f0", w: "#b8c0c8", B: "#f8f8f0" };

/** The ball's pixels as rects, one per run of the same colour in a row. `outline` replaces the dark outline's colour. */
export function ballRects({ shut = false, outline }: { shut?: boolean; outline?: string } = {}) {
  const rects: React.ReactNode[] = [];
  BALL_PIXELS.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      const c = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === c) end++;
      const fill = c === "B" && shut ? "#f8d030" : c === "K" && outline ? outline : COLORS[c];
      if (c !== ".") rects.push(<rect key={`${y}:${x}`} x={x} y={y} width={end - x} height={1} fill={fill} />);
      x = end;
    }
  });
  return rects;
}

/**
 * The plugin's icon (sidebar, tabs, plugin card): the ball as in battle. Its outline stays dark in
 * dark mode too (in the text colour it was light there, and with the white half the ball read as all white).
 */
export function BallIcon({ className }: { className?: string }) {
  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className={className} shapeRendering="crispEdges" aria-hidden>
      {ballRects()}
    </svg>
  );
}
