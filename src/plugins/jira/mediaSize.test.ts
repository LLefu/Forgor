import { describe, expect, it } from "vitest";
import { mediaSingleStyle } from "./JiraDoc";
import type { AdfNode } from "@/lib/jira";

const image = (attrs: Record<string, unknown>, original?: number): AdfNode => ({
  type: "mediaSingle",
  attrs,
  content: [{ type: "media", attrs: { id: "x", type: "file", collection: "", ...(original ? { width: original, height: 100 } : {}) } }],
});

describe("an image block's size, as Jira shows it", () => {
  it("a pixel width is that width, aligned as set", () => {
    expect(mediaSingleStyle(image({ layout: "align-start", width: 324, widthType: "pixel" }, 1424))).toEqual({ width: 324, maxWidth: "100%", marginRight: "auto" });
    expect(mediaSingleStyle(image({ layout: "align-end", width: 200, widthType: "pixel" }, 1424))).toMatchObject({ width: 200, marginLeft: "auto" });
  });
  it("a width without a type is a percentage of the column", () => {
    expect(mediaSingleStyle(image({ layout: "center", width: 50 }, 1424))).toMatchObject({ width: "50%", marginLeft: "auto", marginRight: "auto" });
  });
  it("wide and full width fill the column", () => {
    expect(mediaSingleStyle(image({ layout: "full-width", width: 30, widthType: "pixel" }, 1424))).toMatchObject({ width: "100%" });
  });
  it("without a width: half the column when aligned, else the original width up to 760px", () => {
    expect(mediaSingleStyle(image({ layout: "wrap-left" }, 1424))).toMatchObject({ width: "50%" });
    expect(mediaSingleStyle(image({ layout: "center" }, 1424))).toMatchObject({ width: 760 });
    expect(mediaSingleStyle(image({ layout: "center" }, 300))).toMatchObject({ width: 300 });
    expect(mediaSingleStyle(image({}))).toMatchObject({ width: 250 });
  });
});
