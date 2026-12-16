import { describe, expect, it } from "vitest";
import { sortOrder, type SortKey } from "./boxes";

const k = (id: string, number: number, level: number, type: number, egg = false): SortKey => ({ id, number, level, type, egg });

describe("sorting a PC box", () => {
  const keys = [k("egg", 1, 1, 0, true), k("b", 4, 30, 11), k("a", 1, 12, 12), k("c", 4, 50, 11), k("d", 7, 5, 10)];
  it("by number: lowest first, the higher level first within one; eggs last", () => {
    expect(sortOrder(keys, "number")).toEqual(["a", "c", "b", "d", "egg"]);
  });
  it("by level: highest first", () => {
    expect(sortOrder(keys, "level")).toEqual(["c", "b", "a", "d", "egg"]);
  });
  it("by type: the API's type order, then number", () => {
    expect(sortOrder(keys, "type")).toEqual(["d", "c", "b", "a", "egg"]);
  });
});
