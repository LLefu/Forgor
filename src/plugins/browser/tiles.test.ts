import { describe, expect, it } from "vitest";
import { topSites } from "./tiles";

const now = Date.UTC(2026, 11, 10);
const day = 86_400_000;

describe("topSites", () => {
  it("makes one tile per site, ranked by all its visits", () => {
    const tiles = topSites(
      [
        { url: "https://a.example/one", title: "One", visits: 3, last: now },
        { url: "https://a.example/two", title: "Two", visits: 3, last: now },
        { url: "https://b.example/", title: "B home", visits: 4, last: now },
      ],
      { now },
    );
    expect(tiles.map((t) => t.host)).toEqual(["a.example", "b.example"]);
    // No page has most of a.example's visits: its start page.
    expect(tiles[0]).toEqual({ host: "a.example", url: "https://a.example/", title: "a.example" });
    expect(tiles[1]).toEqual({ host: "b.example", url: "https://b.example/", title: "B home" });
  });

  it("opens the page a site is mostly visited for", () => {
    const [tile] = topSites(
      [
        { url: "https://app.example/inbox", title: "Inbox", visits: 9, last: now },
        { url: "https://app.example/settings", title: "Settings", visits: 1, last: now },
      ],
      { now },
    );
    expect(tile.url).toBe("https://app.example/inbox");
    expect(tile.title).toBe("Inbox");
  });

  it("prefers recent sites, leaves out hidden ones and non-web addresses, and keeps to the limit", () => {
    const pages = [
      { url: "https://old.example/", title: "", visits: 20, last: now - 120 * day },
      { url: "https://new.example/", title: "", visits: 5, last: now },
      { url: "https://hidden.example/", title: "", visits: 50, last: now },
      { url: "file:///etc/passwd", title: "", visits: 50, last: now },
    ];
    expect(topSites(pages, { now, hidden: ["hidden.example"] }).map((t) => t.host)).toEqual(["new.example", "old.example"]);
    expect(topSites(pages, { now, hidden: ["hidden.example"], limit: 1 })).toHaveLength(1);
  });
});
