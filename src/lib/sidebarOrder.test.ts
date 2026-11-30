import { describe, expect, it } from "vitest";
import { moveKey, orderKeys } from "./sidebarOrder";

describe("sidebar order", () => {
  const defaults = ["today", "all", "plugin:jira", "plugin:bitbucket", "plugin:mail", "search"];

  it("uses the default order until the user changes it", () => {
    expect(orderKeys(defaults, [])).toEqual(defaults);
  });

  it("keeps the saved order and puts new items at their default place", () => {
    const saved = ["today", "all", "plugin:bitbucket", "plugin:jira", "search"];
    expect(orderKeys(defaults, saved)).toEqual(["today", "all", "plugin:bitbucket", "plugin:mail", "plugin:jira", "search"]);
  });

  it("drops items that are gone (a plugin switched off) and duplicates", () => {
    expect(orderKeys(["today", "all", "search"], ["search", "plugin:old", "today", "search"])).toEqual(["search", "today", "all"]);
  });

  it("moves an item in front of another, or to the end", () => {
    const order = ["today", "all", "plugin:jira", "plugin:mail", "search"];
    expect(moveKey(order, "plugin:mail", "plugin:jira")).toEqual(["today", "all", "plugin:mail", "plugin:jira", "search"]);
    expect(moveKey(order, "today", null)).toEqual(["all", "plugin:jira", "plugin:mail", "search", "today"]);
    expect(moveKey(order, "today", "today")).toEqual(order);
  });
});
