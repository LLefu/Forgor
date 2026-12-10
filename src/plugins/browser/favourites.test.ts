import { describe, expect, it } from "vitest";
import { BAR, OTHER, addImported, childrenOf, findByUrl, folderChoices, insert, linksIn, move, pathOf, readFavourites, remove, type Favourite } from "./favourites";

const list: Favourite[] = [
  { id: "a", parent: BAR, title: "GitHub", url: "https://github.com/" },
  { id: "w", parent: BAR, title: "Work" },
  { id: "b", parent: "w", title: "Jira", url: "https://x.atlassian.net/" },
  { id: "c", parent: "w", title: "Clients" },
  { id: "d", parent: "c", title: "Acme", url: "https://acme.com/" },
  { id: "e", parent: OTHER, title: "News", url: "https://news.ycombinator.com/" },
];

describe("favourites", () => {
  it("inserts at a place among the parent's children", () => {
    const fav = { id: "n", parent: BAR, title: "New", url: "https://new.com/" };
    expect(childrenOf(insert(list, fav), BAR).map((f) => f.id)).toEqual(["a", "w", "n"]);
    expect(childrenOf(insert(list, fav, 0), BAR).map((f) => f.id)).toEqual(["n", "a", "w"]);
    expect(childrenOf(insert(list, fav, 1), BAR).map((f) => f.id)).toEqual(["a", "n", "w"]);
    expect(childrenOf(insert(list, { ...fav, parent: "c" }), "c").map((f) => f.id)).toEqual(["d", "n"]);
  });

  it("moves within and between folders, never a folder into itself", () => {
    expect(childrenOf(move(list, "w", BAR, 0), BAR).map((f) => f.id)).toEqual(["w", "a"]);
    expect(childrenOf(move(list, "e", "w", 1), "w").map((f) => f.id)).toEqual(["b", "e", "c"]);
    expect(move(list, "w", "c")).toBe(list);
    expect(move(list, "w", "w")).toBe(list);
  });

  it("removes a folder with everything in it", () => {
    expect(remove(list, "w").map((f) => f.id)).toEqual(["a", "e"]);
  });

  it("finds a page by address, ignoring a trailing slash and #part", () => {
    expect(findByUrl(list, "https://github.com")?.id).toBe("a");
    expect(findByUrl(list, "https://acme.com/#top")?.id).toBe("d");
    expect(findByUrl(list, "")).toBeUndefined();
  });

  it("knows a folder's pages, path and the folder list", () => {
    expect(linksIn(list, "w").map((f) => f.id)).toEqual(["b"]);
    expect(pathOf(list, "c")).toEqual(["Favourites bar", "Work", "Clients"]);
    expect(folderChoices(list).map((f) => `${f.depth}${f.label}`)).toEqual(["0Favourites bar", "1Work", "2Clients", "0Other favourites"]);
  });

  it("imports onto an empty bar, else into a folder named after the browser, skipping known pages", () => {
    let n = 0;
    const id = () => `i${n++}`;
    const from = {
      bar: [{ title: "Mail", url: "https://mail.google.com/" }, { title: "Dev", children: [{ title: "MDN", url: "https://developer.mozilla.org/" }, { title: "bad", url: "javascript:alert(1)" }] }],
      other: [{ title: "GitHub again", url: "https://github.com" }, { title: "Empty", children: [] }],
    };
    const fresh = addImported([], from, "Chrome", id);
    expect(fresh.added).toBe(3);
    expect(childrenOf(fresh.list, BAR).map((f) => f.title)).toEqual(["Mail", "Dev"]);
    expect(childrenOf(fresh.list, OTHER).map((f) => f.title)).toEqual(["Chrome"]);
    const into = addImported(list, from, "Chrome", id);
    expect(into.added).toBe(2); // GitHub was there already
    const chrome = childrenOf(into.list, OTHER).find((f) => f.title === "Chrome")!;
    expect(childrenOf(into.list, chrome.id).map((f) => f.title)).toEqual(["Favourites bar"]);
  });

  it("reads saved lists safely", () => {
    expect(readFavourites("nope")).toEqual([]);
    expect(readFavourites([{ id: "x", parent: "gone", title: "X", url: "https://x.com/" }, { id: "y", parent: BAR, title: "Y", url: "file:///etc" }])).toEqual([{ id: "x", parent: OTHER, title: "X", url: "https://x.com/" }]);
  });
});
