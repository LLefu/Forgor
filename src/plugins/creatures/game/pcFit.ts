/** The gap between PC slots. */
export const PC_GAP = 6;

export type BoxFit = { cols: number; rows: number };

/**
 * Lays a box's `size` slots out in `w` × `h`: every columns × rows that holds exactly `size`
 * (30: 3×10, 5×6, 6×5, 10×3…), the one whose slots come out closest to square. The slots then
 * stretch to fill the area exactly (a little wider or taller than square), so no room is left over.
 */
export function fitBox(w: number, h: number, size: number): BoxFit | null {
  if (w <= 0 || h <= 0 || size < 1) return null;
  let best: (BoxFit & { off: number }) | null = null;
  for (let cols = 1; cols <= size; cols++) {
    if (size % cols) continue;
    const rows = size / cols;
    const cw = (w - PC_GAP * (cols - 1)) / cols;
    const ch = (h - PC_GAP * (rows - 1)) / rows;
    if (cw <= 0 || ch <= 0) continue;
    const off = Math.abs(Math.log(cw / ch));
    if (!best || off < best.off) best = { cols, rows, off };
  }
  return best && { cols: best.cols, rows: best.rows };
}
