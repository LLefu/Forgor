import { describe, expect, it } from "vitest";
import { dropSide, groupIds, insertBeside, normalize, parseLayout, type Layout } from "./layout";

const g = (id: string): Layout => ({ kind: "group", id });
let n = 0;
const sid = () => `s${++n}`;

describe("split layout", () => {
  it("splits a group to the right, then again to the right as a sibling (not nested)", () => {
    let l = insertBeside(g("a"), "a", "b", "right", sid);
    expect(l).toMatchObject({ kind: "split", dir: "row", sizes: [0.5, 0.5] });
    expect(groupIds(l)).toEqual(["a", "b"]);
    l = insertBeside(l, "b", "c", "right", sid);
    expect(l.kind === "split" && l.children.length).toBe(3);
    expect(l.kind === "split" && l.sizes).toEqual([0.5, 0.25, 0.25]);
    expect(groupIds(l)).toEqual(["a", "b", "c"]);
  });

  it("splitting down inside a row nests a column; left/top go before", () => {
    const l = insertBeside(insertBeside(g("a"), "a", "b", "right", sid), "b", "c", "top", sid);
    expect(groupIds(l)).toEqual(["a", "c", "b"]);
    expect(l.kind === "split" && l.children[1]).toMatchObject({ kind: "split", dir: "column" });
  });

  it("normalize drops closed groups, collapses one-child splits and merges same-direction splits", () => {
    const l: Layout = {
      kind: "split",
      id: "r",
      dir: "row",
      sizes: [0.5, 0.5],
      children: [g("a"), { kind: "split", id: "c", dir: "column", sizes: [0.5, 0.5], children: [g("b"), g("x")] }],
    };
    const out = normalize(l, (id) => id !== "x")!;
    expect(out).toMatchObject({ kind: "split", dir: "row", sizes: [0.5, 0.5] });
    expect(groupIds(out)).toEqual(["a", "b"]);
    expect(normalize(l, (id) => id === "a")).toEqual(g("a"));
    expect(normalize(l, () => false)).toBeNull();
    const merged = normalize({ kind: "split", id: "r", dir: "row", sizes: [0.5, 0.5], children: [g("a"), { kind: "split", id: "q", dir: "row", sizes: [0.5, 0.5], children: [g("b"), g("c")] }] }, () => true)!;
    expect(merged.kind === "split" && merged.sizes).toEqual([0.5, 0.25, 0.25]);
  });

  it("reads a saved layout back and refuses junk", () => {
    const l = insertBeside(g("a"), "a", "b", "bottom", sid);
    expect(parseLayout(JSON.parse(JSON.stringify(l)))).toEqual(l);
    expect(parseLayout({ kind: "split", id: "x", dir: "diagonal", children: [] })).toBeNull();
    expect(parseLayout({ kind: "split", id: "x", dir: "row", children: [{ kind: "group" }] })).toBeNull();
    expect(parseLayout("group")).toBeNull();
  });

  it("drop side: edges split, the middle moves into the group", () => {
    const r = { left: 0, top: 0, width: 100, height: 100 };
    expect(dropSide(r, 50, 50)).toBe("center");
    expect(dropSide(r, 5, 50)).toBe("left");
    expect(dropSide(r, 95, 40)).toBe("right");
    expect(dropSide(r, 50, 3)).toBe("top");
    expect(dropSide(r, 60, 97)).toBe("bottom");
  });
});
