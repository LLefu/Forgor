import { describe, expect, it } from "vitest";
import { nextChange, skyBody, timeFits, timeOfDay } from "./time";

const at = (h: number, m: number) => new Date(2026, 11, 16, h, m);

describe("time of day", () => {
  it("is night from the last drop to the first, dusk the hour before the last", () => {
    expect(timeOfDay(at(8, 44))).toBe("night");
    expect(timeOfDay(at(8, 45))).toBe("day");
    expect(timeOfDay(at(12, 0))).toBe("day");
    expect(timeOfDay(at(15, 29))).toBe("day");
    expect(timeOfDay(at(15, 30))).toBe("dusk");
    expect(timeOfDay(at(16, 29))).toBe("dusk");
    expect(timeOfDay(at(16, 30))).toBe("night");
    expect(timeOfDay(at(0, 0))).toBe("night");
  });
  it("says when it changes next, and which evolutions fit", () => {
    expect(nextChange(at(23, 0))).toBe("8:45");
    expect(nextChange(at(10, 0))).toBe("15:30");
    expect(nextChange(at(16, 0))).toBe("16:30");
    expect(timeFits("", "night")).toBe(true);
    expect(timeFits("night", "night")).toBe(true);
    expect(timeFits("day", "dusk")).toBe(false);
  });
});

describe("skyBody", () => {
  const at = (h: number, m: number) => new Date(2026, 11, 16, h, m);
  it("the sun rises at the first drop and sets at the last", () => {
    expect(skyBody(at(8, 45))).toEqual({ body: "sun", t: 0 });
    expect(skyBody(at(12, 37)).t).toBeCloseTo(0.5, 2);
    expect(skyBody(at(16, 29)).body).toBe("sun");
  });
  it("the moon crosses the night, past midnight", () => {
    expect(skyBody(at(16, 30))).toEqual({ body: "moon", t: 0 });
    expect(skyBody(at(0, 37)).t).toBeCloseTo(0.5, 2);
    expect(skyBody(at(8, 44)).t).toBeCloseTo(1, 1);
  });
});
