import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryVault, SqlJsDriver } from "@/platform/memory";
import { setCtx } from "@/data/context";
import { migrate } from "@/data/schema";
import * as meetings from "@/data/meetings";

const state = vi.hoisted(() => ({ idleSec: 0 as number | null, focused: true }));
vi.mock("@/platform/presence", () => ({ presence: async () => ({ ...state }) }));

import { beginWork, listWorkLog, recordWork, setFocusSubject, startWorkLog, workLogSettled } from "./workLog";

const T0 = new Date(2026, 11, 3, 9, 0, 0).getTime();
const day = "2026-12-03";
let stop: () => void;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "clearTimeout", "clearInterval", "Date"] });
  vi.setSystemTime(T0);
  Object.assign(globalThis, { window: new EventTarget(), document: { hasFocus: () => true } });
  const sql = await SqlJsDriver.create();
  setCtx({ sql, vault: new MemoryVault() });
  await migrate(sql);
  state.idleSec = 0;
  state.focused = true;
  setFocusSubject(null);
  stop = startWorkLog();
  await workLogSettled();
});

afterEach(async () => {
  stop();
  await workLogSettled();
  vi.useRealTimers();
});

const wait = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await workLogSettled();
};
const note = (id: string, folderId: string | null = "f1") => ({ source: "forgor", kind: "note", title: `Note ${id}`, ref: `note:${id}`, folderId });

describe("the work log", () => {
  it("logs the tab in front while the user is there, and ends it where the input stopped", async () => {
    setFocusSubject(note("a"));
    await wait(60_000);
    let [e] = await listWorkLog(day);
    expect(e).toMatchObject({ source: "forgor", kind: "note", ref: "note:a", folderId: "f1", attended: true, start: new Date(T0).toISOString() });
    expect(Date.parse(e.end) - T0).toBe(60_000);

    // Away: 11 minutes without input (it notices at the next tick); the entry ends 11 minutes back.
    await wait(11 * 60_000);
    state.idleSec = 11 * 60;
    await wait(15_000);
    [e] = await listWorkLog(day);
    expect(Date.parse(e.end) - T0).toBe(60_000 + 11 * 60_000 + 15_000 - 11 * 60_000);
  });

  it("drops short visits and continues an entry when coming back soon", async () => {
    setFocusSubject(note("a"));
    await wait(30_000);
    setFocusSubject(note("b")); // a glance: 5 seconds
    await wait(5_000);
    setFocusSubject(note("a"));
    await wait(30_000);
    const entries = await listWorkLog(day);
    expect(entries.map((e) => e.ref)).toEqual(["note:a"]);
    expect(Date.parse(entries[0].end) - T0).toBe(60_000); // the last tick (every 15 s)
  });

  it("doesn't stretch an entry over the time the computer slept", async () => {
    setFocusSubject(note("a"));
    await wait(30_000);
    // Asleep for 8 hours with the same tab open: no timers ran, then input again on waking.
    vi.setSystemTime(Date.now() + 8 * 3600_000);
    await wait(15_000);
    await wait(15_000);
    const entries = await listWorkLog(day);
    expect(entries.map((e) => [e.ref, Date.parse(e.start) - T0, Date.parse(e.end) - T0])).toEqual([
      ["note:a", 0, 30_000],
      ["note:a", 8 * 3600_000 + 45_000, 8 * 3600_000 + 60_000],
    ]);
  });

  it("stops while another app is in front", async () => {
    setFocusSubject(note("a"));
    await wait(30_000);
    state.focused = false;
    await wait(60_000);
    const [e] = await listWorkLog(day);
    expect(Date.parse(e.end) - T0).toBe(45_000);
  });

  it("keeps work that runs by itself and plugins' own entries apart", async () => {
    const run = beginWork("code", { kind: "agent", title: "Fix header", ref: "t3:1", attended: false });
    await wait(3 * 60_000);
    run.end();
    await recordWork("my-plugin", { kind: "sync", title: "Synced", start: T0, end: T0 + 1000 });
    await workLogSettled();
    const entries = await listWorkLog(day);
    expect(entries.map((e) => [e.source, e.kind, e.attended, Date.parse(e.end) - Date.parse(e.start)])).toEqual([
      ["code", "agent", false, 3 * 60_000],
      ["my-plugin", "sync", true, 1000],
    ]);
    expect(() => beginWork("x", { kind: "", title: "t" })).toThrow(/kind/);
  });

  it("continues the row of the same run begun again (a reload while the agent kept going)", async () => {
    const first = beginWork("code", { kind: "agent", title: "Fix", ref: "t3:1", start: T0, attended: false });
    await wait(2 * 60_000);
    first.end(); // the page went away
    const again = beginWork("code", { kind: "agent", title: "Fix header", ref: "t3:1", start: T0, attended: false });
    await wait(60_000);
    again.end();
    beginWork("code", { kind: "agent", title: "Next run", ref: "t3:1", start: T0 + 3 * 60_000, attended: false }).end();
    await workLogSettled();
    const entries = await listWorkLog(day);
    expect(entries.map((e) => [e.title, Date.parse(e.end) - Date.parse(e.start)])).toEqual([
      ["Fix header", 3 * 60_000],
      ["Next run", 0],
    ]);
  });

  it("includes recorded meetings, with their folder of now", async () => {
    await meetings.createMeeting({ id: "m1", startedAt: T0 - 3600_000, durationSec: 1800, systemAudio: true });
    const [m] = await listWorkLog(day);
    expect(m).toMatchObject({ kind: "meeting", attended: true, start: new Date(T0 - 3600_000).toISOString(), end: new Date(T0 - 1800_000).toISOString() });
    expect(await listWorkLog("2026-12-04")).toEqual([]);
  });
});
