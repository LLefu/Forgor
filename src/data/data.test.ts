import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryVault, SqlJsDriver } from "@/platform/memory";
import { ctx, setCtx } from "./context";
import { migrate, MIGRATIONS } from "./schema";
import * as notes from "./notes";
import * as todos from "./todos";
import { saveNote } from "./noteSave";
import { listTrash, listVersions, purgeTrashItem, restoreTrashItem, restoreVersion } from "./history";
import { search, toFtsQuery, EMPTY_FILTERS } from "./search";
import { loadSettings, saveSetting } from "./settings";
import { parseNote } from "@/lib/frontmatter";
import { todayStr, addDaysStr } from "@/lib/dates";
import { presetToRRule } from "@/lib/recurrence";

let vault: MemoryVault;
let sql: SqlJsDriver;

beforeEach(async () => {
  sql = await SqlJsDriver.create();
  vault = new MemoryVault();
  setCtx({ sql, vault });
  await migrate(sql);
});

describe("migrations & settings", () => {
  it("v2 turns checklist items into subtasks", async () => {
    const fresh = await SqlJsDriver.create();
    for (const stmt of MIGRATIONS[0]) await fresh.execute(stmt);
    await fresh.execute(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    await fresh.execute(`INSERT INTO meta VALUES ('schema_version', '1')`);
    await fresh.execute(`INSERT INTO todos (id, title, created_at, updated_at, folder_id) VALUES ('p', 'Parent', 't', 't', 'f1')`);
    await fresh.execute(`INSERT INTO checklist_items (id, todo_id, text, done, sort_order) VALUES ('c1', 'p', 'First', 1, 1), ('c2', 'p', 'Second', 0, 2)`);
    await migrate(fresh);
    setCtx({ sql: fresh, vault });
    const subs = await todos.listSubtasks("p");
    expect(subs.map((t) => [t.title, t.status, t.folderId])).toEqual([["First", "done", "f1"], ["Second", "todo", "f1"]]);
    const hits = await search("second");
    expect(hits.todos.map((h) => h.todo.id)).toEqual(["c2"]);
  });

  it("is idempotent and stores settings", async () => {
    await migrate(sql);
    await saveSetting(sql, "archiveAfterDays", 3);
    expect((await loadSettings(sql)).archiveAfterDays).toBe(3);
  });

  it("turns 1.3's single Jira and Bitbucket account into the first of a list", async () => {
    const jira = { site: "https://acme.atlassian.net", accountId: "a1", displayName: "Me", email: "me@acme.com" };
    const bitbucket = { email: "me@acme.com", displayName: "Me", uuid: "{u1}" };
    await saveSetting(sql, "jiraAccount", jira);
    await saveSetting(sql, "bitbucketAccount", bitbucket as never);
    let s = await loadSettings(sql);
    expect(s.jiraAccounts).toEqual([jira]);
    expect(s.bitbucketAccounts).toEqual([bitbucket]);
    // Once the list is saved, it's the list (also when it's empty).
    await saveSetting(sql, "jiraAccounts", []);
    s = await loadSettings(sql);
    expect(s.jiraAccounts).toEqual([]);
  });
});

describe("folder colors (schema v3)", () => {
  it("stores a color per folder and keeps it across renames", async () => {
    const f = await notes.createFolder("", "Clients");
    await notes.setFolderColor(f.id, "teal");
    await notes.relocateFolder(f.id, "Customers");
    expect((await notes.listFolders()).map((x) => [x.path, x.color])).toEqual([["Customers", "teal"]]);
    await notes.setFolderColor(f.id, null);
    expect((await notes.listFolders())[0].color).toBeNull();
  });
});

describe("Jira boards per folder (schema v7)", () => {
  it("links boards to a folder, keeps them across renames, and unlinks", async () => {
    const f = await notes.createFolder("", "Website");
    const web = { id: 1, name: "WEB board", projectKey: "WEB", projectName: "Website" };
    const ops = { id: 3, name: "Ops board", projectKey: "OPS", projectName: "Operations" };
    await notes.setFolderJiraBoards(f.id, [web, ops]);
    await notes.relocateFolder(f.id, "Site");
    expect((await notes.listFolders())[0]).toMatchObject({ path: "Site", jiraBoards: [web, ops] });
    await notes.setFolderJiraBoards(f.id, []);
    expect((await notes.listFolders())[0].jiraBoards).toEqual([]);
  });

  it("reads the single board 0.5.0 stored", async () => {
    const f = await notes.createFolder("", "Old");
    const web = { id: 1, name: "WEB board", projectKey: "WEB", projectName: "Website" };
    await ctx().sql.execute(`UPDATE folders SET jira_board = ? WHERE id = ?`, [JSON.stringify(web), f.id]);
    expect((await notes.listFolders())[0].jiraBoards).toEqual([web]);
  });
});

describe("folder icons (schema v8)", () => {
  it("stores an icon per folder, keeps it across renames, and removes it", async () => {
    const f = await notes.createFolder("", "Clients");
    await notes.setFolderIcon(f.id, "data:image/png;base64,AAAA");
    await notes.relocateFolder(f.id, "Customers");
    expect((await notes.listFolders())[0]).toMatchObject({ path: "Customers", icon: "data:image/png;base64,AAAA" });
    await notes.setFolderIcon(f.id, null);
    expect((await notes.listFolders())[0].icon).toBeNull();
  });
});

describe("vault sync", () => {
  it("indexes external files and assigns ids", async () => {
    await vault.writeText("Clients/Acme/Kickoff.md", "# Kickoff\nBudget talk");
    await vault.mkdir("Empty");
    await notes.syncVault();
    const list = await notes.listNotes();
    expect(list.map((n) => [n.path, n.title])).toEqual([["Clients/Acme/Kickoff.md", "Kickoff"]]);
    expect((await notes.listFolders()).map((f) => f.path)).toEqual(["Clients", "Clients/Acme", "Empty"]);
    const written = parseNote(await vault.readText("Clients/Acme/Kickoff.md"));
    expect(written.data.id).toBe(list[0].id);
    expect(written.body).toContain("Budget talk");
  });

  it("gives duplicated files a new id and drops deleted files", async () => {
    await vault.writeText("A.md", "---\nid: same\n---\nA");
    await vault.writeText("B.md", "---\nid: same\n---\nB");
    await notes.syncVault();
    const ids = (await notes.listNotes()).map((n) => n.id);
    expect(new Set(ids).size).toBe(2);
    await vault.remove("A.md");
    await notes.syncVault();
    expect((await notes.listNotes()).map((n) => n.path)).toEqual(["B.md"]);
  });

  it("ignores .trash and _attachments", async () => {
    await vault.writeText(".trash/x/old.md", "old");
    await vault.writeText("A/_attachments/readme.md", "x");
    await notes.syncVault();
    expect(await notes.listNotes()).toEqual([]);
  });
});

describe("note & folder CRUD", () => {
  it("creates unique names, renames and moves", async () => {
    const f = await notes.createFolder("", "Project");
    const n1 = await notes.createNote("Project");
    const n2 = await notes.createNote("Project");
    expect([n1.path, n2.path]).toEqual(["Project/Untitled.md", "Project/Untitled 2.md"]);
    expect(n1.folderId).toBe(f.id);

    const renamed = await notes.renameNote(n1.id, "Plan: v1");
    expect(renamed!.path).toBe("Project/Plan- v1.md");
    expect(await vault.exists("Project/Plan- v1.md")).toBe(true);

    const moved = await notes.moveNote(n2.id, "");
    expect(moved!.path).toBe("Untitled 2.md");
  });

  it("renaming a folder keeps folder ids and updates note paths", async () => {
    const f = await notes.createFolder("", "Old");
    const sub = await notes.createFolder("Old", "Sub");
    const n = await notes.createNote("Old/Sub", "Deep");
    const t = await todos.createTodo({ title: "in folder", folderId: f.id });
    await notes.relocateFolder(f.id, "New");
    expect((await notes.listFolders()).map((x) => [x.id, x.path])).toEqual([
      [f.id, "New"],
      [sub.id, "New/Sub"],
    ]);
    expect((await notes.getNoteMeta(n.id))!.path).toBe("New/Sub/Deep.md");
    await notes.syncVault(); // nothing should be lost after a full resync
    expect((await todos.getTodo(t.id))!.folderId).toBe(f.id);
    expect((await notes.getNoteMeta(n.id))!.path).toBe("New/Sub/Deep.md");
  });

  it("preserves custom frontmatter on save", async () => {
    await vault.writeText("N.md", "---\nid: n1\ntags: keep\n---\nold");
    await notes.syncVault();
    await saveNote("n1", "new body");
    const p = parseNote(await vault.readText("N.md"));
    expect(p.data).toMatchObject({ id: "n1", tags: "keep" });
    expect(p.body).toBe("new body");
  });

  it("saves attachments next to the note", async () => {
    await notes.createFolder("", "P");
    const n = await notes.createNote("P", "Note");
    const { rel, path } = await notes.saveAttachment(n.id, "screen shot.png", new Uint8Array([1, 2, 3]));
    expect(path).toBe("P/_attachments/screen shot.png");
    expect(rel).toBe("_attachments/screen%20shot.png");
  });

  it("moving a note takes its attachments along", async () => {
    await notes.createFolder("", "A");
    await notes.createFolder("", "B");
    const n = await notes.createNote("A", "Pics");
    const { rel } = await notes.saveAttachment(n.id, "shot.png", new Uint8Array([9]));
    await saveNote(n.id, `![shot](${rel}) and [site](https://example.com)`);
    await notes.moveNote(n.id, "B");
    expect(await vault.exists("B/_attachments/shot.png")).toBe(true);
    expect(await vault.exists("A/_attachments/shot.png")).toBe(false);
    expect((await notes.readNote(n.id))!.body).toBe("![shot](_attachments/shot.png) and [site](https://example.com)");
  });

  it("does not treat [[text]] as a link", async () => {
    const target = await notes.createNote("", "Roadmap");
    const src = await notes.createNote("", "Weekly");
    await saveNote(src.id, "See [[Roadmap]] for details");
    expect(await notes.backlinks(target.id)).toEqual([]);
  });
});

describe("attachmentUrl", () => {
  it("only gives images inside the notes folder that exist", async () => {
    vi.spyOn(vault, "fileUrl").mockImplementation((p: string) => `url:${p}`);
    await notes.createFolder("", "Acme");
    await notes.createFolder("Acme", "Sub");
    const n = await notes.createNote("Acme/Sub", "Page");
    await notes.saveAttachment(n.id, "cover photo.jpg", new Uint8Array([1]));
    await vault.writeBinary("Acme/logo.PNG", new Uint8Array([1]));
    await vault.writeBinary("Acme/Sub/_attachments/x.svg", new Uint8Array([1]));
    await vault.writeBinary("Acme/Sub/_attachments/x.html", new Uint8Array([1]));
    await vault.writeBinary(".trash/a/pic.png", new Uint8Array([1]));
    const url = (rel: string) => notes.attachmentUrl(n.id, rel);
    expect(await url("_attachments/cover%20photo.jpg")).toBe("url:Acme/Sub/_attachments/cover photo.jpg");
    expect(await url("_attachments/cover photo.jpg")).toBe("url:Acme/Sub/_attachments/cover photo.jpg");
    expect(await url("../logo.PNG")).toBe("url:Acme/logo.PNG");
    expect(await url("_attachments/missing.jpg")).toBeNull();
    expect(await url("_attachments/x.svg")).toBeNull();
    expect(await url("_attachments/x.html")).toBeNull();
    expect(await url("../../../../etc/pic.png")).toBeNull();
    expect(await url("../../.trash/a/pic.png")).toBeNull();
    expect(await url("/Acme/logo.PNG")).toBeNull();
    expect(await url("https://example.com/a.png")).toBeNull();
    expect(await url("%E0%A4%A")).toBeNull();
    expect(await notes.attachmentUrl("nope", "_attachments/cover%20photo.jpg")).toBeNull();
  });
});

describe("note front matter (writeNoteData)", () => {
  it("sets and removes keys, keeps the body and other keys", async () => {
    const n = await notes.createNote("", "Acme", "Body text");
    await notes.writeNoteData(n.id, { cover: "_attachments/cover.jpg", tags: ["a", "b"] });
    let opened = await notes.readNote(n.id);
    expect(opened!.data).toMatchObject({ id: n.id, cover: "_attachments/cover.jpg", tags: ["a", "b"] });
    expect(opened!.body).toBe("Body text");

    const written = await notes.writeNoteData(n.id, { cover: null });
    expect(written).not.toHaveProperty("cover");
    opened = await notes.readNote(n.id);
    expect(opened!.data).toMatchObject({ id: n.id, tags: ["a", "b"] });
    expect(opened!.data).not.toHaveProperty("cover");
  });

  it("refuses the app's own keys", async () => {
    const n = await notes.createNote("", "Acme");
    expect(() => notes.writeNoteData(n.id, { id: "other" })).toThrow(/id/);
    expect(() => notes.writeNoteData(n.id, { created: "x" })).toThrow(/created/);
    expect((await notes.readNote(n.id))!.data.id).toBe(n.id);
  });

  it("doesn't lose a body saved at the same time", async () => {
    const n = await notes.createNote("", "Acme", "old");
    // A slow disk, so both writes would read the file before either writes it.
    const readText = vault.readText.bind(vault);
    vault.readText = async (path: string) => {
      const text = await readText(path);
      await new Promise((r) => setTimeout(r, 10));
      return text;
    };
    await Promise.all([notes.writeNoteBody(n.id, "new body"), notes.writeNoteData(n.id, { icon: "🦇" })]);
    const opened = await notes.readNote(n.id);
    expect(opened!.body).toBe("new body");
    expect(opened!.data.icon).toBe("🦇");
  });
});

describe("todos", () => {
  it("completing a recurring todo spawns the next occurrence", async () => {
    const today = todayStr();
    const t = await todos.createTodo({ title: "Standup", dueDate: today, dueTime: "09:30", rrule: presetToRRule("daily", today) });
    const sub = await todos.createTodo({ title: "notes", parentId: t.id });
    await todos.setDone(sub.id, true);
    await todos.setDone(t.id, true);
    const all = await todos.listTodos();
    const next = all.find((x) => x.id !== t.id && !x.parentId && x.status === "todo")!;
    expect(next.dueDate).toBe(addDaysStr(today, 1));
    expect(next.dueTime).toBe("09:30");
    expect(next.status).toBe("todo");
    // subtasks are copied, reset to not-done
    expect((await todos.listSubtasks(next.id)).map((c) => [c.title, c.status])).toEqual([["notes", "todo"]]);
    expect((await todos.getTodo(t.id))!.rrule).toBeNull();
    expect((await todos.getTodo(t.id))!.completedAt).not.toBeNull();
  });

  it("clearing due date clears time; subtasks are counted", async () => {
    const t = await todos.createTodo({ title: "Parent", dueDate: "2026-10-01", dueTime: "10:00" });
    await todos.updateTodo(t.id, { dueDate: null });
    expect((await todos.getTodo(t.id))!.dueTime).toBeNull();
    const s = await todos.createTodo({ title: "Child", parentId: t.id });
    await todos.createTodo({ title: "Child 2", parentId: t.id });
    await todos.setDone(s.id, true);
    const p = (await todos.getTodo(t.id))!;
    expect([p.subtaskCount, p.subtaskDone]).toEqual([2, 1]);
  });

  it("moves completed todos to the Trash after N days, with their subtasks; restored ones get another N days", async () => {
    const t = await todos.createTodo({ title: "Old" });
    const sub = await todos.createTodo({ title: "Step", parentId: t.id });
    await todos.createTodo({ title: "Open" });
    await todos.setDone(t.id, true);
    expect(await todos.trashCompleted(7)).toBe(0);
    await sql.execute(`UPDATE todos SET completed_at = '2026-01-05T10:00:00.000Z' WHERE id = ?`, [t.id]);
    expect(await todos.trashCompleted(7)).toBe(1);
    expect((await todos.listTodos()).map((x) => x.title)).toEqual(["Open"]);
    const trash = await listTrash();
    expect(trash.map((x) => [x.kind, x.title])).toEqual([["todo", "Old"]]);

    // Restored now: it stays another 7 days, though it was completed long ago
    await restoreTrashItem(trash[0].id);
    expect((await todos.getTodo(sub.id))?.deletedAt).toBeNull();
    expect(await todos.trashCompleted(7)).toBe(0);
    expect(await todos.trashCompleted(7, new Date(Date.now() + 8 * 86400_000))).toBe(1);
  });

  it("v10 moves archived todos (with subtasks) to the Trash", async () => {
    const t = await todos.createTodo({ title: "Archived" });
    const sub = await todos.createTodo({ title: "Its step", parentId: t.id });
    const kept = await todos.createTodo({ title: "Not archived" });
    await todos.setDone(t.id, true);
    await sql.execute(`UPDATE todos SET archived_at = '2026-10-01T10:00:00.000Z' WHERE id = ?`, [t.id]);
    await sql.execute(`UPDATE meta SET value = '9' WHERE key = 'schema_version'`);
    await migrate(sql);
    expect((await todos.listTodos()).map((x) => x.id)).toEqual([kept.id]);
    const trash = await listTrash();
    expect(trash.map((x) => [x.title, x.deletedAt])).toEqual([["Archived", "2026-10-01T10:00:00.000Z"]]);
    await restoreTrashItem(trash[0].id);
    expect((await todos.listTodos()).map((x) => x.id).sort()).toEqual([t.id, sub.id, kept.id].sort());
    expect((await sql.select<{ n: number }>(`SELECT COUNT(*) AS n FROM todos WHERE archived_at IS NOT NULL`))[0].n).toBe(0);
  });

  it("links notes many-to-many and counts them", async () => {
    const a = await notes.createNote("", "A");
    const b = await notes.createNote("", "B");
    const t1 = await todos.createTodo({ title: "T1" });
    const t2 = await todos.createTodo({ title: "T2" });
    await todos.linkNote(t1.id, a.id);
    await todos.linkNote(t1.id, b.id);
    await todos.linkNote(t2.id, a.id);
    expect((await todos.getTodo(t1.id))!.noteCount).toBe(2);
    expect((await todos.todosForNote(a.id)).map((t) => t.title).sort()).toEqual(["T1", "T2"]);
    await todos.unlinkNote(t1.id, b.id);
    expect((await todos.notesForTodo(t1.id)).map((n) => n.title)).toEqual(["A"]);
  });
});

describe("inline todos", () => {
  it("creates todos from task lines and syncs both ways", async () => {
    const n = await notes.createNote("", "Meeting");
    const body = await saveNote(n.id, "# Actions\n- [ ] Send report\n- [x] Book room", { assignIds: true });
    const created = await todos.todosForNote(n.id);
    expect(created.map((t) => [t.title, t.status, t.sourceNoteId]).sort()).toEqual([
      ["Book room", "done", n.id],
      ["Send report", "todo", n.id],
    ]);
    expect(body).toMatch(/- \[ \] Send report \^t-[a-z0-9]+/);

    // App → note
    const report = created.find((t) => t.title === "Send report")!;
    await todos.setDone(report.id, true);
    expect((await notes.readNote(n.id))!.body).toContain(`- [x] Send report ^t-${report.id}`);
    await todos.updateTodo(report.id, { title: "Send final report" });
    expect((await notes.readNote(n.id))!.body).toContain(`Send final report ^t-${report.id}`);

    // Note → app
    const current = (await notes.readNote(n.id))!.body;
    await saveNote(n.id, current.replace(`- [x] Send final report`, `- [ ] Send the report`));
    const t = (await todos.getTodo(report.id))!;
    expect([t.title, t.status]).toEqual(["Send the report", "todo"]);
  });
});

describe("inline todos: editor save sequence", () => {
  it("does not duplicate a todo when the editor adds its marker after the first save", async () => {
    const n = await notes.createNote("", "Race");
    // 1. autosave fires before the editor has added a marker
    await saveNote(n.id, "- [ ] Call Jan");
    // 2. editor adds its own marker, next autosave
    await saveNote(n.id, "- [ ] Call Jan ^t-editor1");
    // 3. user keeps typing
    await saveNote(n.id, "- [ ] Call Jan ^t-editor1\n- [ ] ");
    const all = await todos.todosForNote(n.id);
    expect(all.map((t) => [t.id, t.title])).toEqual([["editor1", "Call Jan"]]);
  });

  it("ignores empty task lines the editor saves as <br />", async () => {
    const n = await notes.createNote("", "Empty");
    await saveNote(n.id, "- [ ] <br />\n* [ ] <br /> ^t-empty1");
    expect(await todos.todosForNote(n.id)).toEqual([]);
  });
});

describe("todo ⇄ subtask (setTodoParent)", () => {
  it("makes a todo a subtask at the end of the parent's subtasks, and standalone again", async () => {
    const p = await todos.createTodo({ title: "Parent", folderId: "f1" });
    const a = await todos.createTodo({ title: "A", parentId: p.id, folderId: "f1" });
    const loose = await todos.createTodo({ title: "Loose" });
    const before = await todos.setTodoParent(loose.id, p.id);
    expect(before).toEqual({ parentId: null, folderId: null, sortOrder: loose.sortOrder });
    expect((await todos.listSubtasks(p.id)).map((t) => t.title)).toEqual(["A", "Loose"]);
    // no folder → the parent's
    expect((await todos.getTodo(loose.id))!.folderId).toBe("f1");
    expect((await todos.getTodo(p.id))!.subtaskCount).toBe(2);

    // standalone again: keeps its folder
    await todos.setTodoParent(a.id, null);
    const freed = (await todos.getTodo(a.id))!;
    expect([freed.parentId, freed.folderId]).toEqual([null, "f1"]);
    expect((await todos.listSubtasks(p.id)).map((t) => t.title)).toEqual(["Loose"]);

    // undo puts back parent, folder and place
    await todos.restoreTodoParent(loose.id, before!);
    const back = (await todos.getTodo(loose.id))!;
    expect([back.parentId, back.folderId, back.sortOrder]).toEqual([null, null, loose.sortOrder]);
  });

  it("a subtask without a folder takes its old parent's when it becomes standalone", async () => {
    const p = await todos.createTodo({ title: "Parent", folderId: "f2" });
    const s = await todos.createTodo({ title: "Sub", parentId: p.id });
    await todos.setTodoParent(s.id, null);
    expect((await todos.getTodo(s.id))!.folderId).toBe("f2");
  });

  it("keeps subtasks one level deep", async () => {
    const p = await todos.createTodo({ title: "Parent" });
    const s = await todos.createTodo({ title: "Sub", parentId: p.id });
    const other = await todos.createTodo({ title: "Other" });
    await expect(todos.setTodoParent(p.id, p.id)).rejects.toThrow(/own subtask/);
    await expect(todos.setTodoParent(p.id, s.id)).rejects.toThrow(/one of its subtasks/);
    await expect(todos.setTodoParent(other.id, s.id)).rejects.toThrow(/can't have subtasks/);
    await expect(todos.setTodoParent(p.id, other.id)).rejects.toThrow(/subtasks of its own/);
    await expect(todos.setTodoParent(other.id, "missing")).rejects.toThrow(/gone/);
    await todos.deleteTodo(other.id);
    await expect(todos.setTodoParent(s.id, other.id)).rejects.toThrow(/gone/);
    // a subtask moves straight to another parent
    const q = await todos.createTodo({ title: "Q" });
    await todos.setTodoParent(s.id, q.id);
    expect((await todos.getTodo(s.id))!.parentId).toBe(q.id);
    expect(todos.subtaskRefusal({ id: "x", subtaskCount: 0 }, { id: "y", parentId: null, deletedAt: null })).toBeNull();
  });

  it("an inline todo keeps its note, and saving the note doesn't undo the move", async () => {
    const n = await notes.createNote("", "Meeting");
    const body = await saveNote(n.id, "- [ ] Send report", { assignIds: true });
    const [inline] = await todos.todosForNote(n.id);
    const p = await todos.createTodo({ title: "Parent" });
    await todos.setTodoParent(inline.id, p.id);
    await saveNote(n.id, body.replace("Send report", "Send the report"));
    const t = (await todos.getTodo(inline.id))!;
    expect([t.parentId, t.sourceNoteId, t.title]).toEqual([p.id, n.id, "Send the report"]);
  });
});

describe("search", () => {
  it("builds safe FTS queries", () => {
    expect(toFtsQuery(`budget "q3" OR`)).toBe(`"budget*" "q3*"`);
    expect(toFtsQuery("   ")).toBeNull();
  });

  it("finds notes and todos with filters", async () => {
    await notes.createFolder("", "Acme");
    const n = await notes.createNote("Acme", "Kickoff");
    await saveNote(n.id, "We discussed the budget for Q3");
    await todos.createTodo({ title: "Prepare budget sheet", priority: 1, dueDate: "2026-10-01" });
    await todos.createTodo({ title: "Unrelated", priority: 1 });

    const r = await search("budg");
    expect(r.notes.map((h) => h.note.title)).toEqual(["Kickoff"]);
    expect(r.notes[0].snippet).toContain("\u0001budget\u0002");
    expect(r.todos.map((h) => h.todo.title)).toEqual(["Prepare budget sheet"]);

    const onlyP1 = await search("", { ...EMPTY_FILTERS, priority: 1 });
    expect(onlyP1.todos.length).toBe(2);
    const inFolder = await search("budget", { ...EMPTY_FILTERS, folderPath: "Acme" });
    expect(inFolder.notes.length).toBe(1);
    expect(inFolder.todos.length).toBe(0);
  });
});

describe("trash & versions", () => {
  it("trashes and restores notes, keeping todo links", async () => {
    const n = await notes.createNote("", "Temp");
    const t = await todos.createTodo({ title: "linked" });
    await todos.linkNote(t.id, n.id);
    await notes.trashNote(n.id);
    expect(await notes.listNotes()).toEqual([]);
    expect((await todos.getTodo(t.id))!.noteCount).toBe(0);
    const [item] = await listTrash();
    await restoreTrashItem(item.id);
    expect((await notes.listNotes()).map((x) => x.id)).toEqual([n.id]);
    expect((await todos.getTodo(t.id))!.noteCount).toBe(1);
  });

  it("trashes folders and purges permanently", async () => {
    await notes.createFolder("", "Gone");
    await notes.createNote("Gone", "Inside");
    const f = (await notes.listFolders())[0];
    await notes.trashFolder(f.id);
    expect(await notes.listFolders()).toEqual([]);
    const [item] = await listTrash();
    await purgeTrashItem(item.id);
    expect(await listTrash()).toEqual([]);
    expect((await vault.list()).filter((e) => !e.isDir)).toEqual([]);
  });

  it("deletes and restores todos with subtasks", async () => {
    const p = await todos.createTodo({ title: "P" });
    await todos.createTodo({ title: "C", parentId: p.id });
    await todos.deleteTodo(p.id);
    expect(await todos.listTodos()).toEqual([]);
    const [item] = await listTrash();
    await restoreTrashItem(item.id);
    expect((await todos.listTodos()).length).toBe(2);
  });

  it("snapshots and restores versions", async () => {
    const n = await notes.createNote("", "V");
    await saveNote(n.id, "first");
    await saveNote(n.id, "second"); // snapshot of "first"
    const versions = await listVersions(n.id);
    expect(versions.map((v) => v.content)).toEqual(["first"]);
    await restoreVersion(versions[0]);
    expect((await notes.readNote(n.id))!.body).toBe("first");
    expect((await listVersions(n.id)).map((v) => v.content)).toContain("second");
  });
});

describe("@ links", () => {
  it("keep their text in sync when the note, todo or folder is renamed; count as backlinks and todo links", async () => {
    const f = await notes.createFolder("", "Clients");
    const plan = await notes.createNote("Clients", "Plan");
    const t = await todos.createTodo({ title: "Call Jan" });
    const log = await notes.createNote("", "Log");
    await saveNote(log.id, `See [Plan](forgor://note/${plan.id}), [Call Jan](forgor://todo/${t.id}) and [Clients](forgor://folder/${f.id}).\n\n[Plan](forgor://embed/${plan.id})`);

    expect((await notes.backlinks(plan.id)).map((n) => n.title)).toEqual(["Log"]);
    expect((await todos.notesForTodo(t.id)).map((n) => n.title)).toEqual(["Log"]);

    await notes.renameNote(plan.id, "Master plan");
    await todos.updateTodo(t.id, { title: "Call Jan [urgent]" });
    await notes.relocateFolder(f.id, "Customers");
    const body = (await notes.readNote(log.id))!.body;
    expect(body).toContain(`[Master plan](forgor://note/${plan.id})`);
    expect(body).toContain(`[Master plan](forgor://embed/${plan.id})`);
    expect(body).toContain(String.raw`[Call Jan \[urgent\]](forgor://todo/` + t.id + ")");
    expect(body).toContain(`[Customers](forgor://folder/${f.id})`);
    expect((await notes.backlinks(plan.id)).map((n) => n.title)).toEqual(["Log"]);
  });

});

describe("migrations from two windows", () => {
  it("tolerate a column that an interrupted run already added", async () => {
    await sql.execute(`UPDATE meta SET value = '2' WHERE key = 'schema_version'`); // v3 column exists already
    await migrate(sql);
    const [{ value }] = await sql.select<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema_version'`);
    expect(Number(value)).toBe(MIGRATIONS.length);
  });
});

describe("folder notes", () => {
  it("ensureFolderNote makes Acme/Acme.md once, also when asked twice at the same time", async () => {
    const f = await notes.createFolder("", "Acme");
    const [a, b] = await Promise.all([notes.ensureFolderNote(f.id), notes.ensureFolderNote(f.id)]);
    expect(a.id).toBe(b.id);
    expect(a.path).toBe("Acme/Acme.md");
    expect((await notes.getFolderNote(f.id))?.id).toBe(a.id);
  });

  it("renaming the folder renames its note only while folder notes are in use", async () => {
    const f = await notes.createFolder("", "Acme");
    await notes.ensureFolderNote(f.id);
    await notes.relocateFolder(f.id, "Beta");
    expect(await vault.exists("Beta/Acme.md")).toBe(true); // nobody uses folder notes: a normal note
    notes.setFolderNotesLookup(() => true);
    try {
      await notes.relocateFolder(f.id, "Gamma");
      expect(await vault.exists("Gamma/Gamma.md")).toBe(false); // it wasn't Beta's folder note (Beta/Acme.md)
      await notes.renameNote((await notes.listNotes())[0].id, "Gamma");
      await notes.relocateFolder(f.id, "Delta");
      expect(await vault.exists("Delta/Delta.md")).toBe(true);
      expect((await notes.getFolderNote(f.id))?.title).toBe("Delta");
    } finally {
      notes.setFolderNotesLookup(() => false);
    }
  });
});

describe("todo sources and events (schema v13)", () => {
  it("stores where a plugin's todo came from, finds it again and reports changes with who made them", async () => {
    const { onAppEvent } = await import("@/app/events");
    const seen: string[] = [];
    const stops = (["todo-completed", "todo-reopened", "todo-deleted"] as const).map((e) => onAppEvent(e, ({ todo, by }) => seen.push(`${e}:${todo.title}:${by}`)));
    const t = await todos.createTodo({ title: "Reply to Joa", source: { plugin: "slack-forgor", id: "C1/1700.1", url: "https://x.slack.com/archives/C1/p1700", label: "Slack" } });
    expect(t.source).toEqual({ plugin: "slack-forgor", id: "C1/1700.1", url: "https://x.slack.com/archives/C1/p1700", label: "Slack" });
    expect((await todos.findTodoBySource("slack-forgor", "C1/1700.1"))?.id).toBe(t.id);
    expect(await todos.findTodoBySource("gmail-forgor", "C1/1700.1")).toBeNull();
    // Too long a label is cut; an empty id is no source.
    const long = await todos.createTodo({ title: "x", source: { plugin: "p", id: "", url: null, label: null } });
    expect(long.source).toBeNull();
    await todos.setDone(t.id, true, { by: "slack-forgor" });
    await todos.setDone(t.id, false);
    await todos.deleteTodo(t.id);
    expect(await todos.findTodoBySource("slack-forgor", "C1/1700.1")).toBeNull();
    stops.forEach((s) => s());
    expect(seen).toEqual(["todo-completed:Reply to Joa:slack-forgor", "todo-reopened:Reply to Joa:null", "todo-deleted:Reply to Joa:null"]);
  });
});
