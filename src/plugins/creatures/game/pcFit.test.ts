import { describe, expect, it } from "vitest";
import { PC_GAP, fitBox } from "./pcFit";

describe("fitting a PC box", () => {
  it("always all 30 slots, as close to square as the area allows", () => {
    for (const w of [300, 547, 820, 1013, 1400])
      for (const h of [300, 611, 709, 900]) {
        const f = fitBox(w, h, 30)!;
        expect(f.cols * f.rows).toBe(30);
        const cw = (w - PC_GAP * (f.cols - 1)) / f.cols;
        const ch = (h - PC_GAP * (f.rows - 1)) / f.rows;
        // No other layout of 30 is closer to square.
        for (const cols of [1, 2, 3, 5, 6, 10, 15, 30]) {
          const rows = 30 / cols;
          const ow = (w - PC_GAP * (cols - 1)) / cols;
          const oh = (h - PC_GAP * (rows - 1)) / rows;
          if (ow > 0 && oh > 0) expect(Math.abs(Math.log(cw / ch))).toBeLessThanOrEqual(Math.abs(Math.log(ow / oh)) + 1e-9);
        }
      }
  });

  it("wide areas get more columns, tall ones more rows", () => {
    expect(fitBox(1200, 500, 30)).toEqual({ cols: 10, rows: 3 });
    expect(fitBox(530, 740, 30)).toEqual({ cols: 5, rows: 6 });
  });

  it("nothing for an area that isn't there yet", () => {
    expect(fitBox(0, 500, 30)).toBeNull();
  });
});
