import { describe, expect, it } from "vitest";
import type { SlackSavedItem } from "@/platform/slackView";
import { EMPTY_STATE, folderFor, fromLine, parseSourceId, planSync, sourceId, todoTitle } from "./todos";

const item = (ts: string, p: Partial<SlackSavedItem> = {}): SlackSavedItem => ({
  team: "T1",
  channel: "C1",
  ts,
  kind: "todo",
  created: 0,
  text: "Check the banner",
  user: "U1",
  author: "Ha",
  where: "#techniek",
  url: "",
  ...p,
});

describe("Slack saved messages → todos", () => {
  it("takes stock first, then makes todos of new ones only, of the lists picked", () => {
    const old = item("1796655457.000001");
    const first = planSync({ mode: "todo", items: [old], state: EMPTY_STATE, todos: [] });
    expect(first.create).toEqual([]);
    expect(first.before.map(sourceId)).toEqual([sourceId(old)]);
    const fresh = item("1796655457.000002");
    const saved = item("1796655457.000003", { kind: "saved" });
    const next = planSync({ mode: "todo", items: [old, fresh, saved], state: first.state, todos: [] });
    expect(next.create.map((i) => i.ts)).toEqual([fresh.ts]);
    expect(next.before.map((i) => i.ts)).toEqual([old.ts]);
    // Already a todo: nothing again.
    const again = planSync({ mode: "todo", items: [old, fresh], state: next.state, todos: [{ id: "t", sourceId: sourceId(fresh), done: false }] });
    expect(again.create).toEqual([]);
  });

  it("ticks a todo off only after it's gone from Slack's open lists two checks in a row", () => {
    const i = item("1796655457.000002");
    const todos = [{ id: "t", sourceId: sourceId(i), done: false }];
    const state = { ...EMPTY_STATE, known: [sourceId(i)] };
    const one = planSync({ mode: "both", items: [], state, todos });
    expect(one.complete).toEqual([]);
    // Back in the list: the count starts over.
    const back = planSync({ mode: "both", items: [i], state: one.state, todos });
    const two = planSync({ mode: "both", items: [], state: back.state, todos });
    expect(two.complete).toEqual([]);
    const three = planSync({ mode: "both", items: [], state: two.state, todos });
    expect(three.complete).toEqual(["t"]);
  });

  it("reopens a done todo when its message is put on Slack's list again, not while Slack still lists it after the tick", () => {
    const i = item("1796655457.000002");
    const state = { ...EMPTY_STATE, known: [sourceId(i)] };
    const done = [{ id: "t", sourceId: sourceId(i), done: true }];
    // Ticked off in Forgor; Slack still lists it for a moment: nothing happens.
    const lag = planSync({ mode: "todo", items: [i], state, todos: done });
    expect(lag.reopen).toEqual([]);
    expect(lag.create).toEqual([]);
    // Slack took the tick (gone from its list), then the user made it a to-do again: the same todo reopens.
    const gone = planSync({ mode: "todo", items: [], state: lag.state, todos: done });
    const back = planSync({ mode: "todo", items: [i], state: gone.state, todos: done });
    expect(back.reopen).toEqual(["t"]);
    expect(back.create).toEqual([]);
    // Open again: listed once more changes nothing.
    const open = [{ id: "t", sourceId: sourceId(i), done: false }];
    expect(planSync({ mode: "todo", items: [i], state: back.state, todos: open }).reopen).toEqual([]);
  });

  it("a todo ticked off from Slack's side reopens when it comes back too", () => {
    const i = item("1796655457.000002");
    const open = [{ id: "t", sourceId: sourceId(i), done: false }];
    let state: typeof EMPTY_STATE = { ...EMPTY_STATE, known: [sourceId(i)] };
    for (let n = 0; n < 2; n++) state = planSync({ mode: "todo", items: [], state, todos: open }).state;
    const back = planSync({ mode: "todo", items: [i], state, todos: [{ id: "t", sourceId: sourceId(i), done: true }] });
    expect(back.reopen).toEqual(["t"]);
  });

  it("a deleted todo stays deleted while Slack lists it, and comes back as a new todo when saved again", () => {
    const i = item("1796655457.000002");
    const made = planSync({ mode: "todo", items: [i], state: { ...EMPTY_STATE, known: [] }, todos: [] });
    expect(made.create.map(sourceId)).toEqual([sourceId(i)]);
    // Deleted in Forgor, still on Slack's list: not made again, not offered under "from before".
    const deleted = planSync({ mode: "todo", items: [i], state: made.state, todos: [] });
    expect(deleted.create).toEqual([]);
    expect(deleted.before).toEqual([]);
    // Taken off Slack's list, then saved again: a new todo.
    const gone = planSync({ mode: "todo", items: [], state: deleted.state, todos: [] });
    const again = planSync({ mode: "todo", items: [i], state: gone.state, todos: [] });
    expect(again.create.map(sourceId)).toEqual([sourceId(i)]);
  });

  it("todos made before 2.1.1 (no `made` in the saved state) count as made", () => {
    const i = item("1796655457.000002");
    const old = { known: [sourceId(i)], missing: {}, meta: {} } as unknown as typeof EMPTY_STATE;
    const withTodo = planSync({ mode: "todo", items: [i], state: old, todos: [{ id: "t", sourceId: sourceId(i), done: false }] });
    const deleted = planSync({ mode: "todo", items: [i], state: withTodo.state, todos: [] });
    expect(deleted.before).toEqual([]);
  });

  it("says who wrote it, and where only for channels", () => {
    expect(fromLine({ author: "Menno de Jonge", where: "#forgor", channel: "C1" })).toBe("Menno de Jonge in #forgor:");
    expect(fromLine({ author: "Marc", where: "Marc", channel: "D1" })).toBe("Marc:");
    expect(fromLine({ author: "Marc", where: "marc, menno, tommy", channel: "G1" })).toBe("Marc in a group message:");
    expect(fromLine({ author: "", where: "#forgor", channel: "C1" })).toBe("#forgor:");
    expect(fromLine({ author: "", where: "Marc", channel: "D1" })).toBe("");
  });

  it("titles, ids and folders from links (channel before person)", () => {
    expect(todoTitle({ text: "\n  Fix it\nmore", author: "Ha", where: "#x" })).toBe("Fix it");
    expect(todoTitle({ text: "", author: "Ha", where: "#x" })).toBe("Slack message from Ha");
    expect(todoTitle({ text: "a".repeat(200), author: "", where: "" })).toHaveLength(118);
    expect(parseSourceId("T1/C1/1796655457.822869")).toEqual({ team: "T1", channel: "C1", ts: "1796655457.822869" });
    expect(parseSourceId("nope")).toBeNull();
    const links = { acme: [{ kind: "person" as const, id: "U1", name: "Ha" }], beta: [{ kind: "channel" as const, id: "C1", name: "#techniek" }] };
    expect(folderFor(links, { channel: "C1", user: "U1" })).toBe("beta");
    expect(folderFor(links, { channel: "C9", user: "U1" })).toBe("acme");
    expect(folderFor(links, { channel: "C9", user: "U9" })).toBeNull();
  });
});
