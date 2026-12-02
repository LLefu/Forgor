import { describe, expect, it } from "vitest";
import type { HistoryEntry } from "@/app/notifications";
import { capHistory } from "@/app/notifications";
import { groupBySource, resolveTarget, toRows, type TargetHost } from "./group";

const pagesOnly: TargetHost = { hasPanel: () => false, hasPage: (n) => n === "issue" || n === "pr" || n === "overview" };
const host = () => pagesOnly;

let n = 0;
function entry(source: string, open: HistoryEntry["open"], extra: Partial<HistoryEntry> = {}): HistoryEntry {
  n++;
  return { id: `e${n}`, source, kind: "k", title: `t${n}`, body: "", at: `2026-12-01T10:${String(60 - n).padStart(2, "0")}:00Z`, open, read: false, ...extra };
}

describe("notification targets", () => {
  it("reads a ticket panel from before 1.5 as the page it is now", () => {
    expect(resolveTarget({ page: "overview", panel: "issue", panelParam: "WEB-12" }, pagesOnly)).toEqual({ page: "issue", pageParam: "WEB-12" });
  });
  it("keeps a panel the plugin still has, and a page", () => {
    const withPanel: TargetHost = { hasPanel: (p) => p === "info", hasPage: () => true };
    expect(resolveTarget({ panel: "info", panelParam: "x" }, withPanel)).toEqual({ panel: "info", panelParam: "x" });
    expect(resolveTarget({ page: "overview" }, pagesOnly)).toEqual({ page: "overview" });
    expect(resolveTarget(undefined, pagesOnly)).toBeNull();
    expect(resolveTarget({ panel: "gone" }, pagesOnly)).toBeNull();
  });
});

describe("grouping", () => {
  it("merges notifications about the same thing within a source, old and new targets alike", () => {
    const list = [
      entry("jira", { page: "issue", pageParam: "WEB-12" }),
      entry("bitbucket", { page: "pr", pageParam: "w/r/1" }),
      entry("jira", { page: "overview", panel: "issue", panelParam: "WEB-12" }, { read: true }),
      entry("jira", { page: "issue", pageParam: "CL-7" }),
      entry("jira", undefined),
      entry("jira", undefined),
    ];
    const groups = groupBySource(list, host);
    expect(groups.map((g) => g.source)).toEqual(["jira", "bitbucket"]);
    const jira = groups[0];
    expect(jira.rows.map((r) => r.entries.length)).toEqual([2, 1, 1, 1]);
    expect(jira.rows[0].unread).toBe(1);
    expect(jira.unread).toBe(4);
    expect(jira.rows[0].entries[0]).toBe(list[0]); // the newest is shown
  });

  it("the Latest list doesn't merge", () => {
    const list = [entry("jira", { page: "issue", pageParam: "A-1" }), entry("jira", { page: "issue", pageParam: "A-1" })];
    expect(toRows(list, host, false)).toHaveLength(2);
  });

  it("the history keeps the newest 50 per source", () => {
    const list = [...Array.from({ length: 60 }, () => entry("noisy", undefined)), entry("jira", undefined)];
    const kept = capHistory(list);
    expect(kept.filter((e) => e.source === "noisy")).toHaveLength(50);
    expect(kept.filter((e) => e.source === "jira")).toHaveLength(1);
    expect(kept[0]).toBe(list[0]);
  });
});
