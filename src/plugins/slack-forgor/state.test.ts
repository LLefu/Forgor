import { describe, expect, it } from "vitest";
import { titleNeedsYou } from "./state";

describe("titleNeedsYou", () => {
  it("is Slack's '!' mark (a DM or mention), not '*' (other unreads)", () => {
    expect(titleNeedsYou("! Joachim Peschar (DM) - Bikkelhart - 1 new item - Slack")).toBe(true);
    expect(titleNeedsYou("* Joachim Peschar (DM) - Bikkelhart - Slack")).toBe(false);
    expect(titleNeedsYou("general (Channel) - Bikkelhart - Slack")).toBe(false);
  });
});
