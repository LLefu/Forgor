import { describe, expect, it } from "vitest";
import { adfText, avatarOf, columnOf, commentThreads, toComment, filterIssues, mentions, matchBoards, mediaAttachments, mediaIds, paths, sortIssues, toBoardColumns, toBoardSprints, toIssue, type JiraIssue } from "./jira";

const issue = (key: string, patch: Partial<JiraIssue> = {}): JiraIssue => ({
  key,
  site: "https://acme.atlassian.net",
  summary: `Summary ${key}`,
  status: "To Do",
  statusId: "1",
  statusCategory: "new",
  priority: "Medium",
  type: "Task",
  subtask: false,
  parent: null,
  project: { key: key.split("-")[0], name: "" },
  assignee: null,
  reporter: null,
  created: "2026-10-01T10:00:00.000+0200",
  updated: "2026-10-01T10:00:00.000+0200",
  due: null,
  estimateMin: null,
  resolved: null,
  labels: [],
  description: null,
  attachments: [],
  assigneeId: null,
  assigneeAvatar: null,
  reporterAvatar: null,
  sprint: null,
  ...patch,
});

describe("jira", () => {
  it("takes people's pictures from https only", () => {
    expect(avatarOf({ avatarUrls: { "48x48": "https://avatar.example/a.png", "16x16": "https://x/s.png" } })).toBe("https://avatar.example/a.png");
    expect(avatarOf({ avatarUrls: { "48x48": "javascript:alert(1)" } })).toBeNull();
    expect(avatarOf(null)).toBeNull();
  });

  it("reads a board's columns and sprints, and puts tickets in columns by status id", () => {
    const columns = toBoardColumns({ columnConfig: { columns: [{ name: "To Do", statuses: [{ id: "1" }] }, { name: "Design review", statuses: [{ id: 10001 }, { id: "10002" }] }, { name: "Empty", statuses: [] }] } });
    expect(columns).toEqual([
      { name: "To Do", statusIds: ["1"] },
      { name: "Design review", statusIds: ["10001", "10002"] },
      { name: "Empty", statusIds: [] },
    ]);
    expect(columnOf(issue("A-1", { statusId: "10002" }), columns)).toBe(1);
    expect(columnOf(issue("A-2", { statusId: "99" }), columns)).toBe(-1);
    expect(columnOf(issue("A-3", { statusId: null }), columns)).toBe(-1);
    const sprints = toBoardSprints({ values: [{ id: 2, name: "S2", state: "future" }, { id: 1, name: "S1", state: "active", startDate: "2026-11-23T09:00:00Z", endDate: "2026-12-07T17:00:00Z" }, { id: 0, state: "closed" }] });
    expect(sprints.map((x) => [x.id, x.state])).toEqual([
      [1, "active"],
      [2, "future"],
    ]);
    expect(sprints[0].start).toBe("2026-11-23T09:00:00Z");
  });

  it("reads Jira's issue shape", () => {
    const i = toIssue({
      key: "WEB-1",
      fields: {
        summary: "Fix it",
        status: { name: "In Review", statusCategory: { key: "indeterminate" } },
        priority: { name: "High" },
        issuetype: { name: "Bug" },
        project: { key: "WEB", name: "Website" },
        assignee: { displayName: "Sanne" },
        duedate: "2026-10-20",
      },
    });
    expect(i).toMatchObject({ key: "WEB-1", summary: "Fix it", status: "In Review", statusCategory: "indeterminate", priority: "High", type: "Bug", assignee: "Sanne", due: "2026-10-20" });
    expect(toIssue({ key: "X-1", fields: {} })).toMatchObject({ statusCategory: "new", priority: null, project: { key: "X" } });
    // Estimates are seconds; the remaining one wins over the original
    expect(toIssue({ key: "X-2", fields: { timeestimate: 5400, timeoriginalestimate: 7200 } }).estimateMin).toBe(90);
    expect(toIssue({ key: "X-3", fields: { timeoriginalestimate: 7200 } }).estimateMin).toBe(120);
    expect(toIssue({ key: "X-4", fields: {} }).estimateMin).toBeNull();
  });

  it("sorts by priority, due date and key", () => {
    const list = [issue("A-10", { priority: "Low", due: "2026-10-05" }), issue("A-9", { priority: "Highest" }), issue("A-2", { priority: "High", due: "2026-10-01" })];
    expect(sortIssues(list, "priority").map((i) => i.key)).toEqual(["A-9", "A-2", "A-10"]);
    expect(sortIssues(list, "due").map((i) => i.key)).toEqual(["A-2", "A-10", "A-9"]);
    expect(sortIssues(list, "key").map((i) => i.key)).toEqual(["A-2", "A-9", "A-10"]);
  });

  it("filters by text, project, status and priority", () => {
    const list = [issue("WEB-1", { summary: "Dark mode" }), issue("APP-2", { statusCategory: "done" }), issue("APP-3", { priority: "High" })];
    expect(filterIssues(list, { text: "dark" }).map((i) => i.key)).toEqual(["WEB-1"]);
    expect(filterIssues(list, { text: "app-3" }).map((i) => i.key)).toEqual(["APP-3"]);
    expect(filterIssues(list, { projects: ["APP"], categories: ["new"] }).map((i) => i.key)).toEqual(["APP-3"]);
    expect(filterIssues(list, { priorities: ["High"] }).map((i) => i.key)).toEqual(["APP-3"]);
  });

  it("encodes JQL into request paths", () => {
    expect(paths.search("assignee = currentUser()")).toContain("jql=assignee%20%3D%20currentUser()");
    expect(paths.boards(50)).toBe("/rest/agile/1.0/board?maxResults=50&startAt=50");
  });

  it("finds boards by board name, project name or key", () => {
    const b = (id: number, name: string, projectName: string, projectKey: string) => ({ id, name, projectName, projectKey });
    const boards = [b(1, "WEB board", "Website", "WEB"), b(2, "Sprint board", "Schadegarant", "SG"), b(3, "SG kanban", "Schadegarant", "SG")];
    expect(matchBoards(boards, "schadegarant").map((x) => x.id)).toEqual([3, 2]);
    expect(matchBoards(boards, "sg sprint").map((x) => x.id)).toEqual([2]);
    expect(matchBoards(boards, "").map((x) => x.id)).toEqual([3, 2, 1]);
  });

  it("finds the attachment of each image: by file name, else in order", () => {
    const a = (id: string, filename: string, mimeType = "image/png") => ({ id, site: "", filename, mimeType, size: 1 });
    const attachments = [a("1", "log.txt", "text/plain"), a("2", "first.png"), a("3", "shot.png")];
    const named = { type: "media", attrs: { alt: "shot.png" } };
    const unnamed = { type: "media", attrs: {} };
    const doc = { type: "doc", content: [{ type: "mediaSingle", content: [unnamed] }, { type: "mediaSingle", content: [named] }] };
    const map = mediaAttachments(doc, attachments, true);
    expect(map.get(named)?.id).toBe("3");
    expect(map.get(unnamed)?.id).toBe("2");
    expect(mediaAttachments(doc, attachments, false).has(unnamed)).toBe(false);
  });

  it("finds a comment's images by media id, from Jira's HTML (the document has no file name)", () => {
    // As real Jira sends it (Dec 2026), shortened.
    const img = (id: string, media: string) =>
      `<span class="image-wrap"><a id="${id}_thumb" href="/rest/api/3/attachment/content/${id}"><img src="https://x.atl-paas.net/rest/api/3/attachment/thumbnail/${id}" data-attachment-name="${id}.png" data-attachment-type="thumbnail" data-media-services-id="${media}" data-media-services-type="file" style="border: 0px solid black" /></a></span>`;
    const ids = mediaIds(`<p>Which look?</p><p>${img("103992", "9e18-b")}</p><p>${img("103991", "eba4-a")}</p>`);
    expect(ids).toEqual({ "9e18-b": "103992", "eba4-a": "103991" });
    expect(mediaIds(undefined)).toEqual({});
    const attachments = ["103991", "103992"].map((id) => ({ id, site: "", filename: `${id}.png`, mimeType: "image/png", size: 1 }));
    const b = { type: "media", attrs: { id: "9e18-b", type: "file", collection: "" } };
    const unknown = { type: "media", attrs: { id: "other" } };
    const map = mediaAttachments({ type: "doc", content: [b, unknown] }, attachments, false, ids);
    expect(map.get(b)?.id).toBe("103992");
    expect(map.has(unknown)).toBe(false);
  });

  it("gets plain text from a document", () => {
    const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hi " }, { type: "mention", attrs: { text: "@Tom" } }] }] };
    expect(adfText(doc)).toBe("Hi @Tom\n");
  });

  it("finds a mention of an account, also nested", () => {
    const doc = { type: "doc", content: [{ type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "mention", attrs: { id: "me-1", text: "@Me" } }] }] }] }] };
    expect(mentions(doc, "me-1")).toBe(true);
    expect(mentions(doc, "other")).toBe(false);
    expect(mentions(null, "me-1")).toBe(false);
  });
});

