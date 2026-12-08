import { describe, expect, it } from "vitest";
import type { Folder, Todo } from "@/data/types";
import type { WorkEntry } from "@/lib/workLog";
import type { Item } from "@/plugins/items";
import { clientOf, filterRows, groupRows, inClient, itemRows, minutesPerClient, nextColumnSort, NO_CLIENT, runningNow, sortByColumn, sortRows, suggestClient, todoRows, topSubjects, withSubtasks, type WorkRow } from "./work";

const folders: Folder[] = [
  { id: "acme", path: "Acme" },
  { id: "acme-web", path: "Acme/Website" },
  { id: "beta", path: "Beta" },
  { id: "acme2", path: "Acme2" },
];
const today = "2026-12-06";

const todo = (p: Partial<Todo>): Todo => ({
  id: "t",
  title: "Todo",
  description: "",
  status: "todo",
  priority: "none",
  dueDate: null,
  dueTime: null,
  startDate: null,
  estimateMin: null,
  rrule: null,
  recurFromCompletion: false,
  parentId: null,
  folderId: null,
  sortOrder: 0,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  completedAt: null,
  deletedAt: null,
  sourceNoteId: null, source: null,
  noteCount: 0,
  subtaskCount: 0,
  subtaskDone: 0,
  ...p,
}) as Todo;

const item = (p: Partial<Item>): Item => ({ id: "i", title: "Item", source: "jira", sourceName: "Jira", kind: "Jira ticket", open: () => {}, ...p }) as Item;

const entry = (p: Partial<WorkEntry>): WorkEntry => ({
  id: "w",
  source: "forgor",
  kind: "note",
  title: "Note",
  ref: null,
  folderId: null,
  start: "2026-12-06T09:00:00.000Z",
  end: "2026-12-06T09:30:00.000Z",
  attended: true,
  detail: null,
  ...p,
});

describe("clients", () => {
  it("maps subfolders to their top-level folder, not to a similarly named one", () => {
    const client = clientOf(folders);
    expect(client("acme-web")).toBe("acme");
    expect(client("acme2")).toBe("acme2");
    expect(client(null)).toBeNull();
    expect(client("gone")).toBeNull();
    expect([...inClient(folders, "acme")].sort()).toEqual(["acme", "acme-web"]);
  });
});

describe("rows", () => {
  it("todos: open and recently done, due today or earlier waits on you", () => {
    const rows = todoRows(
      [
        todo({ id: "a", dueDate: today, folderId: "acme-web" }),
        todo({ id: "b", dueDate: "2026-12-09" }),
        todo({ id: "c", completedAt: "2026-12-05T10:00:00.000Z" }),
        todo({ id: "d", completedAt: "2026-11-01T10:00:00.000Z" }),
        todo({ id: "e", deletedAt: "2026-12-05T10:00:00.000Z" }),
        todo({ id: "f", title: "Answer Anna", description: "https://bikkelhart.slack.com/archives/C123/p1700000000" }),
      ],
      folders,
      today,
      { open: () => {}, complete: () => {} },
    );
    expect(rows.map((r) => [r.uid, r.needsMe, r.done, r.clientId])).toEqual([
      ["todos:a", true, false, "acme"],
      ["todos:b", false, false, null],
      ["todos:c", false, true, null],
      ["todos:f", true, false, null],
    ]);
  });

  it("items keep needsMe only while open and drop old finished ones", () => {
    const rows = itemRows(
      [item({ id: "1", needsMe: true, folderId: "beta" }), item({ id: "2", needsMe: true, done: true, doneAt: "2026-12-04T00:00:00Z" }), item({ id: "3", done: true, doneAt: "2026-11-01T00:00:00Z" })],
      folders,
      today,
    );
    expect(rows.map((r) => [r.uid, r.needsMe, r.clientId])).toEqual([
      ["jira:1", true, "beta"],
      ["jira:2", false, null],
    ]);
  });
});

