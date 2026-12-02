import { describe, expect, it } from "vitest";
import { orderAfterDrop } from "./move";
import { buildTree } from "./Explorer";

describe("explorer order", () => {
  it("puts the dragged items at the drop index (counted with them still in place)", () => {
    expect(orderAfterDrop(["a", "b", "c", "d"], ["d"], 1)).toEqual(["a", "d", "b", "c"]);
    expect(orderAfterDrop(["a", "b", "c", "d"], ["a"], 3)).toEqual(["b", "c", "a", "d"]);
    expect(orderAfterDrop(["a", "b", "c", "d"], ["a"], 4)).toEqual(["b", "c", "d", "a"]);
    expect(orderAfterDrop(["a", "b", "c"], ["b", "c"], 0)).toEqual(["b", "c", "a"]);
    expect(orderAfterDrop(["a", "b"], ["x"], 1)).toEqual(["a", "x", "b"]); // from another folder
  });

  it("sorts by name with folders first, then by a saved order; unknown items go last", () => {
    const folders = [{ id: "F", path: "Work" }];
    const notes = [
      { id: "1", path: "b.md", title: "b" },
      { id: "2", path: "a.md", title: "a" },
      { id: "3", path: "c.md", title: "c" },
      { id: "4", path: "Work/z.md", title: "z" },
    ];
    expect(buildTree(folders, notes, false).map((i) => i.id)).toEqual(["f:F", "n:2", "n:1", "n:3"]);
    const tree = buildTree(folders, notes, false, { "": ["n:3", "f:F", "n:1"] });
    expect(tree.map((i) => i.id)).toEqual(["n:3", "f:F", "n:1", "n:2"]);
    expect(tree[1].children?.map((i) => i.id)).toEqual(["n:4"]);
  });
});
