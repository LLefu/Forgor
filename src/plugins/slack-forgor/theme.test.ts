import { describe, expect, it } from "vitest";
import { alpha, mix, slackVars } from "./theme";

const LIGHT = {
  background: "#ffffff",
  foreground: "#18181b",
  sidebar: "#f7f7f8",
  muted: "#f4f4f5",
  "muted-foreground": "#71717a",
  border: "#e4e4e7",
  primary: "#4f46e5",
  accent: "#edecfc",
  "accent-foreground": "#3e37aa",
  destructive: "#dc2626",
  success: "#16a34a",
  warning: "#d97706",
  popover: "#ffffff",
};

describe("slackVars", () => {
  it("maps Forgor's colors onto Slack's variables", () => {
    const vars = slackVars(LIGHT, false);
    expect(vars["dt_color-base-pry"]).toBe("#ffffff");
    expect(vars["dt_color-content-pry"]).toBe("#18181b");
    expect(vars["dt_color-theme-base-inv-pry"]).toBe("#f7f7f8");
    expect(vars["dt_color-otl-hgl-1"]).toBe("#4f46e5");
    expect(vars["sk_primary_background"]).toBe("#ffffff");
    // Slack's frame (palette step 10) is Forgor's background.
    expect(vars["dt_color-plt-primary-10"]).toBe("#ffffff");
    expect(vars["dt_color-plt-primary-100"]).toBe("#18181b");
  });

  it("only gives names and colors Rust accepts", () => {
    for (const dark of [false, true]) {
      for (const [name, value] of Object.entries(slackVars(LIGHT, dark))) {
        expect(name).toMatch(/^(dt_color-[a-z0-9-]+|forgor-[a-z0-9-]+|sk_[a-z_]+)$/);
        // The sk_ ones become "r, g, b": no alpha.
        expect(value).toMatch(name.startsWith("sk_") || name.startsWith("dt_color-plt-") ? /^#[0-9a-f]{6}$/ : /^#[0-9a-f]{6}([0-9a-f]{2})?$/);
      }
    }
  });

  it("mixes and adds alpha", () => {
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mix("#123456", "#abcdef", 0)).toBe("#123456");
    expect(alpha("#18181b", 0.06)).toBe("#18181b0f");
  });
});
