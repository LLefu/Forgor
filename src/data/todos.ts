import { ctx, emitChange } from "./context";
import type { NoteMeta, Priority, Todo, TodoSource, TodoStatus } from "./types";
import { emitAppEvent } from "@/app/events";
import { newId, nowIso } from "@/lib/utils";
import { addDaysStr, shouldTrash, todayStr } from "@/lib/dates";
import { nextOccurrence } from "@/lib/recurrence";
import { setTaskChecked, setTaskText } from "@/lib/inlineTodos";
import { readNote, renameMentionsEverywhere, writeNoteBody } from "./notes";
import { differenceInCalendarDays, parseISO } from "date-fns";

interface TodoRow {
  rid: number;
  id: string;
  title: string;
  description: string;
  status: TodoStatus;
  priority: number;
  due_date: string | null;
  due_time: string | null;
  start_date: string | null;
  estimate_min: number | null;
  rrule: string | null;
  recur_from_completion: number;
  parent_id: string | null;
  folder_id: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  deleted_at: string | null;
  source_note_id: string | null;
  source_plugin: string | null;
  source_id: string | null;
  source_url: string | null;
  source_label: string | null;
  note_count: number;
  subtask_count: number;
  subtask_done: number;
}

const SELECT = `
  SELECT t.*,
    (SELECT COUNT(*) FROM todo_note_links l JOIN notes n ON n.id = l.note_id WHERE l.todo_id = t.id) AS note_count,
    (SELECT COUNT(*) FROM todos s WHERE s.parent_id = t.id AND s.deleted_at IS NULL) AS subtask_count,
    (SELECT COUNT(*) FROM todos s WHERE s.parent_id = t.id AND s.deleted_at IS NULL AND s.status = 'done') AS subtask_done
  FROM todos t`;

function toTodo(r: TodoRow): Todo {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    status: r.status,
    priority: r.priority as Priority,
    dueDate: r.due_date,
    dueTime: r.due_time,
    startDate: r.start_date,
    estimateMin: r.estimate_min,
    rrule: r.rrule,
    recurFromCompletion: !!r.recur_from_completion,
    parentId: r.parent_id,
    folderId: r.folder_id,
    sortOrder: r.sort_order,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    completedAt: r.completed_at,
    deletedAt: r.deleted_at,
    sourceNoteId: r.source_note_id,
    source: r.source_plugin && r.source_id ? { plugin: r.source_plugin, id: r.source_id, url: r.source_url, label: r.source_label } : null,
    noteCount: Number(r.note_count ?? 0),
    subtaskCount: Number(r.subtask_count ?? 0),
    subtaskDone: Number(r.subtask_done ?? 0),
  };
}

// ---------------------------------------------------------------- queries

/** All todos not in the Trash (done ones too, until trashCompleted moves them). */
export async function listTodos(): Promise<Todo[]> {
  const rows = await ctx().sql.select<TodoRow>(`${SELECT} WHERE t.deleted_at IS NULL ORDER BY t.sort_order`);
  return rows.map(toTodo);
}

export async function getTodo(id: string): Promise<Todo | null> {
  const rows = await ctx().sql.select<TodoRow>(`${SELECT} WHERE t.id = ?`, [id]);
  return rows[0] ? toTodo(rows[0]) : null;
}

/** The todo a plugin made from its thing `id` (not in the Trash; done ones too), newest first. */
export async function findTodoBySource(plugin: string, id: string): Promise<Todo | null> {
  const rows = await ctx().sql.select<TodoRow>(`${SELECT} WHERE t.source_plugin = ? AND t.source_id = ? AND t.deleted_at IS NULL ORDER BY t.created_at DESC`, [plugin, id]);
  return rows[0] ? toTodo(rows[0]) : null;
}

export async function listSubtasks(parentId: string): Promise<Todo[]> {
  const rows = await ctx().sql.select<TodoRow>(`${SELECT} WHERE t.parent_id = ? AND t.deleted_at IS NULL ORDER BY t.sort_order`, [
    parentId,
  ]);
  return rows.map(toTodo);
}

