import { describe, expect, it } from "vitest";
import { byDay, matchesDownload, sizeText, statusText } from "./downloads";
import type { Download } from "@/platform/downloads";

const d = (over: Partial<Download>): Download => ({ id: 1, source: "Browser", name: "report.pdf", url: "https://www.example.com/report.pdf", at: 0, state: "done", size: 2_500_000, exists: true, ...over });

describe("downloads", () => {
  it("sizes read like Chrome's", () => {
    expect(sizeText(null)).toBe("");
    expect(sizeText(512)).toBe("512 B");
    expect(sizeText(2_500_000)).toBe("2.5 MB");
    expect(sizeText(123_000_000)).toBe("123 MB");
  });

  it("say their state, then where they came from (a browser download: its site)", () => {
    expect(statusText(d({}))).toBe("2.5 MB · example.com");
    expect(statusText(d({ state: "started", size: null }))).toBe("Downloading… · example.com");
    expect(statusText(d({ state: "failed" }))).toBe("Failed · example.com");
    expect(statusText(d({ exists: false }))).toBe("Deleted · example.com");
    expect(statusText(d({ source: "Slack" }))).toBe("2.5 MB · Slack");
  });

  it("group by day, newest first, and search name, source and address", () => {
    const now = new Date(2026, 11, 10, 15);
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
    const days = byDay([d({ id: 3, at: at(10, 9) }), d({ id: 2, at: at(9, 20) }), d({ id: 1, at: at(7, 8) })], now);
    expect(days.map((x) => [x.label, x.items.map((i) => i.id)])).toEqual([
      ["Today", [3]],
      ["Yesterday", [2]],
      [new Date(2026, 11, 7).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }), [1]],
    ]);
    expect(matchesDownload(d({}), "REPORT")).toBe(true);
    expect(matchesDownload(d({ source: "Gmail" }), "gmail")).toBe(true);
    expect(matchesDownload(d({}), "invoice")).toBe(false);
  });
});
