import { beforeEach, describe, expect, it } from "vitest";
import { activeGroupTabs, loadSaved, tidy, useUI, type Group } from "./store";
import { groupIds, type Layout } from "./layout";

function reset() {
  const group: Group = { id: "g1", tabs: [{ id: "t1", view: { kind: "overview" } }], activeTab: "t1" };
  useUI.setState({ groups: [group], layout: { kind: "group", id: "g1" }, activeGroup: "g1", tabs: group.tabs, activeTab: "t1", view: { kind: "overview" }, back: [], forward: [], closedTabs: [], pins: [] });
}
const ui = () => useUI.getState();
const titles = (groupId: string) => ui().groups.find((g) => g.id === groupId)!.tabs.map((t) => (t.view.kind === "note" ? t.view.id : t.view.kind));

describe("tabs in split views", () => {
  beforeEach(reset);

  it("a page opened in a tab replaces it, and its back arrow returns", () => {
    const overview = { kind: "plugin", plugin: "jira", page: "overview" } as const;
    const board = { kind: "plugin", plugin: "jira", page: "board", param: "f1" } as const;
    const ticket = { kind: "plugin", plugin: "jira", page: "issue", param: "WEB-1" } as const;
    ui().setView(overview);
    ui().openInTab(board);
    ui().openInTab(ticket);
    expect(ui().tabs).toHaveLength(2);
    expect(ui().view).toEqual(ticket);
    expect(ui().tabs[1].back).toEqual([overview, board]);
    ui().tabBack(ticket);
    expect(ui().view).toEqual(board);
    ui().tabBack(board);
    expect(ui().view).toEqual(overview);
    expect(ui().tabs[1].back).toBeUndefined();
    // Nothing to go back to: the fallback, or nothing
    ui().tabBack(overview);
    expect(ui().view).toEqual(overview);
    ui().openInTab(board);
    ui().setView({ kind: "all" });
    // A view open in another tab is shown there instead
    ui().openInTab(board);
    expect(ui().view).toEqual(board);
    expect(ui().tabs).toHaveLength(3);
  });

  it("going back to a view that was opened elsewhere meanwhile closes that other tab", () => {
    const overview = { kind: "plugin", plugin: "jira", page: "overview" } as const;
    const ticket = { kind: "plugin", plugin: "jira", page: "issue", param: "WEB-1" } as const;
    ui().setView(overview);
    ui().openInTab(ticket);
    ui().setView(overview);
    expect(ui().tabs).toHaveLength(3);
    ui().tabBack(ticket);
    expect(ui().tabs.map((t) => t.view)).toEqual([{ kind: "overview" }, overview]);
  });

  it("remembers a tab's back views across restarts", () => {
    const saved = loadSaved({
      groups: [{ id: "g", tabs: [{ id: "a", view: { kind: "plugin", plugin: "jira", page: "issue", param: "X-1" }, back: [{ kind: "plugin", plugin: "jira", page: "overview" }, { kind: "calendar" }, 7] }], activeTab: "a" }],
      layout: { kind: "group", id: "g" },
      activeGroup: "g",
    })!;
    expect(saved.groups[0].tabs[0].back).toEqual([{ kind: "plugin", plugin: "jira", page: "overview" }]);
  });

  it("every page gets its own tab; opening an open one shows it", () => {
    ui().setView({ kind: "all" });
    ui().setView({ kind: "plugins" });
    expect(titles("g1")).toEqual(["overview", "all", "plugins"]);
    ui().setView({ kind: "overview" });
    expect(ui().tabs).toHaveLength(3);
    expect(ui().view).toEqual({ kind: "overview" });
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
    // Forgor's own pages are one tab group: Todos joins the Overview, before the notes.
    expect(titles("g1")).toEqual(["overview", "all", "a"]);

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
    expect(ui().view).toEqual({ kind: "overview" });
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
    ui().setView({ kind: "overview" });
    expect(ui().tabs).toHaveLength(1);
  });

  it("can't split a view's only tab off itself", () => {
    ui().splitTab("t1", "g1", "right");
    expect(ui().groups).toHaveLength(1);
  });
});

