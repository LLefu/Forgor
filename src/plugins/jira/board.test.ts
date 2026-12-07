import { describe, expect, it } from "vitest";
import { toIssue, toIssueTypes, toTransitions, transitionInto, type JiraBoardColumn } from "@/lib/jira";
import { applyMove, boardIssues, listOf, matchFilter, NO_FILTER, rankBody, swimlanes, type BoardData } from "./board";

const issue = (key: string, statusId = "1") => ({ ...toIssue({ key, fields: {} }), statusId });
const todo: JiraBoardColumn = { name: "To Do", statusIds: ["1"] };
const doing: JiraBoardColumn = { name: "Doing", statusIds: ["3", "10001"] };
const sprint = (id: number) => ({ id, name: `Sprint ${id}`, state: "active" as const, start: null, end: null, goal: null });
const board = (): BoardData => ({
  kind: "scrum",
  projectKey: "WEB",
  columns: [todo, doing],
  sprints: [{ sprint: sprint(11), issues: [issue("A-1"), issue("A-2"), issue("A-3")] }],
  backlog: [issue("B-1"), issue("B-2")],
});
const keys = (list: { key: string }[]) => list.map((i) => i.key);

describe("applyMove (what the board shows before Jira answers)", () => {
  it("moves tickets between the backlog and a sprint, at the place they were dropped", () => {
    const d = applyMove(board(), ["B-2"], { kind: "list", sprintId: 11, before: "A-2", after: "A-1" });
    expect(keys(d.sprints[0].issues)).toEqual(["A-1", "B-2", "A-2", "A-3"]);
    expect(keys(d.backlog)).toEqual(["B-1"]);
    const back = applyMove(board(), ["A-1", "A-3"], { kind: "list", sprintId: null, before: null, after: "B-2" });
    expect(keys(back.sprints[0].issues)).toEqual(["A-2"]);
    expect(keys(back.backlog)).toEqual(["B-1", "B-2", "A-1", "A-3"]);
  });
  it("reorders within a list; with no neighbours it goes to the end", () => {
    expect(keys(applyMove(board(), ["A-3"], { kind: "list", sprintId: 11, before: "A-1", after: null }).sprints[0].issues)).toEqual(["A-3", "A-1", "A-2"]);
    expect(keys(applyMove(board(), ["B-1"], { kind: "list", sprintId: 11, before: null, after: null }).sprints[0].issues)).toEqual(["A-1", "A-2", "A-3", "B-1"]);
  });
  it("a column move gives the column's first status and keeps the ticket in its sprint", () => {
    const d = applyMove(board(), ["A-1"], { kind: "column", column: doing, before: null, after: "A-3" });
    expect(d.sprints[0].issues.map((i) => [i.key, i.statusId])).toEqual([["A-2", "1"], ["A-3", "1"], ["A-1", "3"]]);
    // Already in that column: the status stays
    const same = applyMove({ ...board(), sprints: [{ sprint: sprint(11), issues: [issue("A-1", "10001")] }] }, ["A-1"], { kind: "column", column: doing, before: null, after: null });
    expect(same.sprints[0].issues[0].statusId).toBe("10001");
  });
  it("knows which list a ticket is in", () => {
    expect(listOf(board(), "A-2")).toBe(11);
    expect(listOf(board(), "B-1")).toBeNull();
    expect(listOf(board(), "Z-9")).toBeUndefined();
  });
});

describe("rankBody", () => {
  it("ranks before the next ticket, else after the previous one, never against a moved one", () => {
    expect(rankBody(["A-1"], "A-3", "A-2")).toEqual({ issues: ["A-1"], rankBeforeIssue: "A-3" });
    expect(rankBody(["A-1"], null, "A-2")).toEqual({ issues: ["A-1"], rankAfterIssue: "A-2" });
    expect(rankBody(["A-1", "A-2"], "A-2", null)).toBeNull();
    expect(rankBody(["A-1"], null, null)).toBeNull();
  });
});

describe("status changes into a column", () => {
  const transitions = toTransitions({
    transitions: [
      { id: "21", name: "Start", to: { id: "3", name: "In Progress", statusCategory: { key: "indeterminate" } } },
      { id: "31", name: "Review", to: { id: 10001, name: "In Review", statusCategory: { key: "indeterminate" } } },
    ],
  });
  it("takes the column's first status it can reach", () => {
    expect(transitions.map((t) => t.toId)).toEqual(["3", "10001"]);
    expect(transitionInto(transitions, doing)?.id).toBe("21");
    expect(transitionInto(transitions.slice(1), doing)?.id).toBe("31");
    expect(transitionInto(transitions, todo)).toBeNull();
  });
});

describe("toIssueTypes", () => {
  it("leaves out sub-tasks and epics and puts Task first", () => {
    const types = toIssueTypes({
      issueTypes: [
        { id: "1", name: "Epic", hierarchyLevel: 1 },
        { id: "2", name: "Story", hierarchyLevel: 0 },
        { id: "3", name: "Bug" },
        { id: "4", name: "Task", hierarchyLevel: 0 },
        { id: "5", name: "Sub-task", subtask: true, hierarchyLevel: -1 },
      ],
    });
    expect(types.map((t) => t.name)).toEqual(["Task", "Story", "Bug"]);
  });
});

describe("board filters and swimlanes", () => {
  const sub = (key: string, parent: string) => ({ ...issue(key), subtask: true, parent: { key: parent, summary: `Parent ${parent}` } });
  it("shows the picked sprints, else the active ones", () => {
    const d: BoardData = { ...board(), sprints: [...board().sprints, { sprint: { ...sprint(12), state: "future" }, issues: [issue("C-1")] }] };
    expect(keys(boardIssues(d))).toEqual(["A-1", "A-2", "A-3"]);
    expect(keys(boardIssues(d, [12]))).toEqual(["C-1"]);
    expect(keys(boardIssues(d, [99]))).toEqual(["A-1", "A-2", "A-3"]); // a sprint that's gone
  });
  it("filters on people (unassigned = none) and statuses", () => {
    const mine = { ...issue("A-1"), assigneeId: "me", status: "To Do" };
    const nobody = { ...issue("A-2"), status: "Done" };
    expect(matchFilter(NO_FILTER, mine)).toBe(true);
    expect([mine, nobody].filter((i) => matchFilter({ ...NO_FILTER, people: ["none"] }, i)).map((i) => i.key)).toEqual(["A-2"]);
    expect([mine, nobody].filter((i) => matchFilter({ ...NO_FILTER, statuses: ["To Do"] }, i)).map((i) => i.key)).toEqual(["A-1"]);
  });
  it("puts sub-tasks in their parent's lane, the parent as its header, the rest last", () => {
    const all = [issue("A-1"), sub("A-5", "A-2"), issue("A-2"), sub("A-6", "A-9"), sub("A-7", "A-2"), issue("A-3")];
    const lanes = swimlanes(all, all);
    expect(lanes.map((l) => l.parent?.key ?? null)).toEqual(["A-2", "A-9", null]);
    expect(keys(lanes[0].issues)).toEqual(["A-5", "A-7"]);
    expect(lanes[0].issue?.key).toBe("A-2");
    expect(lanes[1].issue).toBeNull(); // its parent isn't on the board
    expect(keys(lanes[2].issues)).toEqual(["A-1", "A-3"]);
    expect(swimlanes([issue("A-1")], [])).toEqual([{ parent: null, issue: null, issues: [issue("A-1")] }]);
  });
});
