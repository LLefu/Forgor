import { describe, expect, it } from "vitest";
import type { Folder } from "@/data/types";
import type { Item } from "@/plugins/items";
import { matchItems, type ItemFilters } from "./items";

const item = (id: string, title: string, extra: Partial<Item> = {}): Item => ({ id, title, source: "jira", sourceName: "Jira", kind: "Jira ticket", open: () => {}, ...extra }) as Item;
const folders = [{ id: "a", path: "Acme" }, { id: "a2", path: "Acme/Web" }, { id: "b", path: "Beta" }] as Folder[];
const items = [
  item("1", "Homepage hero loads slowly", { key: "WEB-12", folderId: "a2" }),
  item("2", "Fix the hero image", { key: "WEB-15", folderId: "b", done: true }),
  item("3", "Hero banner copy", { key: "#3", source: "bitbucket", sourceName: "Bitbucket" }),
];
const ALL: ItemFilters = { folderPath: "", sources: [], openOnly: false };
const ids = (r: Item[]) => r.map((i) => i.id);

describe("matchItems", () => {
  it("matches every word in title, key or status; open ones first, title starts best", () => {
    expect(ids(matchItems(items, "hero", ALL, folders))).toEqual(["3", "1", "2"]);
    expect(ids(matchItems(items, "web-12", ALL, folders))).toEqual(["1"]);
    expect(ids(matchItems(items, "hero slowly", ALL, folders))).toEqual(["1"]);
    expect(matchItems(items, "  ", ALL, folders)).toEqual([]);
  });

  it("follows the filters: a folder and below, sources, open only", () => {
    expect(ids(matchItems(items, "hero", { ...ALL, folderPath: "Acme" }, folders))).toEqual(["1"]);
    expect(ids(matchItems(items, "", { ...ALL, folderPath: "Acme" }, folders))).toEqual(["1"]);
    expect(ids(matchItems(items, "hero", { ...ALL, sources: ["bitbucket"] }, folders))).toEqual(["3"]);
    expect(ids(matchItems(items, "hero", { ...ALL, openOnly: true }, folders))).toEqual(["3", "1"]);
  });
});
