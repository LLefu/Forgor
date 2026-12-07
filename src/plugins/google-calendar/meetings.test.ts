import { describe, expect, it } from "vitest";
import { barMeeting, dayBounds, mergeMeetings, untilText } from "./meetings";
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
});
