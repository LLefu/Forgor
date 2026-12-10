import { describe, expect, it } from "vitest";
import { DEFAULT_LISTS, isSiteAllowed, readAdblock, siteOf } from "./adblock";

describe("ad blocker settings", () => {
  it("start on with the default lists", () => {
    expect(readAdblock(null)).toEqual({ on: true, lists: DEFAULT_LISTS, allowed: [] });
  });

  it("keep only known lists and sane sites", () => {
    const s = readAdblock({ on: false, lists: [3, 99, 3, "2"], allowed: ["example.com", "bad host!", 5, "example.com"] });
    expect(s).toEqual({ on: false, lists: [3], allowed: ["example.com"] });
  });

  it("match a site with or without www", () => {
    expect(siteOf("WWW.Example.com")).toBe("example.com");
    expect(isSiteAllowed({ on: true, lists: [], allowed: ["example.com"] }, "www.example.com")).toBe(true);
    expect(isSiteAllowed({ on: true, lists: [], allowed: ["example.com"] }, "news.example.com")).toBe(false);
  });
});