const row = (p: Partial<WorkRow>): WorkRow => ({
  uid: p.title ?? "x",
  source: "todos",
  sourceName: "Todos",
  id: p.title ?? "x",
  todoId: null,
  title: "x",
  key: null,
  status: null,
  role: null,
  done: false,
  doneAt: null,
  needsMe: false,
  createdAt: null,
  updatedAt: null,
  dueDate: null,
  estimateMin: null,
  priority: null,
  priorityLabel: null,
  folderId: null,
  clientId: null,
  url: null,
  todoSource: null,
  parentUid: null,
  open: () => {},
  ...p,
});

describe("list", () => {
  it("sorts waiting first, done last, then by due date with undated after", () => {
    const rows = [row({ title: "done", done: true }), row({ title: "late", dueDate: "2026-12-10" }), row({ title: "none" }), row({ title: "soon", dueDate: "2026-12-07" }), row({ title: "me", needsMe: true })];
    expect(sortRows(rows, "due").map((r) => r.title)).toEqual(["me", "soon", "late", "none", "done"]);
    expect(sortRows(rows, "title").map((r) => r.title)).toEqual(["me", "late", "none", "soon", "done"]);
  });

  it("filters by client, source, done and text (title or key)", () => {
    const rows = [row({ title: "Fix login", clientId: "acme", source: "jira", key: "AC-1" }), row({ title: "Write", clientId: "beta" }), row({ title: "Old", clientId: "acme", done: true })];
    const base = { client: null, sources: [], showDone: false, text: "" };
    expect(filterRows(rows, { ...base, client: "acme" }).map((r) => r.title)).toEqual(["Fix login"]);
    expect(filterRows(rows, { ...base, client: "acme", showDone: true })).toHaveLength(2);
    expect(filterRows(rows, { ...base, sources: ["todos"] }).map((r) => r.title)).toEqual(["Write"]);
    expect(filterRows(rows, { ...base, text: "ac-1" }).map((r) => r.title)).toEqual(["Fix login"]);
  });

  it("groups clients by name with no client last, and todos first by source", () => {
    const rows = [row({ title: "a" }), row({ title: "b", clientId: "beta" }), row({ title: "c", clientId: "acme", source: "jira", sourceName: "Jira" })];
    const name = (id: string) => (id === "acme" ? "Acme" : "Beta");
    expect(groupRows(rows, "client", name).map((g) => g.label)).toEqual(["Acme", "Beta", "No client"]);
    expect(groupRows(rows, "source", name).map((g) => g.label)).toEqual(["Todos", "Jira"]);
  });

  it("orders a client's rows by source (todos first), keeping the order within a source and done last", () => {
    const rows = [
      row({ title: "pr", clientId: "acme", source: "bitbucket", sourceName: "Bitbucket", needsMe: true }),
      row({ title: "ticket 1", clientId: "acme", source: "jira", sourceName: "Jira" }),
      row({ title: "todo 1", clientId: "acme" }),
      row({ title: "ticket 2", clientId: "acme", source: "jira", sourceName: "Jira" }),
      row({ title: "todo done", clientId: "acme", done: true }),
      row({ title: "todo 2", clientId: "acme" }),
    ];
    expect(groupRows(rows, "client", () => "Acme")[0].rows.map((r) => r.title)).toEqual(["todo 1", "todo 2", "pr", "ticket 1", "ticket 2", "todo done"]);
  });
});

