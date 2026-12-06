import { describe, expect, it } from "vitest";
import { completion, matchPages, topHit } from "./rank";

describe("search ranking", () => {
  const pages = [
    { id: "overview", label: "Overview", keywords: [] },
    { id: "plugin:bitbucket", label: "Pull requests", keywords: ["Bitbucket"] },
    { id: "plugin:hubspot", label: "Hubspot", keywords: ["Hubspot"] },
  ];
  it("finds pages by label or plugin name, label start first", () => {
    expect(matchPages(pages, "hub").map((p) => p.id)).toEqual(["plugin:hubspot"]);
    expect(matchPages(pages, "bitbucket").map((p) => p.id)).toEqual(["plugin:bitbucket"]);
    expect(matchPages(pages, "p").map((p) => p.id)).toEqual(["plugin:bitbucket", "plugin:hubspot"]);
    expect(matchPages(pages, " ")).toEqual([]);
  });
  it("the top hit is the first title starting with the text", () => {
    expect(topHit(["Acme notes", "Chrome", "chrome-launcher"], "chro")).toBe(1);
    expect(topHit(["Acme notes", "Beta"], "chro")).toBe(0);
    expect(topHit([], "x")).toBe(-1);
  });
  it("completes the typed text, or names the result", () => {
    expect(completion("chro", "Chrome")).toEqual({ rest: "me", whole: false });
    expect(completion("CHRO", "Chrome")).toEqual({ rest: "me", whole: false });
    expect(completion("chrome", "Google Chrome")).toEqual({ rest: " — Google Chrome", whole: true });
    expect(completion("chrome", "Chrome")).toBeNull();
    expect(completion("", "Chrome")).toBeNull();
  });
});
