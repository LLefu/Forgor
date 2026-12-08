import { describe, expect, it } from "vitest";
import { barMeeting, barState, dayBounds, mergeMeetings, untilText, wasIn } from "./meetings";
import type { CalEvent } from "@/platform/calendar";

const at = (h: number, m = 0) => new Date(2026, 11, 8, h, m).getTime();
const ev = (id: string, start: number, end: number, more: Partial<CalEvent> = {}): CalEvent => ({ id, title: id, start, end, meet: null, link: null, declined: false, ...more });

describe("meeting bar", () => {
  it("today is local midnight to midnight", () => {
    const { from, to } = dayBounds(at(14, 30));
    expect(from).toBe(at(0));
    expect(to).toBe(new Date(2026, 11, 9).getTime());
  });

  it("merges accounts: declined ones out, the same call once, by start", () => {
    const list = mergeMeetings({
      "me@bh.nl": [ev("retro", at(14), at(15)), ev("standup", at(9, 30), at(9, 45), { meet: "https://meet.google.com/abc" }), ev("lunch", at(12), at(13), { declined: true })],
      "me@client.nl": [ev("standup2", at(9, 30), at(9, 45), { meet: "https://meet.google.com/abc" })],
    });
    expect(list.map((m) => m.id)).toEqual(["standup", "retro"]);
    expect(list[0].email).toBe("me@bh.nl");
  });

  it("shows the meeting going on, else the next one; nothing after the last", () => {
    const list = mergeMeetings({ a: [ev("standup", at(9, 30), at(9, 45)), ev("retro", at(14), at(15)), ev("long", at(13), at(16))] });
    expect(barMeeting(list, at(9))).toEqual({ meeting: list[0], now: false });
    expect(barMeeting(list, at(9, 40))?.now).toBe(true);
    // Overlapping: the one that started last.
    expect(barMeeting(list, at(14, 30))?.meeting.id).toBe("retro");
    expect(barMeeting(list, at(16))).toBeNull();
  });

  it("counts down in minutes and hours", () => {
    expect(untilText(10_000)).toBe("in 1 min");
    expect(untilText(12 * 60_000)).toBe("in 12 min");
    expect(untilText(60 * 60_000)).toBe("in 1 h");
    expect(untilText(85 * 60_000 - 1)).toBe("in 1 h 25 min");
  });

  it("red only for a call you're missing; plain for entries without a call and after leaving early", () => {
    const meet = "https://meet.google.com/abc";
    const teams = "https://teams.microsoft.com/l/meetup-join/x";
    const going = (more: Partial<CalEvent>) => ({ meeting: { ...ev("m", at(10), at(11), more), email: "a" }, now: true });
    const o = { inCall: false, joined: [] as { url: string; at: number }[], now: at(10, 5) };
    // In a call: green.
    expect(barState(going({ meet }), { ...o, inCall: true }).live).toBe("call");
    // A Meet call you're not in: red with Join in Forgor's Meet tab.
    expect(barState(going({ meet }), o)).toEqual({ live: "started", join: { url: meet, meet: true } });
    // You were in it and left before the end: plain (Rejoin stays in the list).
    expect(barState(going({ meet }), { ...o, joined: [{ url: meet, at: at(10, 2) }] })).toEqual({ live: null, join: null });
    // The same link earlier in the day (a fixed personal Meet room) doesn't count for this meeting.
    expect(barState(going({ meet }), { ...o, joined: [{ url: meet, at: at(8) }] }).live).toBe("started");
    expect(wasIn({ meet, start: at(10), end: at(11) }, [{ url: meet, at: at(9, 55) }])).toBe(true);
    // No call at all (a focus block, an in-person meeting): plain.
    expect(barState(going({}), o)).toEqual({ live: null, join: null });
    // Teams/Zoom: red with Join (the browser) for the first 10 minutes, then plain.
    expect(barState(going({ call: teams }), o)).toEqual({ live: "started", join: { url: teams, meet: false } });
    expect(barState(going({ call: teams }), { ...o, now: at(10, 10) }).live).toBeNull();
    // Not started yet: plain.
    expect(barState({ ...going({ meet }), now: false }, o).live).toBeNull();
  });
});