describe("work log", () => {
  it("counts only the user's own time per client", () => {
    const m = minutesPerClient([entry({ folderId: "acme-web" }), entry({ folderId: "acme" }), entry({ folderId: "acme", attended: false }), entry({})], folders);
    expect(m.get("acme")).toBe(60);
    expect(m.get(null)).toBe(30);
  });

  it("running now = unattended work seen in the last few minutes", () => {
    const now = Date.parse("2026-12-06T09:31:00.000Z");
    const list = runningNow([entry({ id: "a", attended: false }), entry({ id: "b", attended: false, end: "2026-12-06T09:00:00.000Z" }), entry({ id: "c" })], now);
    expect(list.map((e) => e.id)).toEqual(["a"]);
  });

  it("running now shows a thread once: its newest run, not the one that just ended", () => {
    const now = Date.parse("2026-12-06T09:31:00.000Z");
    const list = runningNow(
      [
        entry({ id: "old", attended: false, ref: "t3:1", start: "2026-12-06T09:00:00.000Z", end: "2026-12-06T09:29:00.000Z" }),
        entry({ id: "new", attended: false, ref: "t3:1", start: "2026-12-06T09:29:00.000Z", end: "2026-12-06T09:30:30.000Z" }),
        entry({ id: "other", attended: false, ref: "t3:2", end: "2026-12-06T09:30:00.000Z" }),
      ],
      now,
    );
    expect(list.map((e) => e.id).sort()).toEqual(["new", "other"]);
  });

  it("top subjects add up the same ref, most time first", () => {
    const top = topSubjects([entry({ ref: "note:1", title: "A" }), entry({ ref: "note:2", title: "B", end: "2026-12-06T10:30:00.000Z" }), entry({ ref: "note:1", title: "A renamed" })]);
    expect(top.map((s) => [s.ref, s.title, s.minutes])).toEqual([
      ["note:2", "B", 90],
      ["note:1", "A renamed", 60],
    ]);
  });
});