// ---------------------------------------------------------------- create / update

export type TodoInput = Partial<
  Pick<
    Todo,
    | "title"
    | "description"
    | "status"
    | "priority"
    | "dueDate"
    | "dueTime"
    | "startDate"
    | "estimateMin"
    | "rrule"
    | "recurFromCompletion"
    | "parentId"
    | "folderId"
    | "sourceNoteId"
    | "source"
  >
> & { id?: string };

/** Who made a change, for the todo events: a plugin's id, or null for the user / Forgor itself. */
export interface ChangeOpts {
  fromNote?: boolean;
  by?: string | null;
}

function validSource(s: TodoSource | null | undefined): TodoSource | null {
  if (!s || typeof s.plugin !== "string" || !s.plugin || typeof s.id !== "string" || !s.id) return null;
  const text = (v: unknown, max: number) => (typeof v === "string" && v ? v.slice(0, max) : null);
  return { plugin: s.plugin, id: s.id.slice(0, 500), url: text(s.url, 2000), label: text(s.label, 40) };
}

async function nextSortOrder(): Promise<number> {
  const [{ m }] = await ctx().sql.select<{ m: number | null }>(`SELECT MAX(sort_order) AS m FROM todos`);
  return (m ?? 0) + 1;
}

export async function createTodo(input: TodoInput): Promise<Todo> {
  const { sql } = ctx();
  const id = input.id ?? newId();
  const now = nowIso();
  const status = input.status ?? "todo";
  const source = validSource(input.source);
  await sql.execute(
    `INSERT INTO todos (id, title, description, status, priority, due_date, due_time, start_date, estimate_min, rrule,
       recur_from_completion, parent_id, folder_id, sort_order, created_at, updated_at, completed_at, source_note_id,
       source_plugin, source_id, source_url, source_label)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      (input.title ?? "").trim() || "Untitled",
      input.description ?? "",
      status,
      input.priority ?? 4,
      input.dueDate ?? null,
      input.dueDate ? (input.dueTime ?? null) : null,
      input.startDate ?? null,
      input.estimateMin ?? null,
      input.rrule ?? null,
      input.recurFromCompletion ? 1 : 0,
      input.parentId ?? null,
      input.folderId ?? null,
      await nextSortOrder(),
      now,
      now,
      status === "done" ? now : null,
      input.sourceNoteId ?? null,
      source?.plugin ?? null,
      source?.id ?? null,
      source?.url ?? null,
      source?.label ?? null,
    ],
  );
  await reindex(id);
  if (input.sourceNoteId) await linkNote(id, input.sourceNoteId, { silent: true });
  emitChange("todos");
  return (await getTodo(id))!;
}

const COLUMN: Record<string, string> = {
  title: "title",
  description: "description",
  status: "status",
  priority: "priority",
  dueDate: "due_date",
  dueTime: "due_time",
  startDate: "start_date",
  estimateMin: "estimate_min",
  rrule: "rrule",
  recurFromCompletion: "recur_from_completion",
  parentId: "parent_id",
  folderId: "folder_id",
  sortOrder: "sort_order",
  sourceNoteId: "source_note_id",
};

export type TodoPatch = Partial<Omit<TodoInput, "id">> & { sortOrder?: number };

const SOURCE_COLUMNS = ["source_plugin", "source_id", "source_url", "source_label"] as const;

/**
 * Update fields. Changing status to/from "done" goes through completion logic
 * (recurrence, completed_at, inline note sync).
 */
export async function updateTodo(id: string, patch: TodoPatch, opts: ChangeOpts = {}): Promise<Todo | null> {
  const before = await getTodo(id);
  if (!before) return null;
  const { status, source: newSource, ...rest } = patch;
  if (rest.dueDate === null) rest.dueTime = null;

  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  for (const [k, v] of Object.entries(rest)) {
    const col = COLUMN[k];
    if (!col) continue;
    sets.push(`${col} = ?`);
    params.push(typeof v === "boolean" ? (v ? 1 : 0) : ((v ?? null) as string | number | null));
  }
  if (newSource !== undefined) {
    const s = validSource(newSource);
    const values = [s?.plugin ?? null, s?.id ?? null, s?.url ?? null, s?.label ?? null];
    SOURCE_COLUMNS.forEach((c, i) => {
      sets.push(`${c} = ?`);
      params.push(values[i]);
    });
  }
  if (status && status !== before.status) {
    sets.push(`status = ?`);
    params.push(status);
  }
  if (sets.length) {
    sets.push(`updated_at = ?`);
    params.push(nowIso(), id);
    await ctx().sql.execute(`UPDATE todos SET ${sets.join(", ")} WHERE id = ?`, params);
    await reindex(id);
  }

  if (status && status !== before.status && (status === "done" || before.status === "done")) {
    await onCompletionChange(id, status === "done", opts);
  }
  if (rest.title !== undefined && rest.title !== before.title && before.sourceNoteId && !opts.fromNote) {
    await pushToNote(before.sourceNoteId, (md) => setTaskText(md, id, rest.title!));
  }
  if (rest.title !== undefined && rest.title !== before.title) await renameMentionsEverywhere(["todo"], id, rest.title);
  emitChange("todos");
  return getTodo(id);
}

export function setDone(id: string, done: boolean, opts: ChangeOpts = {}) {
  return updateTodo(id, { status: done ? "done" : "todo" }, opts);
}

async function onCompletionChange(id: string, done: boolean, opts: ChangeOpts) {
  const { sql } = ctx();
  await sql.execute(`UPDATE todos SET completed_at = ? WHERE id = ?`, [done ? nowIso() : null, id]);
  const todo = (await getTodo(id))!;
  emitAppEvent(done ? "todo-completed" : "todo-reopened", { todo, by: opts.by ?? null });
  if (todo.sourceNoteId && !opts.fromNote) {
    await pushToNote(todo.sourceNoteId, (md) => setTaskChecked(md, id, done));
  }
  if (done && todo.rrule) await spawnNextOccurrence(todo);
}

/**
 * Why `todo` can't become a subtask of `parent`, or null when it can. Subtasks are one level deep:
 * a todo with subtasks of its own can't go under another, nor under a subtask; never under itself.
 */
export function subtaskRefusal(todo: Pick<Todo, "id" | "subtaskCount">, parent: Pick<Todo, "id" | "parentId" | "deletedAt"> | null): string | null {
  if (!parent || parent.deletedAt) return "That todo is gone.";
  if (parent.id === todo.id) return "A todo can't be its own subtask.";
  if (parent.parentId) return parent.parentId === todo.id ? "That todo is one of its subtasks." : "Subtasks can't have subtasks of their own.";
  if (todo.subtaskCount > 0) return "It has subtasks of its own (subtasks are one level deep).";
  return null;
}

/**
 * Makes a todo a subtask of `parentId` (at the end of its subtasks), or a standalone todo again (null).
 * Rules: `subtaskRefusal` (throws with its reason). A todo without a folder takes the parent's: becoming
 * a subtask, the one it goes under; becoming standalone, the one it was under. Inline todos keep their
 * note (saveNote never touches `parent_id`). Returns what it was before, so the caller can undo.
 */
export async function setTodoParent(id: string, parentId: string | null): Promise<{ parentId: string | null; folderId: string | null; sortOrder: number } | null> {
  const todo = await getTodo(id);
  if (!todo || todo.deletedAt) return null;
  const before = { parentId: todo.parentId, folderId: todo.folderId, sortOrder: todo.sortOrder };
  if (todo.parentId === parentId) return before;
  let folderId = todo.folderId;
  if (parentId) {
    const parent = await getTodo(parentId);
    const why = subtaskRefusal(todo, parent);
    if (why) throw new Error(why);
    folderId ??= parent!.folderId;
  } else if (todo.parentId) {
    folderId ??= (await getTodo(todo.parentId))?.folderId ?? null;
  }
  await ctx().sql.execute(`UPDATE todos SET parent_id = ?, folder_id = ?, sort_order = ?, updated_at = ? WHERE id = ?`, [
    parentId,
    folderId,
    await nextSortOrder(),
    nowIso(),
    id,
  ]);
  emitChange("todos");
  return before;
}

/** Undoes `setTodoParent` with what it returned. */
export async function restoreTodoParent(id: string, before: { parentId: string | null; folderId: string | null; sortOrder: number }): Promise<void> {
  const todo = await getTodo(id);
  if (!todo || todo.deletedAt) return;
  if (before.parentId) {
    const parent = await getTodo(before.parentId);
    if (subtaskRefusal(todo, parent)) return;
  }
  await ctx().sql.execute(`UPDATE todos SET parent_id = ?, folder_id = ?, sort_order = ?, updated_at = ? WHERE id = ?`, [
    before.parentId,
    before.folderId,
    before.sortOrder,
    nowIso(),
    id,
  ]);
  emitChange("todos");
}

/** When a recurring todo is completed, create the next instance. */
async function spawnNextOccurrence(t: Todo) {
  const today = todayStr();
  const anchor = t.recurFromCompletion ? today : (t.dueDate ?? today);
  let next = nextOccurrence(t.rrule!, anchor);
  // Skip past occurrences so an overdue daily todo doesn't respawn as overdue.
  while (next && !t.recurFromCompletion && next < today) next = nextOccurrence(t.rrule!, next);
  if (!next) return;
  let startDate: string | null = null;
  if (t.startDate && t.dueDate) {
    startDate = addDaysStr(next, differenceInCalendarDays(parseISO(t.startDate), parseISO(t.dueDate)));
  }
  const clone = await createTodo({
    title: t.title,
    description: t.description,
    priority: t.priority,
    dueDate: next,
    dueTime: t.dueTime,
    startDate,
    estimateMin: t.estimateMin,
    rrule: t.rrule,
    recurFromCompletion: t.recurFromCompletion,
    folderId: t.folderId,
    parentId: t.parentId,
  });
  // The completed instance no longer repeats; the clone carries the rule.
  await ctx().sql.execute(`UPDATE todos SET rrule = NULL WHERE id = ?`, [t.id]);
  // Subtasks come along, reset to not-done, so the next occurrence starts fresh.
  for (const sub of await listSubtasks(t.id)) {
    await createTodo({ title: sub.title, description: sub.description, priority: sub.priority, parentId: clone.id, folderId: t.folderId, estimateMin: sub.estimateMin });
  }
  for (const n of await notesForTodo(t.id)) await linkNote(clone.id, n.id, { silent: true });
}

/** Apply a markdown transform to the source note of an inline todo. */
async function pushToNote(noteId: string, transform: (md: string) => string | null) {
  const note = await readNote(noteId).catch(() => null);
  if (!note) return;
  const updated = transform(note.body);
  if (updated !== null) await writeNoteBody(noteId, updated);
}

async function reindex(id: string) {
  const { sql } = ctx();
  const rows = await sql.select<{ rid: number; title: string; description: string; deleted_at: string | null }>(
    `SELECT rid, title, description, deleted_at FROM todos WHERE id = ?`,
    [id],
  );
  if (!rows[0]) return;
  await sql.execute(`DELETE FROM todos_fts WHERE docid = ?`, [rows[0].rid]);
  if (!rows[0].deleted_at) {
    await sql.execute(`INSERT INTO todos_fts (docid, title, description) VALUES (?, ?, ?)`, [
      rows[0].rid,
      rows[0].title,
      rows[0].description,
    ]);
  }
}

// ---------------------------------------------------------------- delete / restore

export async function deleteTodo(id: string, opts: ChangeOpts = {}): Promise<void> {
  const { sql } = ctx();
  const t = await getTodo(id);
  if (!t) return;
  const now = nowIso();
  const ids = [id, ...(await listSubtasks(id)).map((s) => s.id)];
  for (const tid of ids) {
    await sql.execute(`UPDATE todos SET deleted_at = ? WHERE id = ?`, [now, tid]);
    await reindex(tid);
  }
  await sql.execute(`INSERT INTO trash (id, kind, title, payload, deleted_at) VALUES (?, 'todo', ?, ?, ?)`, [
    newId(),
    t.title,
    JSON.stringify(ids),
    now,
  ]);
  emitChange("todos", "trash");
  emitAppEvent("todo-deleted", { todo: t, by: opts.by ?? null });
}

/** Back from the Trash; `restored_at` keeps a completed one out of trashCompleted for another N days. */
export async function restoreTodos(ids: string[]): Promise<void> {
  const now = nowIso();
  for (const id of ids) {
    await ctx().sql.execute(`UPDATE todos SET deleted_at = NULL, restored_at = ? WHERE id = ?`, [now, id]);
    await reindex(id);
  }
  emitChange("todos");
}

export async function purgeTodos(ids: string[]): Promise<void> {
  const { sql } = ctx();
  for (const id of ids) {
    const rows = await sql.select<{ rid: number }>(`SELECT rid FROM todos WHERE id = ?`, [id]);
    if (rows[0]) await sql.execute(`DELETE FROM todos_fts WHERE docid = ?`, [rows[0].rid]);
    await sql.execute(`DELETE FROM todos WHERE id = ?`, [id]);
    await sql.execute(`DELETE FROM todo_note_links WHERE todo_id = ?`, [id]);
  }
}

/**
 * Move todos completed more than `days` ago to the Trash (with their
 * subtasks), counted from when they were restored if that is later. Returns
 * how many were moved.
 */
export async function trashCompleted(days: number, now = new Date()): Promise<number> {
  const rows = await ctx().sql.select<{ id: string; completed_at: string | null; restored_at: string | null }>(
    `SELECT id, completed_at, restored_at FROM todos WHERE status = 'done' AND deleted_at IS NULL AND parent_id IS NULL`,
  );
  let n = 0;
  for (const r of rows) {
    if (shouldTrash(r.completed_at, r.restored_at, now, days)) {
      await deleteTodo(r.id);
      n++;
    }
  }
  return n;
}

// ---------------------------------------------------------------- note links (many-to-many)

export async function linkNote(todoId: string, noteId: string, opts: { silent?: boolean } = {}): Promise<void> {
  await ctx().sql.execute(`INSERT OR IGNORE INTO todo_note_links (todo_id, note_id) VALUES (?, ?)`, [todoId, noteId]);
  if (!opts.silent) emitChange("todos", "notes");
}

export async function unlinkNote(todoId: string, noteId: string): Promise<void> {
  await ctx().sql.execute(`DELETE FROM todo_note_links WHERE todo_id = ? AND note_id = ?`, [todoId, noteId]);
  emitChange("todos", "notes");
}

export async function notesForTodo(todoId: string): Promise<NoteMeta[]> {
  const rows = await ctx().sql.select<{ id: string; path: string; title: string; folder_id: string | null; created_at: string; updated_at: string }>(
    `SELECT n.id, n.path, n.title, n.folder_id, n.created_at, n.updated_at FROM todo_note_links l
     JOIN notes n ON n.id = l.note_id WHERE l.todo_id = ? ORDER BY n.title COLLATE NOCASE`,
    [todoId],
  );
  return rows.map((r) => ({ id: r.id, path: r.path, title: r.title, folderId: r.folder_id, createdAt: r.created_at, updatedAt: r.updated_at }));
}

export async function todosForNote(noteId: string): Promise<Todo[]> {
  const rows = await ctx().sql.select<TodoRow>(
    `${SELECT} JOIN todo_note_links l ON l.todo_id = t.id WHERE l.note_id = ? AND t.deleted_at IS NULL ORDER BY t.status = 'done', t.sort_order`,
    [noteId],
  );
  return rows.map(toTodo);
}
