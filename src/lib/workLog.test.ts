import { describe, expect, it } from "vitest";
import { cleanWorkInput, folderForName, folderForPath, formatMinutes, minutesPerFolder, periodBounds, totalsBySubject, workBlocks, type WorkEntry } from "./workLog";

const at = (hm: string) => new Date(`2026-12-03T${hm}:00`).toISOString();
let n = 0;
const entry = (from: string, to: string, folderId: string | null, title: string, extra: Partial<WorkEntry> = {}): WorkEntry => ({
  id: String(n++),
  source: "forgor",
  kind: "note",
  title,
  ref: `note:${title}`,
  folderId,
  start: at(from),
  end: at(to),
  attended: true,
  detail: null,
  ...extra,
});

describe("cleanWorkInput", () => {
  const now = Date.parse(at("12:00"));
  it("tidies text, fills defaults and keeps a moment", () => {
    const e = cleanWorkInput({ kind: " agent ", title: "  Fix   header ", start: at("10:00") }, now);
    expect(e).toMatchObject({ kind: "agent", title: "Fix header", ref: null, folderId: null, attended: true, detail: null });
    expect(e.end).toBe(e.start);
  });
  it("says what's wrong", () => {
    expect(() => cleanWorkInput({ kind: "x", title: "" }, now)).toThrow(/title/);
    expect(() => cleanWorkInput({ kind: "x", title: "t", start: at("10:00"), end: at("09:00") }, now)).toThrow(/before/);
    expect(() => cleanWorkInput({ kind: "x", title: "t", start: at("11:00"), end: at("13:00") }, now)).toThrow(/future/);
    expect(() => cleanWorkInput({ kind: "x", title: "t", start: "yesterday" }, now)).toThrow(/valid time/);
    expect(() => cleanWorkInput({ kind: "x", title: "t", detail: { a: { b: 1 } as never } }, now)).toThrow(/detail "a"/);
    expect(() => cleanWorkInput({ kind: "x", title: "t", start: now - 25 * 3600_000, end: now }, now)).toThrow(/24 hours/);
  });
  it("caps long text", () => {
    expect(cleanWorkInput({ kind: "k".repeat(99), title: "t".repeat(999), detail: { note: "n".repeat(999) } }, now)).toMatchObject({
      kind: "k".repeat(40),
      title: "t".repeat(200),
      detail: { note: "n".repeat(500) },
    });
  });
});

describe("periodBounds", () => {
  it("reads days as whole local days", () => {
    const b = periodBounds("2026-12-03");
    expect(new Date(b.from).getHours()).toBe(0);
    expect(Date.parse(b.to) - Date.parse(b.from)).toBe(24 * 3600_000 - 1);
    expect(periodBounds("2026-12-01", "2026-12-05").to > periodBounds("2026-12-05").from).toBe(true);
  });
});

describe("workBlocks", () => {
  it("joins one folder's entries and never puts time without a folder in a folder's block", () => {
    const blocks = workBlocks([
      entry("09:00", "09:40", "lucanet", "NZP-41"),
      entry("09:40", "09:42", null, "Slack", { source: "slack-forgor", kind: "main", ref: null }),
      entry("09:42", "10:10", "lucanet", "PR 12"),
      entry("10:10", "10:20", "lucanet", "NZP-41"),
      entry("10:30", "11:00", "lucanet", "NZP-41"), // after a 10 min gap: a new block
      entry("11:00", "11:45", "flynth", "Hubspot"),
      entry("11:00", "11:30", "flynth", "Agent", { attended: false }), // ran by itself: not in blocks
    ]);
    expect(blocks.map((b) => [b.folderId, b.start, b.end, Math.round(b.minutes)])).toEqual([
      ["lucanet", at("09:00"), at("09:40"), 40],
      [null, at("09:40"), at("09:42"), 2],
      ["lucanet", at("09:42"), at("10:20"), 38],
      ["lucanet", at("10:30"), at("11:00"), 30],
      ["flynth", at("11:00"), at("11:45"), 45],
    ]);
    expect(blocks[2].subjects.map((s) => [s.title, Math.round(s.minutes)])).toEqual([
      ["PR 12", 28],
      ["NZP-41", 10],
    ]);
  });
  it("never puts a short visit with a folder of its own into another block", () => {
    const blocks = workBlocks([
      entry("23:00", "23:01", null, "Work log"),
      entry("23:01", "23:02", "lucanet", "LCN-27"),
      entry("23:02", "23:03", null, "Work log"),
      entry("09:00", "09:30", "a", "x"),
      entry("09:30", "09:31", "b", "y"),
      entry("09:31", "09:50", "a", "z"),
    ]);
    expect(blocks.map((b) => b.folderId)).toEqual(["a", "b", "a", null, "lucanet", null]);
  });
  it("adds up a subject's visits under its latest title", () => {
    const [b] = workBlocks([entry("09:00", "09:10", "a", "x", { ref: "jira:A-1", title: "A-1" }), entry("09:12", "09:20", "a", "x", { ref: "jira:A-1", title: "A-1 Fix header" })]);
    expect(b.subjects).toEqual([expect.objectContaining({ title: "A-1 Fix header", minutes: 18 })]);
  });
});

