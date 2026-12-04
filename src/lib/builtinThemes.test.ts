import { describe, expect, it } from "vitest";
import css from "../index.css?raw";
import { FORGOR_TOKENS } from "./builtinThemes";

/** The `--token: value;` lines of one rule in index.css. */
function rule(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

describe("Forgor's built-in theme tokens", () => {
  it("match index.css", () => {
    expect(FORGOR_TOKENS.light).toEqual(rule(css, ":root"));
    expect(FORGOR_TOKENS.dark).toEqual(rule(css, ".dark"));
    expect(FORGOR_TOKENS.lightSoft).toEqual(rule(css, ".soft:not(.dark)"));
    expect(FORGOR_TOKENS.darkSoft).toEqual(rule(css, ".dark.soft"));
  });
});