describe("preview tabs", () => {
  beforeEach(reset);
  const note = (id: string) => ({ kind: "note" as const, id });
  const previews = () => ui().tabs.filter((t) => t.preview).map((t) => (t.view.kind === "note" ? t.view.id : t.view.kind));

  it("a one-click open replaces the split view's preview tab, in place", () => {
    ui().setView(note("a"), { preview: true });
    ui().setView({ kind: "all" });
    ui().focusGroup("g1");
    ui().setView(note("b"), { preview: true });
    // In place: "a" was the preview tab (the notes group comes after Forgor's own pages).
    expect(titles("g1")).toEqual(["overview", "all", "b"]);
    expect(previews()).toEqual(["b"]);
    expect(ui().view).toEqual(note("b"));
    // going back shows "a" again: as the preview now
    ui().goBack();
    expect(ui().view).toEqual({ kind: "all" });
  });

  it("double-click (pinTab), editing (pinView), an open without preview or a drag keeps it", () => {
    ui().setView(note("a"), { preview: true });
    ui().pinView(note("a"));
    ui().setView(note("b"), { preview: true });
    expect(titles("g1")).toEqual(["overview", "a", "b"]);

    ui().pinTab(ui().tabs.find((t) => t.preview)!.id);
    expect(previews()).toEqual([]);

    ui().setView(note("c"), { preview: true });
    ui().setView(note("c")); // e.g. a middle click on what's already shown
    expect(previews()).toEqual([]);

    ui().setView(note("d"), { preview: true });
    const d = ui().tabs.find((t) => t.preview)!;
    ui().moveTab(d.id, 0);
    expect(previews()).toEqual([]);
  });

  it("opening an open tab as a preview doesn't turn it into one, and each split view has its own", () => {
    ui().setView(note("a"));
    ui().setView(note("a"), { preview: true });
    expect(previews()).toEqual([]);
    ui().setView(note("b"), { preview: true });
    const b = ui().tabs.find((t) => t.preview)!;
    ui().splitTab(b.id, "g1", "right"); // dragged: kept
    ui().setView(note("c"), { preview: true });
    ui().focusGroup("g1");
    ui().setView(note("d"), { preview: true });
    expect(previews().sort()).toEqual(["c", "d"]);
  });

  it("off in settings: every open gets its own tab", () => {
    useUI.setState({ settings: { ...ui().settings, previewTabs: false } });
    ui().setView(note("a"), { preview: true });
    ui().setView(note("b"), { preview: true });
    expect(titles("g1")).toEqual(["overview", "a", "b"]);
    expect(previews()).toEqual([]);
    useUI.setState({ settings: { ...ui().settings, previewTabs: true } });
  });

  it("saved tabs keep their preview, one per split view", () => {
    const saved = loadSaved({
      groups: [
        {
          id: "g",
          tabs: [
            { id: "1", view: note("a"), preview: true },
            { id: "2", view: note("b"), preview: true },
          ],
          activeTab: "1",
        },
      ],
      layout: { kind: "group", id: "g" },
      activeGroup: "g",
    })!;
    expect(saved.groups[0].tabs.map((t) => !!t.preview)).toEqual([true, false]);
  });
});

