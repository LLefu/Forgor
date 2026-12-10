import { beforeEach, describe, expect, it } from "vitest";
import { MemoryVault, SqlJsDriver } from "@/platform/memory";
import { setCtx } from "./context";
import { migrate } from "./schema";
import { addVisit, clearVisits, deleteSiteVisits, deleteVisit, importVisits, listVisits, pruneVisits, setVisitTitle, visitedPages } from "./browserHistory";

beforeEach(async () => {
  const sql = await SqlJsDriver.create();
  setCtx({ sql, vault: new MemoryVault() });
  await migrate(sql);
});

describe("browser history", () => {
  it("lists visits newest first, filtered by every word, and pages by count", async () => {
    await addVisit("https://github.com/LLefu/Forgor", "Forgor repo", 1000);
    await addVisit("https://news.ycombinator.com/", "Hacker News", 2000);
    await addVisit("https://github.com/LLefu/Forgor", "", 3000);
    await setVisitTitle("https://github.com/LLefu/Forgor", "Forgor · GitHub");
    expect((await listVisits()).map((v) => v.at)).toEqual([3000, 2000, 1000]);
    expect((await listVisits({ text: "github forgor" })).map((v) => v.title)).toEqual(["Forgor · GitHub", "Forgor repo"]);
    expect((await listVisits({ before: 2000 })).map((v) => v.at)).toEqual([1000]);
    const pages = await visitedPages("git");
    expect(pages).toEqual([{ url: "https://github.com/LLefu/Forgor", title: "Forgor · GitHub", visits: 2, last: 3000 }]);
  });

  it("LIKE wildcards in what's typed are taken literally", async () => {
    await addVisit("https://a.com/100%25", "100% sure", 1);
    await addVisit("https://b.com/", "other", 2);
    expect((await listVisits({ text: "%" })).map((v) => v.url)).toEqual(["https://a.com/100%25"]);
    expect(await listVisits({ text: "_" })).toEqual([]);
  });

  it("deletes one visit, a whole site (not a site whose name starts the same) and recent history", async () => {
    await addVisit("https://github.com/", "GitHub", 1);
    await addVisit("http://github.com/x?y", "x", 2);
    await addVisit("https://github.com.evil.io/", "evil", 3);
    await addVisit("https://example.com/", "Example", 4);
    await deleteSiteVisits("github.com");
    expect((await listVisits()).map((v) => v.url)).toEqual(["https://example.com/", "https://github.com.evil.io/"]);
    const [first] = await listVisits();
    await deleteVisit(first.id);
    expect((await listVisits()).map((v) => v.url)).toEqual(["https://github.com.evil.io/"]);
    await addVisit("https://new.com/", "New", 100);
    await clearVisits(50);
    expect((await listVisits()).map((v) => v.at)).toEqual([3]);
    await clearVisits();
    expect(await listVisits()).toEqual([]);
  });

  it("an import twice adds nothing the second time, in chunks, and old visits are pruned", async () => {
    const visits = Array.from({ length: 900 }, (_, i) => ({ url: `https://s${i % 10}.com/`, title: `S${i}`, at: i + 1 }));
    expect(await importVisits("chrome", visits)).toBe(900);
    expect(await importVisits("chrome", visits)).toBe(0);
    expect((await listVisits({ limit: 1 }))[0].source).toBe("chrome");
    await pruneVisits(451);
    expect((await listVisits({ limit: 1000 })).length).toBe(450);
  });
});
