import { describe, expect, it } from "vitest";
import type { SlackSavedItem } from "@/platform/slackView";
import { EMPTY_STATE, folderFor, parseSourceId, planSync, sourceId, todoTitle } from "./todos";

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
