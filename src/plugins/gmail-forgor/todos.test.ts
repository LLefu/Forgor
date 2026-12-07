import { describe, expect, it } from "vitest";
import { EMPTY_STATE, MISSING_CHECKS, domainOf, folderFor, linkable, parseSourceId, planSync, sourceId, wantedLabels, type Wanted } from "./todos";

const w = (thread: string, labels = ["STARRED"], email = "me@bh.nl"): Wanted => ({ email, thread, labels });
const todo = (thread: string, done = false, email = "me@bh.nl") => ({ id: `t-${thread}`, sourceId: sourceId({ email, thread }), done });

describe("Gmail todos", () => {
  it("source ids are the thread's item id", () => {
    expect(sourceId({ email: "me@bh.nl", thread: "18c2f" })).toBe("me@bh.nl:18c2f");
    expect(parseSourceId("me@bh.nl:18c2f")).toEqual({ email: "me@bh.nl", thread: "18c2f" });
    expect(parseSourceId("me@bh.nl:../x")).toBeNull();
    expect(parseSourceId("nothing")).toBeNull();
  });

  it("asks for the star and the chosen labels' ids", () => {
    const labels = [{ id: "Label_1", name: "Follow up" }, { id: "Label_2", name: "Later" }];
    expect(wantedLabels("starred", ["Follow up"], labels)).toEqual(["STARRED"]);
    expect(wantedLabels("labels", ["Follow up"], labels)).toEqual(["Label_1"]);
    expect(wantedLabels("both", ["Later", "Gone"], labels)).toEqual(["STARRED", "Label_2"]);
  });

  it("a folder only comes from a linked domain, never free mail or your own", () => {
    expect(domainOf("Anna <anna@Acme.nl>")).toBe("acme.nl");
    expect(domainOf("bob@x.com")).toBe("x.com");
    expect(linkable("acme.nl", ["me@bh.nl"])).toBe(true);
    expect(linkable("gmail.com", ["me@bh.nl"])).toBe(false);
    expect(linkable("bh.nl", ["me@bh.nl"])).toBe(false);
    expect(folderFor({ f1: ["acme.nl"] }, "acme.nl")).toBe("f1");
    expect(folderFor({ f1: ["acme.nl"] }, "other.nl")).toBeNull();
  });

  it("the first check of an account takes stock; later ones make todos of new threads", () => {
    const first = planSync({ items: [w("a1")], checked: ["me@bh.nl"], state: EMPTY_STATE, todos: [] });
    expect(first.create).toEqual([]);
    expect(first.before.map((x) => x.thread)).toEqual(["a1"]);
    const second = planSync({ items: [w("a1"), w("b2")], checked: ["me@bh.nl"], state: first.state, todos: [] });
    expect(second.create.map((x) => x.thread)).toEqual(["b2"]);
    expect(second.before.map((x) => x.thread)).toEqual(["a1"]);
    // Another account connected later takes stock of its own.
    const other = planSync({ items: [w("a1"), w("c3", ["STARRED"], "you@bh.nl")], checked: ["me@bh.nl", "you@bh.nl"], state: second.state, todos: [todo("b2")] });
    expect(other.create).toEqual([]);
  });

  it("unstarred in Gmail ticks the todo off after two checks; starred again reopens it", () => {
    let state = planSync({ items: [], checked: ["me@bh.nl"], state: EMPTY_STATE, todos: [] }).state;
    let todos = [todo("a1")];
    let plan = planSync({ items: [], checked: ["me@bh.nl"], state, todos });
    expect(plan.complete).toEqual([]);
    for (let i = 1; i < MISSING_CHECKS; i++) plan = planSync({ items: [], checked: ["me@bh.nl"], state: plan.state, todos });
    expect(plan.complete).toEqual(["t-a1"]);
    state = plan.state;
    todos = [todo("a1", true)];
    // Still not starred: stays done.
    plan = planSync({ items: [], checked: ["me@bh.nl"], state, todos });
    expect(plan.reopen).toEqual([]);
    // Starred again: the same todo comes back.
    plan = planSync({ items: [w("a1")], checked: ["me@bh.nl"], state: plan.state, todos });
    expect(plan.reopen).toEqual(["t-a1"]);
    expect(plan.create).toEqual([]);
  });

  it("a todo ticked off in Forgor whose star is still there isn't reopened", () => {
    const state = planSync({ items: [w("a1")], checked: ["me@bh.nl"], state: EMPTY_STATE, todos: [] }).state;
    const plan = planSync({ items: [w("a1")], checked: ["me@bh.nl"], state, todos: [todo("a1", true)] });
    expect(plan.reopen).toEqual([]);
    expect(plan.complete).toEqual([]);
  });

  it("an account whose list didn't come back changes nothing", () => {
    const state = planSync({ items: [], checked: ["me@bh.nl"], state: EMPTY_STATE, todos: [] }).state;
    let plan = planSync({ items: [], checked: [], state, todos: [todo("a1")] });
    plan = planSync({ items: [], checked: [], state: plan.state, todos: [todo("a1")] });
    expect(plan.complete).toEqual([]);
  });
});
