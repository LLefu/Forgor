import { describe, expect, it } from "vitest";
import { barMeeting, barState, dayBounds, dueReminders, mergeMeetings, readRemind, reminderKey, reminderText, untilText, wasIn, type Meeting } from "./meetings";
import type { CalEvent } from "@/platform/calendar";

const at = (h: number, m = 0) => new Date(2026, 11, 8, h, m).getTime();
const ev = (id: string, start: number, end: number, more: Partial<CalEvent> = {}): CalEvent => ({ id, title: id, start, end, meet: null, link: null, declined: false, ...more });

describe("meeting bar", () => {
  it("today is local midnight to midnight", () => {
    const { from, to } = dayBounds(at(14, 30));
    expect(from).toBe(at(0));
    expect(to).toBe(new Date(2026, 11, 9).getTime());
  });

  it("merges accounts: the same call once, by start; declined ones stay, marked", () => {
    const list = mergeMeetings({
      "me@bh.nl": [ev("retro", at(14), at(15)), ev("standup", at(9, 30), at(9, 45), { meet: "https://meet.google.com/abc" }), ev("lunch", at(12), at(13), { declined: true })],
      "me@client.nl": [ev("standup2", at(9, 30), at(9, 45), { meet: "https://meet.google.com/abc" })],
    });
    expect(list.map((m) => [m.id, m.declined])).toEqual([
      ["standup", false],
      ["lunch", true],
      ["retro", false],
    ]);
    expect(list[0].email).toBe("me@bh.nl");
  });

  it("a no in one account declines the meeting unless another said yes; the copy you said yes with is kept", () => {
    const meet = "https://meet.google.com/abc";
    // Declined in one account, accepted in the other: you go (with the other account's copy).
    const going = mergeMeetings({
      "me@bh.nl": [ev("a", at(10), at(11), { meet, declined: true })],
      "me@client.nl": [ev("b", at(10), at(11), { meet, accepted: true })],
    });
    expect(going.map((m) => [m.id, m.email, m.declined])).toEqual([["b", "me@client.nl", false]]);
    // Declined in one, never answered in the other (an invitation to both accounts): declined.
    const no = mergeMeetings({
      "me@client.nl": [ev("b", at(10), at(11), { meet })],
      "me@bh.nl": [ev("a", at(10), at(11), { meet, declined: true })],
    });
    expect(no.map((m) => [m.id, m.declined])).toEqual([["b", true]]);
  });

  it("the bar prefers a meeting you go to; a declined one only when nothing else is left, never red", () => {
    const meet = "https://meet.google.com/abc";
    const list = mergeMeetings({ a: [ev("skip", at(10), at(11), { meet, declined: true }), ev("next", at(10, 30), at(11)), ev("late", at(16), at(17), { declined: true })] });
    // A declined meeting going on, one you go to coming: the coming one.
    expect(barMeeting(list, at(10, 5))).toEqual({ meeting: list.find((m) => m.id === "next"), now: false });
    // Only declined ones left: shown, but plain (no red, no Join on the bar).
    expect(barMeeting(list, at(15))?.meeting.id).toBe("late");
    const skip = list.find((m) => m.id === "skip")!;
    expect(barMeeting([skip], at(10, 5))).toEqual({ meeting: skip, now: true });
    expect(barState({ meeting: skip, now: true }, { inCall: false, joined: [], now: at(10, 5) })).toEqual({ live: null, join: null });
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

describe("reminders", () => {
  const at = new Date(2026, 11, 16, 10, 0).getTime();
  const m = (o: Partial<Meeting> = {}): Meeting => ({ id: "1", title: "Standup", start: at, end: at + 30 * 60_000, meet: "https://meet.google.com/abc-defg-hij", call: null, link: null, declined: false, accepted: true, email: "me@x.nl", ...o });
  const none = new Set<string>();

  it("comes from the chosen time before the start, for a few minutes, once", () => {
    expect(dueReminders([m()], at - 6 * 60_000, 5, none, [])).toEqual([]);
    expect(dueReminders([m()], at - 5 * 60_000, 5, none, [])).toHaveLength(1);
    expect(dueReminders([m()], at - 60_000, 5, none, [])).toHaveLength(1);
    // Missed by more than REMIND_LATE_MS (asleep): not anymore.
    expect(dueReminders([m()], at + 60_000, 5, none, [])).toEqual([]);
    expect(dueReminders([m()], at, 0, none, [])).toHaveLength(1);
    expect(dueReminders([m()], at - 60_000, 5, new Set([reminderKey(m())]), [])).toEqual([]);
    expect(dueReminders([m()], at, "off", none, [])).toEqual([]);
  });

  it("skips declined meetings and a call you're already in", () => {
    expect(dueReminders([m({ declined: true })], at, 0, none, [])).toEqual([]);
    expect(dueReminders([m()], at + 60_000, 0, none, [{ url: m().meet!, at: at - 2 * 60_000 }])).toEqual([]);
    expect(dueReminders([m({ end: at })], at, 0, none, [])).toEqual([]);
  });

  it("says when and which call", () => {
    expect(reminderText(m(), at - 5 * 60_000)).toMatch(/^Starts in 5 min · .+ · Google Meet$/);
    expect(reminderText(m({ meet: null, call: "https://teams.microsoft.com/l/meetup-join/x" }), at)).toMatch(/^Starting now · .+ · Teams$/);
    expect(reminderText(m({ meet: null }), at + 3 * 60_000)).toMatch(/^Started at /);
    expect(readRemind("x")).toBe(1);
    expect(readRemind(10)).toBe(10);
  });
});
