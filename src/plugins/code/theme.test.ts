import { describe, expect, it } from "vitest";
import { T3_SLOTS, t3Colors } from "./theme";

describe("t3Colors", () => {
  it("maps Forgor's tokens onto T3's slots", () => {
    const colors = t3Colors({ background: "#ffffff", foreground: "#18181b", primary: "#4f46e5", sidebar: "#f7f7f8" });
    expect(colors.canvas).toBe("#ffffff");
    expect(colors.text).toBe("#18181b");
    expect(colors.accent).toBe("#4f46e5");
    expect(colors.sidebar).toBe("#f7f7f8");
  });

  it("leaves out slots whose token is missing (T3 keeps its default)", () => {
    const colors = t3Colors({ background: "#000000" });
    expect(Object.keys(colors).every((slot) => T3_SLOTS[slot] === "background")).toBe(true);
    expect(colors.accent).toBeUndefined();
  });
});
