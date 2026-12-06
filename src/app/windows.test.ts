import { beforeEach, describe, expect, it } from "vitest";
import { MAIN_WINDOW, layoutOfGroup, loadSaved, tidy, useUI, windowOfGroup, type Group } from "./store";
import { groupIds } from "./layout";

function reset() {
  const group: Group = {
    id: "g1",
    tabs: [
      { id: "t1", view: { kind: "overview" } },
      { id: "t2", view: { kind: "all" } },
      { id: "t3", view: { kind: "trash" } },
    ],
    activeTab: "t1",
  };
  useUI.setState({
    groups: [group],
    layout: { kind: "group", id: "g1" },
    windows: [],
    activeGroup: "g1",
    windowGroups: { main: "g1" },
    currentWindow: MAIN_WINDOW,
    panelWindow: MAIN_WINDOW,
    tabs: group.tabs,
    activeTab: "t1",
    view: { kind: "overview" },
    back: [],
    forward: [],
    closedTabs: [],
  });
}
const ui = () => useUI.getState();
const kinds = (windowId: string) =>
  groupIds(windowId === MAIN_WINDOW ? ui().layout : ui().windows.find((w) => w.id === windowId)!.layout).flatMap((id) => ui().groups.find((g) => g.id === id)!.tabs.map((t) => t.view.kind));

describe("windows of their own", () => {
  beforeEach(reset);

  it("a tab moved to a new window leaves the main window and becomes the active one there", () => {
    ui().moveTabToNewWindow("t2");
    expect(ui().windows).toHaveLength(1);
    const win = ui().windows[0].id;
    expect(kinds(MAIN_WINDOW)).toEqual(["overview", "trash"]);
    expect(kinds(win)).toEqual(["all"]);
    expect(windowOfGroup(ui().windows, ui().activeGroup)).toBe(win);
    expect(ui().view).toEqual({ kind: "all" });
    expect(ui().currentWindow).toBe(win);
    // New tabs open in the window worked in last
    ui().setView({ kind: "plugins" });
    expect(kinds(win)).toEqual(["all", "plugins"]);
  });

  it("each window has its own split views; splitting stays in its window", () => {
    ui().moveTabToNewWindow("t2");
    const win = ui().windows[0].id;
    ui().setView({ kind: "plugins" });
    ui().splitTab(ui().activeTab!, ui().activeGroup, "right");
    expect(groupIds(ui().windows[0].layout)).toHaveLength(2);
    expect(groupIds(ui().layout)).toHaveLength(1);
    expect(layoutOfGroup(ui(), ui().activeGroup)).toBe(ui().windows[0].layout);
    expect(windowOfGroup(ui().windows, ui().activeGroup)).toBe(win);
  });

  it("focusing a window brings back its last active split view", () => {
    ui().moveTabToNewWindow("t2");
    const win = ui().windows[0].id;
    const winGroup = ui().activeGroup;
    ui().focusWindow(MAIN_WINDOW);
    expect(ui().activeGroup).toBe("g1");
    expect(ui().currentWindow).toBe(MAIN_WINDOW);
    ui().focusWindow(win);
    expect(ui().activeGroup).toBe(winGroup);
  });

  it("a view open in another window is shown there, not opened twice", () => {
    ui().moveTabToNewWindow("t2");
    ui().focusWindow(MAIN_WINDOW);
    ui().setView({ kind: "all" });
    expect(ui().tabs.filter((t) => t.view.kind === "all")).toHaveLength(1);
    expect(windowOfGroup(ui().windows, ui().activeGroup)).toBe(ui().windows[0].id);
  });

  it("the window closes with its last tab, and the main window becomes active", () => {
    ui().moveTabToNewWindow("t2");
    ui().closeTab("t2");
    expect(ui().windows).toEqual([]);
    expect(ui().activeGroup).toBe("g1");
    expect(ui().currentWindow).toBe(MAIN_WINDOW);
  });

  it("closing a window moves its tabs to the main window", () => {
    ui().moveTabToNewWindow("t2");
    const win = ui().windows[0].id;
    ui().setView({ kind: "plugins" });
    ui().closeWindow(win);
    expect(ui().windows).toEqual([]);
    expect(kinds(MAIN_WINDOW)).toEqual(["overview", "trash", "all", "plugins"]);
    expect(ui().view).toEqual({ kind: "plugins" });
  });

  it("moving a tab back to the main window, and the main window's last tab leaves it empty but open", () => {
    ui().moveTabToNewWindow("t2");
    const win = ui().windows[0].id;
    ui().moveTabToWindow("t1", win);
    ui().moveTabToWindow("t3", win);
    expect(kinds(MAIN_WINDOW)).toEqual([]);
    expect(groupIds(ui().layout)).toHaveLength(1);
    expect(kinds(win)).toEqual(["all", "overview", "trash"]);
    ui().moveTabToWindow("t2", MAIN_WINDOW);
    expect(kinds(MAIN_WINDOW)).toEqual(["all"]);
  });

  it("the right-hand panel opens in the window it was opened from", () => {
    ui().moveTabToNewWindow("t2");
    const win = ui().windows[0].id;
    ui().openTodo("x");
    expect(ui().panelWindow).toBe(win);
    ui().focusWindow(MAIN_WINDOW);
    ui().openFolder("f", { panel: true });
    expect(ui().panelWindow).toBe(MAIN_WINDOW);
    // Its window closing brings it to the main window
    ui().openTodo("x");
    ui().focusWindow(win);
    ui().openTodo("y");
    ui().closeWindow(win);
    expect(ui().panelWindow).toBe(MAIN_WINDOW);
  });

  it("windows are saved with their place on screen; one without tabs isn't restored", () => {
    const saved = loadSaved({
      groups: [
        { id: "a", tabs: [{ id: "x", view: { kind: "overview" } }], activeTab: "x" },
        { id: "b", tabs: [{ id: "y", view: { kind: "all" } }], activeTab: "y" },
        { id: "c", tabs: [], activeTab: null },
      ],
      layout: { kind: "group", id: "a" },
      activeGroup: "b",
      windows: [
        { id: "w1", layout: { kind: "group", id: "b" }, bounds: { x: 1500, y: 40, width: 800, height: 600 } },
        { id: "w2", layout: { kind: "group", id: "c" } },
        { id: "main", layout: { kind: "group", id: "a" } },
        { id: "w3", layout: { kind: "group", id: "b" }, bounds: { x: 0, y: 0, width: 10, height: 10 } },
      ],
    })!;
    expect(saved.windows!.map((w) => w.id)).toEqual(["w1"]);
    expect(saved.windows![0].bounds).toEqual({ x: 1500, y: 40, width: 800, height: 600 });
    expect(saved.activeGroup).toBe("b");
  });

  it("tidy keeps the main window open when only another window has tabs", () => {
    const t = tidy({
      groups: [
        { id: "a", tabs: [], activeTab: null },
        { id: "b", tabs: [{ id: "y", view: { kind: "all" } }], activeTab: "y" },
      ],
      layout: { kind: "group", id: "a" },
      activeGroup: "a",
      windows: [{ id: "w1", layout: { kind: "group", id: "b" } }],
    });
    expect(t.layout).toEqual({ kind: "group", id: "a" });
    expect(t.groups.map((g) => g.id)).toEqual(["a", "b"]);
    expect(t.windows).toHaveLength(1);
  });
});
