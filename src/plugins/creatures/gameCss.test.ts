import { describe, expect, it } from "vitest";
import { scopeUtilities } from "./gameCss";

describe("scopeUtilities", () => {
  it("scopes only what's in the utilities layer", () => {
    const out = scopeUtilities(`@layer theme{:root{--a:1}}@layer utilities{.px-1{padding:1px}@media (hover:hover){.b:hover{color:red}}}@keyframes k{to{opacity:0}}`);
    expect(out).toMatch(/^@layer theme\{:root\{--a:1\}\}@layer utilities\{@scope \(\[data-crinkle-ui\][^{]*\)\{\.px-1\{padding:1px\}@media \(hover:hover\)\{\.b:hover\{color:red\}\}\}\}@keyframes k\{to\{opacity:0\}\}$/);
  });

  it("isn't fooled by braces in strings, comments and escaped class names", () => {
    const inner = `.a{content:"}"}/* } */.b\\}{color:red}`;
    expect(scopeUtilities(`@layer utilities {${inner}}.after{color:blue}`)).toContain(`{${inner}}}.after{color:blue}`);
  });

  it("leaves CSS without the layer, or one that never closes, alone", () => {
    for (const css of [".a{color:red}", "@layer utilities;", "@layer utilities{.a{color:red}"]) expect(scopeUtilities(css)).toBe(css);
  });
});
