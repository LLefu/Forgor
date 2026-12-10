import { describe, expect, it } from "vitest";
import { notifyChoicesOf, notifySites, siteNotification } from "./siteNotifications";

describe("site notifications", () => {
  it("only sites with a notification choice are sent to Rust", () => {
    expect(
      notifyChoicesOf({
        "chat.example": { notifications: "allow" },
        "ads.example": { notifications: "block" },
        // Camera choices alone say nothing about notifications.
        "meet.example": {},
        "odd.example": undefined,
      }),
    ).toEqual({ "chat.example": "allow", "ads.example": "block" });
  });

  it("lists allowed sites first, then by name", () => {
    expect(notifySites({ "b.example": { notifications: "block" }, "z.example": { notifications: "allow" }, "a.example": { notifications: "allow" } }).map((s) => s.site)).toEqual(["a.example", "z.example", "b.example"]);
  });

  it("names the site in a notification's text", () => {
    expect(siteNotification("www.chat.example", "Bob", "Lunch?")).toEqual({ title: "Bob", body: "chat.example · Lunch?" });
    // No text: the site alone; no title: the site is the title.
    expect(siteNotification("chat.example", "Bob", "  ")).toEqual({ title: "Bob", body: "chat.example" });
    expect(siteNotification("localhost:3000", "", "Build done")).toEqual({ title: "localhost:3000", body: "localhost:3000 · Build done" });
  });
});
