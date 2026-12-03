import { describe, expect, it } from "vitest";
import { titleNeedsYou, toItems } from "./state";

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