describe("saved tabs", () => {
  it("reads the old single row of tabs (up to 1.4) into one split view", () => {
    const saved = loadSaved({ tabs: [{ id: "a", view: { kind: "overview" } }, { id: "b", view: { kind: "inbox" } }, { id: "c", view: { kind: "calendar" } }], activeTab: "b" })!;
    expect(saved.groups).toHaveLength(1);
    expect(saved.groups[0].tabs.map((t) => t.view)).toEqual([{ kind: "overview" }, { kind: "all" }]);
    expect(saved.groups[0].activeTab).toBe("b");
    expect(saved.layout).toEqual({ kind: "group", id: saved.groups[0].id });
  });

  it("tidies a saved layout: empty or unknown groups go, a tab open twice stays once", () => {
    const layout: Layout = { kind: "split", id: "s", dir: "row", sizes: [1, 1, 1], children: [{ kind: "group", id: "a" }, { kind: "group", id: "b" }, { kind: "group", id: "ghost" }] };
    const groups: Group[] = [
      { id: "a", tabs: [{ id: "t", view: { kind: "overview" } }], activeTab: "t" },
      { id: "b", tabs: [{ id: "t", view: { kind: "overview" } }], activeTab: "t" },
    ];
    const out = tidy({ groups, layout, activeGroup: "b" });
    expect(out.layout).toEqual({ kind: "group", id: "a" });
    expect(out.activeGroup).toBe("a");
    expect(loadSaved({ groups: "x" })).toBeNull();
  });
});