describe("minutesPerFolder / formatMinutes", () => {
  it("counts attended time per folder, most first", () => {
    expect(minutesPerFolder([entry("09:00", "09:30", "a", "x"), entry("10:00", "11:00", "b", "y"), entry("10:00", "12:00", "a", "z", { attended: false })])).toEqual([
      { folderId: "b", minutes: 60 },
      { folderId: "a", minutes: 30 },
    ]);
  });
  it("reads as hours and minutes", () => {
    expect([formatMinutes(0.4), formatMinutes(25), formatMinutes(65), formatMinutes(600)]).toEqual(["<1m", "25m", "1h 05m", "10h 00m"]);
  });
});

describe("folderForName", () => {
  const folders = [
    { id: "1", path: "Klanten/Lucanet" },
    { id: "2", path: "Klanten/Acme" },
    { id: "3", path: "Klanten/Acme Shop" },
    { id: "4", path: "AB" },
  ];
  it("finds the folder named in a repository name, the longest name winning", () => {
    expect(folderForName("lucanet-website", folders)?.id).toBe("1");
    expect(folderForName("acme-shop-theme", folders)?.id).toBe("3");
    expect(folderForName("acme-theme", folders)?.id).toBe("2");
    expect(folderForName("abc", folders)).toBeNull();
    expect(folderForName("", folders)).toBeNull();
  });
  it("finds the folder named in a meeting's title (the Meet tab, 2.1.1)", () => {
    expect(folderForName("Lucanet - Weekly check-in", folders)?.id).toBe("1");
    expect(folderForName("Daily Techniek", folders)).toBeNull();
  });
});

describe("folderForPath", () => {
  const links = { lucanet: ["/Users/me/Projects/lucanet-website"], other: ["/Users/me/Projects/lucanet"] };
  it("matches the linked project's path, or a path inside it, never a sibling with the same start", () => {
    expect(folderForPath("/Users/me/Projects/lucanet-website", links)).toBe("lucanet");
    expect(folderForPath("/Users/me/Projects/lucanet-website/", links)).toBe("lucanet");
    expect(folderForPath("/Users/me/Projects/lucanet-website/src", links)).toBe("lucanet");
    expect(folderForPath("/Users/me/Projects/lucanet", links)).toBe("other");
    expect(folderForPath("/Users/me/Projects/flynth", links)).toBeNull();
    expect(folderForPath("", links)).toBeNull();
  });
});

describe("totalsBySubject", () => {
  it("one line per thing, summed over every visit, most first; own time and what ran by itself apart", () => {
    const entries = [
      entry("09:00", "09:10", "a", "Plan"),
      entry("09:10", "09:40", null, "Exact", { kind: "page", ref: "page:exact" }),
      entry("10:00", "10:15", "a", "Plan"),
      entry("09:00", "09:20", null, "Workflow ideas", { source: "code", kind: "agent", ref: null, attended: false }),
      entry("09:30", "09:35", "b", "Workflow ideas", { source: "code", kind: "agent", ref: null, attended: false }),
    ];
    const own = totalsBySubject(entries, true);
    expect(own.map((t) => [t.title, t.minutes, t.count])).toEqual([
      ["Exact", 30, 1],
      ["Plan", 25, 2],
    ]);
    const ran = totalsBySubject(entries, false);
    expect(ran).toHaveLength(1);
    expect(ran[0]).toMatchObject({ title: "Workflow ideas", minutes: 25, count: 2, folderId: "b" });
  });
});
