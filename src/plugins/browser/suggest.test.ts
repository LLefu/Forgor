import { describe, expect, it } from "vitest";
import { bareAddress, inlineCompletion, suggest } from "./suggest";

const now = Date.UTC(2026, 11, 9);
const day = 86_400_000;

describe("address suggestions", () => {
  const sources = {
    tabs: [{ id: "t1", url: "https://news.ycombinator.com/", title: "Hacker News" }],
    favourites: [{ url: "https://github.com/", title: "GitHub" }],
    history: [
      { url: "https://github.com/", title: "GitHub", visits: 3, last: now - 2 * day },
      { url: "https://gitlab.com/", title: "GitLab", visits: 40, last: now - day },
      { url: "https://example.com/git-guide", title: "A git guide", visits: 1, last: now - 300 * day },
      { url: "https://news.ycombinator.com/", title: "Hacker News", visits: 9, last: now },
    ],
  };

  it("ranks site matches over title matches, frecency and favourites among them", () => {
    const rows = suggest("git", sources, now);
    expect(rows.map((r) => r.url)).toEqual(["https://gitlab.com/", "https://github.com/", "https://example.com/git-guide"]);
    expect(rows[1].kind).toBe("favourite");
  });

  it("an open tab's row switches to it", () => {
    const [row] = suggest("news", sources, now);
    expect(row).toEqual({ kind: "tab", url: "https://news.ycombinator.com/", title: "Hacker News", tab: "t1" });
  });

  it("every word must match, in the address or title", () => {
    expect(suggest("hacker news", sources, now).map((r) => r.url)).toEqual(["https://news.ycombinator.com/"]);
    expect(suggest("zzz", sources, now)).toEqual([]);
    expect(suggest("  ", sources, now)).toEqual([]);
  });

  it("completes the site, or the whole address once a / is typed", () => {
    const rows = suggest("gith", sources, now);
    expect(inlineCompletion("gith", rows)).toEqual({ rest: "ub.com", url: "https://github.com/" });
    expect(inlineCompletion("GitH", rows)).toEqual({ rest: "ub.com", url: "https://github.com/" });
    const guide = suggest("example.com/", sources, now);
    expect(inlineCompletion("example.com/", guide)).toEqual({ rest: "git-guide", url: "https://example.com/git-guide" });
    expect(inlineCompletion("github.com", rows)).toBeNull();
    expect(inlineCompletion("a git", rows)).toBeNull();
    expect(inlineCompletion("hub", rows)).toBeNull();
  });

  it("compares without the scheme and www", () => {
    expect(bareAddress("https://www.github.com/")).toBe("github.com");
    expect(bareAddress("http://a.com/b/")).toBe("a.com/b/");
  });
});
