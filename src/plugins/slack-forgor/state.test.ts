import { describe, expect, it } from "vitest";
import { settleNotifications, titleNeedsYou, toItems, type OpenNotification } from "./state";

describe("titleNeedsYou", () => {
  it("is Slack's '!' mark (a DM or mention), not '*' (other unreads)", () => {
    expect(titleNeedsYou("! Joachim Peschar (DM) - Bikkelhart - 1 new item - Slack")).toBe(true);
    expect(titleNeedsYou("* Joachim Peschar (DM) - Bikkelhart - Slack")).toBe(false);
    expect(titleNeedsYou("general (Channel) - Bikkelhart - Slack")).toBe(false);
  });
});

describe("toItems", () => {
  const dm = { team: "T1", teamName: "Bikkelhart", channel: "D2", kind: "dm" as const, name: "Joachim Peschar", mentions: 0, latest: Date.UTC(2026, 11, 3, 9) };
  it("makes a conversation waiting for me an item that points at it in Slack", () => {
    const [item] = toItems([dm], false);
    expect(item).toMatchObject({ id: "T1:D2", title: "Joachim Peschar", key: null, status: "Unread message", needsMe: true, updatedAt: "2026-12-03T09:00:00.000Z", url: "https://app.slack.com/client/T1/D2" });
  });
  it("says how many mentions, names thread mentions, and shows the workspace only when there are several", () => {
    const items = toItems([{ ...dm, channel: "C3", kind: "channel", name: "#general", mentions: 2, latest: 0 }, { ...dm, channel: "threads", kind: "threads", name: "Threads", mentions: 1, latest: 0 }], true);
    expect(items.map((i) => [i.title, i.status, i.key, i.updatedAt])).toEqual([
      ["#general", "2 mentions", "Bikkelhart", null],
      ["Mentions in threads", "1 mention", "Bikkelhart", null],
    ]);
  });
});

describe("settleNotifications", () => {
  const at = Date.UTC(2026, 11, 3, 10);
  const n = (over: Partial<OpenNotification> = {}): OpenNotification => ({ entry: "e1", id: "1", at, conv: null, hint: "", ...over });
  const u = (channel: string, latest = at) => ({ team: "T1", channel, latest });

  it("matches a notification to the conversation with the newest message since it", () => {
    const r = settleNotifications([n()], [u("C1", at - 3_600_000), u("D2", at - 500), u("C3", at - 200_000)], at + 2_000);
    expect(r.matched.map((x) => x.conv)).toEqual(["T1:D2"]);
    expect(r.read).toEqual([]);
  });
  it("prefers the conversation Slack named, and falls back to threads", () => {
    expect(settleNotifications([n({ hint: "C1" })], [u("C1", 0), u("D2")], at + 2_000).matched[0].conv).toBe("T1:C1");
    expect(settleNotifications([n()], [u("C1", at - 3_600_000), u("threads", 0)], at + 2_000).matched[0].conv).toBe("T1:threads");
  });
  it("waits a moment before matching (the counts may not have the message yet)", () => {
    const r = settleNotifications([n()], [u("D2")], at + 200);
    expect(r.matched).toEqual([]);
    expect(r.open).toHaveLength(1);
  });
  it("drops a matched notification once its conversation is read, however it was read", () => {
    const open = [n({ conv: "T1:D2" }), n({ entry: "e2", conv: "T1:C3" })];
    const r = settleNotifications(open, [u("C3")], at + 60_000);
    expect(r.read.map((x) => x.entry)).toEqual(["e1"]);
    expect(r.open.map((x) => x.entry)).toEqual(["e2"]);
  });
  it("drops unmatched ones when nothing is unread any more, after a grace period", () => {
    expect(settleNotifications([n()], [], at + 3_000).read).toEqual([]);
    expect(settleNotifications([n()], [], at + 20_000).read.map((x) => x.entry)).toEqual(["e1"]);
  });
});
