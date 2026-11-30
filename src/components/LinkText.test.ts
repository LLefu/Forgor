import { describe, expect, it } from "vitest";
import { linkify } from "./LinkText";

const links = (text: string) => linkify(text).filter((p) => p.href).map((p) => [p.text, p.href]);

describe("linkify", () => {
  it("finds web addresses and leaves the sentence around them", () => {
    expect(links("See https://example.com/a?b=1#c.")).toEqual([["https://example.com/a?b=1#c", "https://example.com/a?b=1#c"]]);
    expect(links("(docs: http://x.io/y), and www.forgor.app!")).toEqual([
      ["http://x.io/y", "http://x.io/y"],
      ["www.forgor.app", "https://www.forgor.app"],
    ]);
    expect(links("https://en.wikipedia.org/wiki/Foo_(bar)")).toEqual([["https://en.wikipedia.org/wiki/Foo_(bar)", "https://en.wikipedia.org/wiki/Foo_(bar)"]]);
  });

  it("keeps all the text, in order", () => {
    const text = "a https://b.c d\nwww.e.f";
    expect(linkify(text).map((p) => p.text).join("")).toBe(text);
  });

  it("ignores what only looks like a start, and other schemes", () => {
    expect(links("http:// nothing, www. nothing, javascript:alert(1), file:///etc")).toEqual([]);
  });
});