describe("commentThreads", () => {
  const c = (id: string, created: string, parentId: string | null = null) => toComment({ id, created, updated: created, parentId: parentId ?? undefined });
  it("puts replies under their comment, oldest first, and threads newest first", () => {
    const threads = commentThreads([c("1", "2026-10-01T10:00:00Z"), c("2", "2026-10-02T10:00:00Z"), c("3", "2026-10-03T10:00:00Z", "1"), c("4", "2026-10-02T12:00:00Z", "1")]);
    expect(threads.map((t) => [t.comment.id, t.replies.map((r) => r.id)])).toEqual([
      ["2", []],
      ["1", ["4", "3"]],
    ]);
  });
  it("a reply to a reply joins the thread; a reply whose comment is gone stands alone", () => {
    const threads = commentThreads([c("1", "2026-10-01T10:00:00Z"), c("2", "2026-10-02T10:00:00Z", "1"), c("3", "2026-10-03T10:00:00Z", "2"), c("9", "2026-10-04T10:00:00Z", "77")]);
    expect(threads.map((t) => [t.comment.id, t.replies.map((r) => r.id)])).toEqual([
      ["9", []],
      ["1", ["2", "3"]],
    ]);
  });
  it("reads Jira's numeric parentId", () => {
    expect(toComment({ id: "5", parentId: 144694 }).parentId).toBe("144694");
    expect(toComment({ id: "5" }).parentId).toBeNull();
  });
});