describe("pinned tabs", () => {
  beforeEach(reset);
  const jira = { kind: "plugin", plugin: "jira", page: "overview" } as const;

  it("go first, outside every group; unpinned, a tab stays where it is (right after the pinned ones, like Chrome)", () => {
    ui().setView({ kind: "all" });
    ui().setView(jira);
    const jiraTab = ui().tabs.find((t) => t.view.kind === "plugin")!.id;
    ui().setTabPinned(jiraTab, true);
    expect(titles("g1")).toEqual(["plugin", "overview", "all"]);
    expect(ui().tabs[0].pinned).toBe(true);
    ui().setTabPinned(jiraTab, false);
    expect(ui().tabs.find((t) => t.id === jiraTab)!.pinned).toBeUndefined();
    expect(titles("g1")).toEqual(["plugin", "overview", "all"]);
    expect(ui().tabs[0].bundle).toBe("auto:plugin:jira");
  });

  it("stay when other tabs close, and after a restart", () => {
    ui().setView({ kind: "all" });
    ui().setView(jira);
    const jiraTab = ui().tabs.find((t) => t.view.kind === "plugin")!.id;
    ui().setTabPinned(jiraTab, true);
    ui().closeOtherTabs("t1");
    expect(titles("g1")).toEqual(["plugin", "overview"]);
    const saved = loadSaved(JSON.parse(JSON.stringify({ groups: ui().groups, layout: ui().layout, activeGroup: ui().activeGroup })))!;
    expect(saved.groups[0].tabs[0].pinned).toBe(true);
  });

  it("closed, come back pinned, in the order they were pinned, never as a preview; unpinned, forgotten", () => {
    const slack = { kind: "plugin", plugin: "slack-forgor", page: "main" } as const;
    ui().setView(jira);
    ui().setView(slack);
    const id = (v: { plugin: string }) => ui().tabs.find((t) => t.view.kind === "plugin" && t.view.plugin === v.plugin)!.id;
    ui().setTabPinned(id(jira), true);
    ui().setTabPinned(id(slack), true);
    ui().closeTab(id(jira));
    ui().closeTab(id(slack));
    expect(ui().pins.map((p) => (p.view as { plugin: string }).plugin)).toEqual(["jira", "slack-forgor"]);
    ui().setView(slack);
    ui().setView(jira, { preview: true });
    expect(ui().tabs.slice(0, 2).map((t) => [(t.view as { plugin: string }).plugin, t.pinned, t.preview])).toEqual([
      ["jira", true, undefined],
      ["slack-forgor", true, undefined],
    ]);
    ui().setTabPinned(id(jira), false);
    ui().closeTab(id(jira));
    ui().setView(jira);
    expect(ui().tabs.find((t) => t.id === id(jira))!.pinned).toBeUndefined();
  });

  it("closed, comes back between the same pinned neighbours (also after a drag, and for tabs pinned before pins were remembered)", () => {
    const page = (plugin: string) => ({ kind: "plugin", plugin, page: "main" }) as const;
    for (const p of ["a", "b", "c", "d"]) ui().setView(page(p));
    const id = (p: string) => ui().tabs.find((t) => t.view.kind === "plugin" && t.view.plugin === p)!.id;
    const order = () => ui().groups[0].tabs.filter((t) => t.pinned).map((t) => (t.view as { plugin: string }).plugin);
    for (const p of ["a", "b", "c"]) ui().setTabPinned(id(p), true);
    expect(order()).toEqual(["a", "b", "c"]);
    ui().closeTab(id("b"));
    ui().setView(page("b"));
    expect(order()).toEqual(["a", "b", "c"]);
    // Dragged: c first. Closing a keeps the new order.
    ui().moveTab(id("c"), 0);
    expect(order()).toEqual(["c", "a", "b"]);
    ui().closeTab(id("a"));
    ui().setView(page("a"));
    expect(order()).toEqual(["c", "a", "b"]);
    // d pinned with the first version: no pin remembered for it.
    ui().setTabPinned(id("d"), true);
    useUI.setState({ pins: ui().pins.filter((p) => (p.view as { plugin: string }).plugin !== "d") });
    expect(order()).toEqual(["c", "a", "b", "d"]);
    ui().closeTab(id("b"));
    ui().setView(page("b"));
    expect(order()).toEqual(["c", "a", "b", "d"]);
    ui().closeTab(id("d"));
    ui().setView(page("d"));
    expect(order()).toEqual(["c", "a", "b", "d"]);
  });

  it("unpinned, goes back into the group it came from (at its end) while that's open, else its kind's group", () => {
    const exact = { kind: "plugin", plugin: "exact", page: "main" } as const;
    const slack = { kind: "plugin", plugin: "slack-forgor", page: "main" } as const;
    ui().setView(exact);
    ui().setView(slack);
    ui().setView({ kind: "all" });
    const id = (v: { plugin: string }) => ui().tabs.find((t) => t.view.kind === "plugin" && t.view.plugin === v.plugin)!.id;
    const bundle = (tabId: string) => ui().tabs.find((t) => t.id === tabId)!.bundle;
    // Slack dragged into Exact's group (it takes that group's id).
    const exactGroup = bundle(id(exact))!;
    ui().moveTabs([id(slack)], 1, "g1", { bundle: exactGroup });
    expect(bundle(id(slack))).toBe(exactGroup);
    ui().setTabPinned(id(slack), true);
    ui().setTabPinned(id(slack), false);
    expect(bundle(id(slack))).toBe(exactGroup);
    const ids = ui().groups[0].tabs.map((t) => t.id);
    expect(ids.indexOf(id(slack))).toBe(ids.indexOf(id(exact)) + 1);
    // The group closed meanwhile: its kind's own group.
    ui().setTabPinned(id(slack), true);
    ui().closeTab(id(exact));
    ui().setTabPinned(id(slack), false);
    expect(bundle(id(slack))).toBe("auto:plugin:slack-forgor");
  });

  it("closed in a split view that's gone, comes back in the window's active one", () => {
    ui().setView(jira);
    const jiraTab = ui().tabs.find((t) => t.view.kind === "plugin")!.id;
    ui().setTabPinned(jiraTab, true);
    ui().splitTab(jiraTab, "g1", "right");
    ui().closeTab(jiraTab);
    expect(ui().groups).toHaveLength(1);
    ui().setView(jira);
    expect(ui().groups[0].tabs[0]).toMatchObject({ pinned: true });
  });

  it("closed in a split view that's still there, comes back in it", () => {
    ui().setView(jira);
    ui().setView({ kind: "all" });
    const jiraTab = ui().tabs.find((t) => t.view.kind === "plugin")!.id;
    ui().setTabPinned(jiraTab, true);
    ui().splitTab(jiraTab, "g1", "right");
    const right = ui().groups.find((g) => g.id !== "g1")!.id;
    ui().setView({ kind: "trash" });
    ui().closeTab(jiraTab);
    ui().focusGroup("g1");
    ui().setView(jira);
    expect(ui().activeGroup).toBe(right);
    expect(ui().groups.find((g) => g.id === right)!.tabs[0]).toMatchObject({ pinned: true });
  });
});