describe("todos from plugins, subtasks and plugin ranks", () => {
  const today = "2026-12-07";
  const actions = { open: () => {}, complete: () => {} };

  it("leaves out an item while a todo made from it exists, and searches the todo's source tag", () => {
    const todos = [todo({ id: "t1", title: "Answer Joa", source: { plugin: "slack-forgor", id: "C1", url: null, label: "Slack" } })];
    const items = [
      { source: "slack-forgor", sourceName: "Slack Forgor", kind: "Slack conversation", id: "C1", title: "Joa", open: () => {} },
      { source: "slack-forgor", sourceName: "Slack Forgor", kind: "Slack conversation", id: "C2", title: "Menno", open: () => {} },
    ] as Item[];
    expect(itemRows(items, [], today, todos).map((r) => r.uid)).toEqual(["slack-forgor:C2"]);
    expect(itemRows(items, [], today, [{ ...todos[0], deletedAt: "2026-12-06T10:00:00Z" }]).map((r) => r.uid)).toEqual(["slack-forgor:C1", "slack-forgor:C2"]);
    const rows = todoRows(todos, [], today, actions);
    expect(filterRows(rows, { client: null, sources: [], showDone: false, text: "slack" }).map((r) => r.title)).toEqual(["Answer Joa"]);
  });

  it("puts open subtasks under their parent, never on their own", () => {
    const todos = [
      todo({ id: "p", title: "Launch" }),
      todo({ id: "s2", title: "Second", parentId: "p", sortOrder: 2 }),
      todo({ id: "s1", title: "First", parentId: "p", sortOrder: 1 }),
      todo({ id: "s3", title: "Finished", parentId: "p", completedAt: "2026-12-07T09:00:00Z" }),
      todo({ id: "o", title: "Orphan", parentId: "gone" }),
    ];
    const rows = todoRows(todos, [], today, actions);
    const shown = filterRows(rows, { client: null, sources: [], showDone: false, text: "" });
    expect(shown.map((r) => r.title)).toEqual(["Launch"]);
    expect(withSubtasks(shown, rows).map(({ row, depth }) => `${depth}:${row.title}`)).toEqual(["0:Launch", "1:First", "1:Second"]);
  });

  it("sorts by a plugin's ranks: ranked first, lowest first, done still last", () => {
    const rows = [row({ uid: "a", title: "a", needsMe: true }), row({ uid: "b", title: "b" }), row({ uid: "c", title: "c" }), row({ uid: "d", title: "d", done: true })];
    const ranks = { c: { rank: 1, label: "Now", tooltip: null }, b: { rank: 2, label: null, tooltip: null }, d: { rank: 0, label: null, tooltip: null } };
    expect(sortRows(rows, "due", ranks).map((r) => r.uid)).toEqual(["c", "b", "a", "d"]);
  });

  it("folds subtasks unless opened, and a search opens the parent of a matching subtask (2.1.1)", () => {
    const todos = [todo({ id: "p", title: "Launch" }), todo({ id: "s1", title: "Check banner", parentId: "p" }), todo({ id: "q", title: "Other" })];
    const rows = todoRows(todos, [], today, actions);
    const shown = filterRows(rows, { client: null, sources: [], showDone: false, text: "" });
    expect(withSubtasks(shown, rows, () => false).map(({ row, subs }) => `${row.title}:${subs}`)).toEqual(["Launch:1", "Other:0"]);
    const found = filterRows(rows, { client: null, sources: [], showDone: false, text: "banner" });
    expect(found.map((r) => r.title)).toEqual(["Launch"]);
  });

  it("puts todos a plugin made under that plugin's source, own todos under Todos (2.1.1)", () => {
    const todos = [todo({ id: "a", title: "Mine" }), todo({ id: "b", title: "From Slack", source: { plugin: "slack-forgor", id: "T/C/1", url: null, label: "Slack" } })];
    const rows = todoRows(todos, [], today, actions, (id) => (id === "slack-forgor" ? "Slack Forgor" : null));
    expect(rows.map((r) => [r.uid, r.source, r.sourceName, r.todoId])).toEqual([
      ["todos:a", "todos", "Todos", "a"],
      ["todos:b", "slack-forgor", "Slack Forgor", "b"],
    ]);
    expect(filterRows(rows, { client: null, sources: ["todos"], showDone: false, text: "" }).map((r) => r.title)).toEqual(["Mine"]);
  });

  it("No client shows only rows without one", () => {
    const rows = [row({ title: "a", clientId: "acme" }), row({ title: "b" })];
    expect(filterRows(rows, { client: NO_CLIENT, sources: [], showDone: false, text: "" }).map((r) => r.title)).toEqual(["b"]);
  });

  it("sorts by a column, reversed on the second click, default on the third; empty values last, done last", () => {
    expect(nextColumnSort(null, "due")).toEqual({ by: "due", desc: false });
    expect(nextColumnSort({ by: "due", desc: false }, "due")).toEqual({ by: "due", desc: true });
    expect(nextColumnSort({ by: "due", desc: true }, "due")).toBeNull();
    expect(nextColumnSort({ by: "due", desc: true }, "title")).toEqual({ by: "title", desc: false });
    const rows = [row({ title: "b", dueDate: "2026-12-09" }), row({ title: "a" }), row({ title: "c", dueDate: "2026-12-08", done: true }), row({ title: "d", dueDate: "2026-12-07", needsMe: true })];
    const ctx = { clientName: (id: string) => id, status: () => "" };
    expect(sortByColumn(rows, { by: "due", desc: false }, ctx).map((r) => r.title)).toEqual(["d", "b", "a", "c"]);
    expect(sortByColumn(rows, { by: "due", desc: true }, ctx).map((r) => r.title)).toEqual(["b", "d", "a", "c"]);
    expect(sortByColumn(rows, { by: "title", desc: false }, ctx).map((r) => r.title)).toEqual(["a", "b", "d", "c"]);
  });

  it("suggests a client named as a whole word; none when two match, the longer when one contains the other", () => {
    const clients = [{ id: "1", path: "Lucanet" }, { id: "2", path: "Acme" }, { id: "3", path: "Acme Shop" }, { id: "4", path: "AB" }, { id: "5", path: "Beta" }];
    expect(suggestClient(["Lucanet - Weekly check-in"], clients)?.id).toBe("1");
    expect(suggestClient(["Mail", "anna@lucanet.com"], clients)?.id).toBe("1");
    expect(suggestClient(["Lucanetwork"], clients)).toBeNull();
    expect(suggestClient(["New Acme Shop banner"], clients)?.id).toBe("3");
    expect(suggestClient(["Acme and Beta call"], clients)).toBeNull();
    expect(suggestClient(["AB test"], clients)).toBeNull();
    expect(suggestClient([null, ""], clients)).toBeNull();
  });
});
