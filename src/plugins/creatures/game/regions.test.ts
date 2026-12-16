import { describe, expect, it } from "vitest";
import { isRegionalFormName, regionOfName, regionOfWeek, weekEnds, weekOf } from "./regions";

const REGIONS = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, name: `r${i + 1}` }));
const WEEK = 7 * 86_400_000;
const monday = Date.UTC(2026, 11, 14); // a Monday

describe("the region of the week", () => {
  it("changes on Monday 00:00 UTC", () => {
    expect(weekOf(new Date(monday))).toBe(weekOf(new Date(monday + WEEK - 1)));
    expect(weekOf(new Date(monday - 1))).toBe(weekOf(new Date(monday)) - 1);
    expect(weekEnds(new Date(monday + 3 * 86_400_000)).getTime()).toBe(monday + WEEK);
  });

  it("is the same for everyone, whatever order their list is in", () => {
    const at = new Date(monday + 1000);
    expect(regionOfWeek([...REGIONS].reverse(), at)).toEqual(regionOfWeek(REGIONS, at));
  });

  it("shows every region once per cycle and never twice in a row", () => {
    const n = REGIONS.length;
    const first = weekOf(new Date(monday));
    const start = Math.floor(first / n) * n;
    let last = -1;
    for (let cycle = 0; cycle < 30; cycle++) {
      const seen = new Set<number>();
      for (let i = 0; i < n; i++) {
        const week = start + cycle * n + i;
        const r = regionOfWeek(REGIONS, new Date(4 * 86_400_000 + week * WEEK + 3600_000))!;
        expect(r.id).not.toBe(last);
        last = r.id;
        seen.add(r.id);
      }
      expect(seen.size).toBe(n);
    }
  });

  it("has none without regions", () => {
    expect(regionOfWeek([], new Date())).toBeNull();
  });

  it("reads regional names", () => {
    expect(isRegionalFormName("moors", "moors")).toBe(true);
    expect(isRegionalFormName("mesa-combat-breed", "mesa")).toBe(true);
    expect(isRegionalFormName("moorish", "moors")).toBe(false);
    expect(regionOfName("bullox-mesa-aqua-breed", ["moors", "mesa"])).toBe("mesa");
    expect(regionOfName("whiskit-moors", ["moors", "mesa"])).toBe("moors");
    expect(regionOfName("moors-thing", ["moors"])).toBeNull();
  });
});
