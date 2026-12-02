import { beforeEach, describe, expect, it } from "vitest";
import { activeGroupTabs, loadSaved, tidy, useUI, type Group } from "./store";
import { groupIds, type Layout } from "./layout";

function reset() {
  const group: Group = { id: "g1", tabs: [{ id: "t1", view: { kind: "today" } }], activeTab: "t1" };
  useUI.setState({ groups: [group], layout: { kind: "group", id: "g1" }, activeGroup: "g1", tabs: group.tabs, activeTab: "t1", view: { kind: "today" }, back: [], forward: [], closedTabs: [] });
}
const ui = () => useUI.getState();
const titles = (groupId: string) => ui().groups.find((g) => g.id === groupId)!.tabs.map((t) => (t.view.kind === "note" ? t.view.id : t.view.kind));

describe("tabs in split views", () => {
  beforeEach(reset);

  it("every page gets its own tab; opening an open one shows it", () => {
    ui().setView({ kind: "all" });
    ui().setView({ kind: "search" });
    expect(titles("g1")).toEqual(["today", "all", "search"]);
    ui().setView({ kind: "today" });
    expect(ui().tabs).toHaveLength(3);
    expect(ui().view).toEqual({ kind: "today" });
  });

  it("new tabs open in the split view last focused; one already open is shown where it is", () => {
    ui().setView({ kind: "note", id: "a" });
    ui().setView({ kind: "note", id: "b" });
    const b = ui().tabs.find((t) => t.view.kind === "note" && t.view.id === "b")!;
    ui().splitTab(b.id, "g1", "right");
    const right = ui().activeGroup;
    expect(right).not.toBe("g1");
    expect(groupIds(ui().layout)).toEqual(["g1", right]);

    ui().setView({ kind: "note", id: "c" });
    expect(titles(right)).toEqual(["b", "c"]);
    ui().focusGroup("g1");
    ui().setView({ kind: "all" });
    expect(titles("g1")).toEqual(["today", "a", "all"]);

    // "c" is open on the right: opening it from the left split shows it there
    ui().setView({ kind: "note", id: "c" });
    expect(ui().activeGroup).toBe(right);
    expect(ui().view).toEqual({ kind: "note", id: "c" });
    expect(activeGroupTabs().map((t) => t.view)).toEqual([
      { kind: "note", id: "b" },
      { kind: "note", id: "c" },
    ]);
  });

  it("a split view closes with its last tab, and focus moves to its neighbour", () => {
    ui().setView({ kind: "note", id: "a" });
    const a = ui().activeTab!;
    ui().splitTab(a, "g1", "bottom");
    expect(ui().groups).toHaveLength(2);
    ui().closeTab(a);
    expect(ui().groups).toHaveLength(1);
    expect(ui().layout).toEqual({ kind: "group", id: "g1" });
    expect(ui().activeGroup).toBe("g1");
    expect(ui().view).toEqual({ kind: "today" });
  });

  it("moving a tab to another split view's bar, and the last tab of the only view leaves nothing open", () => {
    ui().setView({ kind: "note", id: "a" });
    ui().setView({ kind: "note", id: "b" });
    const [, a, b] = ui().tabs;
    ui().splitTab(b.id, "g1", "right");
    const right = ui().activeGroup;
    ui().moveTab(a.id, 0, right);
    expect(titles(right)).toEqual(["a", "b"]);
    expect(ui().view).toEqual({ kind: "note", id: "a" });
    ui().closeAllTabs(right);
    expect(ui().groups).toHaveLength(1);
    ui().closeAllTabs();
    expect(ui().view).toBeNull();
    expect(ui().groups).toHaveLength(1);
    ui().setView({ kind: "today" });
    expect(ui().tabs).toHaveLength(1);
  });

  it("can't split a view's only tab off itself", () => {
    ui().splitTab("t1", "g1", "right");
    expect(ui().groups).toHaveLength(1);
  });
});

describe("saved tabs", () => {
  it("reads the old single row of tabs (up to 1.4) into one split view", () => {
    const saved = loadSaved({ tabs: [{ id: "a", view: { kind: "today" } }, { id: "b", view: { kind: "inbox" } }, { id: "c", view: { kind: "calendar" } }], activeTab: "b" })!;
    expect(saved.groups).toHaveLength(1);
    expect(saved.groups[0].tabs.map((t) => t.view)).toEqual([{ kind: "today" }, { kind: "all" }]);
    expect(saved.groups[0].activeTab).toBe("b");
    expect(saved.layout).toEqual({ kind: "group", id: saved.groups[0].id });
  });

  it("tidies a saved layout: empty or unknown groups go, a tab open twice stays once", () => {
    const layout: Layout = { kind: "split", id: "s", dir: "row", sizes: [1, 1, 1], children: [{ kind: "group", id: "a" }, { kind: "group", id: "b" }, { kind: "group", id: "ghost" }] };
    const groups: Group[] = [
      { id: "a", tabs: [{ id: "t", view: { kind: "today" } }], activeTab: "t" },
      { id: "b", tabs: [{ id: "t", view: { kind: "today" } }], activeTab: "t" },
    ];
    const out = tidy({ groups, layout, activeGroup: "b" });
    expect(out.layout).toEqual({ kind: "group", id: "a" });
    expect(out.activeGroup).toBe("a");
    expect(loadSaved({ groups: "x" })).toBeNull();
  });
});
