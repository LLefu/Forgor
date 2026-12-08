import { PRIORITY_LABELS, type Folder, type Todo, type TodoSource } from "@/data/types";
import type { Item } from "@/plugins/items";
import type { ItemRole } from "@/plugins/types";
import { addDaysStr } from "@/lib/dates";
import { minutesOf, type WorkEntry } from "@/lib/workLog";

/**
 * The Overview's data, kept pure: every open thing (Forgor's todos and the
 * plugins' items: tickets, pull requests, mail, Slack) as one kind of row,
 * which client (top-level folder) it belongs to, what waits on the user,
 * and the sorting, grouping and filtering of the list.
 */

export const TODOS = "todos";
/** The rail's "No client" entry (a client id no folder has). */
export const NO_CLIENT = "~none";

export interface WorkRow {
  /** Unique across sources: "<source>:<id>". */
  uid: string;
  /**
   * "todos" or the plugin's id. A todo a plugin made counts under that plugin (2.1.1: Slack Forgor's todos
   * are with Slack Forgor in the source filter and groups); "todos" is only the user's own.
   */
  source: string;
  /** The todo's or item's own id. */
  id: string;
  /** Todos only (the user's own and those a plugin made): the todo's id. */
  todoId: string | null;
  sourceName: string;
  title: string;
  key: string | null;
  status: string | null;
  role: ItemRole | null;
  done: boolean;
  doneAt: string | null;
  needsMe: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  dueDate: string | null;
  estimateMin: number | null;
  /** Forgor's scale: 1 urgent, 2 high, 3 medium, 4 none; null = unknown. */
  priority: 1 | 2 | 3 | 4 | null;
  /** The source's own name for it ("Highest", "P2 · High"). */
  priorityLabel: string | null;
  folderId: string | null;
  /** The top-level folder (the client) it belongs to. */
  clientId: string | null;
  url: string | null;
  /** Todos a plugin made from something of its own: where from (a tag on the row; searched too). */
  todoSource: TodoSource | null;
  /** Open subtasks: their parent's uid (drawn indented under it, never on their own). */
  parentUid: string | null;
  open: () => void;
  /** Todos only: tick it off (or untick). */
  complete?: (done: boolean) => void;
}

/** A plugin's own priority for a row (`overviewPriority`): lower rank = more important. */
export interface PluginRank {
  rank: number;
  label: string | null;
  tooltip: string | null;
}

/** Finished work stays visible (with "Show done") for this long. */
export const DONE_DAYS = 7;

/** A folder id → its top-level folder's id (the client). */
export function clientOf(folders: Folder[]): (folderId: string | null | undefined) => string | null {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const topByPath = new Map(folders.filter((f) => !f.path.includes("/")).map((f) => [f.path, f.id]));
  return (id) => {
    const f = id ? byId.get(id) : undefined;
    return f ? (topByPath.get(f.path.split("/")[0]) ?? null) : null;
  };
}

/** The folder and everything below it. */
export function inClient(folders: Folder[], clientId: string): Set<string> {
  const top = folders.find((f) => f.id === clientId);
  if (!top) return new Set();
  return new Set(folders.filter((f) => f.path === top.path || f.path.startsWith(`${top.path}/`)).map((f) => f.id));
}

const recent = (iso: string | null | undefined, today: string) => !!iso && iso.slice(0, 10) >= addDaysStr(today, -DONE_DAYS);

/** A Slack message link (a todo made from a Slack message usually means someone waits for an answer). */
const SLACK_LINK = /https?:\/\/[\w.-]*slack\.com\/\S+/i;

/**
 * Todos as rows: open ones, and ones finished in the last week. A todo waits
 * on the user when it's due today or earlier, or links to a Slack message.
 * Open subtasks of those come along with `parentUid` set (drawn under their
 * parent by `withSubtasks`, left out of counts and filters).
 */
export function todoRows(
  todos: Todo[],
  folders: Folder[],
  today: string,
  actions: { open: (id: string) => void; complete: (id: string, done: boolean) => void },
  /** A plugin's name (for todos a plugin made); null = unknown (the todo's source label then). */
  pluginName: (id: string) => string | null = () => null,
): WorkRow[] {
  const client = clientOf(folders);
  const top = todos.filter((t) => !t.deletedAt && !t.parentId && (!t.completedAt || recent(t.completedAt, today)));
  const shownParents = new Set(top.map((t) => t.id));
  const subs = todos.filter((t) => !t.deletedAt && !t.completedAt && !!t.parentId && shownParents.has(t.parentId)).sort((a, b) => a.sortOrder - b.sortOrder);
  return [...top, ...subs]
    .map((t) => ({
      uid: `${TODOS}:${t.id}`,
      source: t.source?.plugin ?? TODOS,
      sourceName: t.source ? (pluginName(t.source.plugin) ?? t.source.label ?? t.source.plugin) : "Todos",
      id: t.id,
      todoId: t.id,
      title: t.title || "Untitled",
      key: null,
      status: t.completedAt ? "Done" : t.status === "in_progress" ? "In progress" : t.status === "waiting" ? "Waiting" : t.status === "blocked" ? "Blocked" : null,
      role: null,
      done: !!t.completedAt,
      doneAt: t.completedAt,
      needsMe: !t.completedAt && ((!!t.dueDate && t.dueDate <= today) || SLACK_LINK.test(t.title) || SLACK_LINK.test(t.description ?? "")),
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      dueDate: t.dueDate,
      estimateMin: t.estimateMin,
      priority: t.priority,
      priorityLabel: PRIORITY_LABELS[t.priority] ?? null,
      folderId: t.folderId,
      clientId: client(t.folderId),
      url: null,
      todoSource: t.source,
      parentUid: t.parentId ? `${TODOS}:${t.parentId}` : null,
      open: () => actions.open(t.id),
      complete: (done: boolean) => actions.complete(t.id, done),
    }));
}

/**
 * The plugins' items as rows (finished ones only while recent). An item a
 * todo was made from (the todo's `source`: same plugin and id) is left out
 * while that todo exists: the todo stands for it.
 */
export function itemRows(items: Item[], folders: Folder[], today: string, todos: Todo[] = []): WorkRow[] {
  const client = clientOf(folders);
  const mirrored = new Set(todos.filter((t) => !t.deletedAt && t.source).map((t) => `${t.source!.plugin}:${t.source!.id}`));
  return items
    .filter((i) => (!i.done || recent(i.doneAt, today)) && !mirrored.has(`${i.source}:${i.id}`))
    .map((i) => ({
      uid: `${i.source}:${i.id}`,
      source: i.source,
      sourceName: i.sourceName,
      id: i.id,
      todoId: null,
      title: i.title || "Untitled",
      key: i.key ?? null,
      status: i.status ?? null,
      role: i.role ?? null,
      done: !!i.done,
      doneAt: i.doneAt ?? null,
      needsMe: !i.done && !!i.needsMe,
      createdAt: i.createdAt ?? null,
      updatedAt: i.updatedAt ?? null,
      dueDate: i.dueDate ?? null,
      estimateMin: i.estimateMin ?? null,
      priority: i.priority ?? null,
      priorityLabel: i.priorityLabel ?? null,
      folderId: i.folderId ?? null,
      clientId: client(i.folderId),
      url: i.url ?? null,
      todoSource: null,
      parentUid: null,
      open: () => i.open(),
    }));
}

export type Sort = "due" | "updated" | "created" | "title";

export type Group = "client" | "source" | "none";
export const GROUPS: { value: Group; label: string }[] = [
  { value: "client", label: "Group by client" },
  { value: "source", label: "Group by source" },
  { value: "none", label: "No groups" },
];

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
/** Newest first; missing last. */
const byNewest = (a: string | null, b: string | null) => (a === b ? 0 : !a ? 1 : !b ? -1 : b.localeCompare(a));

/**
 * `ranks` (a plugin's priority, the Overview's sort choice next to the default):
 * ranked rows first, lowest rank first, then the rest as usual; done work still last.
 */
export function sortRows(rows: WorkRow[], sort: Sort, ranks?: Record<string, PluginRank> | null): WorkRow[] {
  const out = [...rows];
  out.sort((a, b) => {
    // What waits on the user first, done work last.
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (ranks) {
      const ra = ranks[a.uid]?.rank;
      const rb = ranks[b.uid]?.rank;
      if (ra !== rb) return ra === undefined ? 1 : rb === undefined ? -1 : ra - rb;
    }
    if (a.needsMe !== b.needsMe) return a.needsMe ? -1 : 1;
    if (sort === "due") {
      if (a.dueDate !== b.dueDate) return !a.dueDate ? 1 : !b.dueDate ? -1 : a.dueDate.localeCompare(b.dueDate);
      return byNewest(a.updatedAt, b.updatedAt);
    }
    if (sort === "updated") return byNewest(a.updatedAt, b.updatedAt) || byText(a.title, b.title);
    if (sort === "created") return byNewest(a.createdAt, b.createdAt) || byText(a.title, b.title);
    return byText(a.title, b.title);
  });
  return out;
}

export interface Filters {
  /** Only this client (top-level folder id); null = all. */
  client: string | null;
  /** Only these sources; empty = all. */
  sources: string[];
  showDone: boolean;
  text: string;
}

const matches = (r: WorkRow, q: string) => r.title.toLowerCase().includes(q) || (r.key ?? "").toLowerCase().includes(q) || sourceText(r).includes(q);

/** `NO_CLIENT` as the client: only rows without one. A parent matches the text when one of its open subtasks does. */
export function filterRows(rows: WorkRow[], f: Filters): WorkRow[] {
  const q = f.text.trim().toLowerCase();
  const subMatch = q ? subtaskMatches(rows, q) : new Set<string>();
  return rows.filter(
    (r) =>
      !r.parentUid &&
      (f.showDone || !r.done) &&
      (!f.client || (f.client === NO_CLIENT ? !r.clientId : r.clientId === f.client)) &&
      (!f.sources.length || f.sources.includes(r.source)) &&
      (!q || matches(r, q) || subMatch.has(r.uid)),
  );
}

/** Parents (uids) with an open subtask matching the search text: they open while searching. */
export function subtaskMatches(rows: WorkRow[], text: string): Set<string> {
  const q = text.trim().toLowerCase();
  const out = new Set<string>();
  if (q) for (const r of rows) if (r.parentUid && matches(r, q)) out.add(r.parentUid);
  return out;
}

/** A todo's source tag as searched: its label and the plugin's id ("Slack", "slack-forgor"). */
const sourceText = (r: WorkRow) => (r.todoSource ? `${r.todoSource.label ?? ""} ${r.todoSource.plugin}`.toLowerCase() : "");

/**
 * Each row followed by its open subtasks (from `all`, in their own order) while `open(uid)` says its subtasks
 * show (folded by default, 2.1.1), as `{ row, depth, subs }`; `subs` = how many open subtasks a row has.
 */
export function withSubtasks(rows: WorkRow[], all: WorkRow[], open: (uid: string) => boolean = () => true): { row: WorkRow; depth: number; subs: number }[] {
  const subs = new Map<string, WorkRow[]>();
  for (const r of all) if (r.parentUid) subs.set(r.parentUid, [...(subs.get(r.parentUid) ?? []), r]);
  return rows.flatMap((row) => {
    const own = row.done ? [] : (subs.get(row.uid) ?? []);
    return [{ row, depth: 0, subs: own.length }, ...(own.length && open(row.uid) ? own : []).map((sub) => ({ row: sub, depth: 1, subs: 0 }))];
  });
}

export interface RowGroup {
  key: string;
  label: string;
  rows: WorkRow[];
}

/** Todos first, then the other sources by name. */
const bySource = (a: WorkRow, b: WorkRow) => Number(b.source === TODOS) - Number(a.source === TODOS) || byText(a.sourceName, b.sourceName);

/**
 * Groups in a stable order: clients by name (no client last), sources with todos first.
 * Within a client the rows go by source (todos, then tickets, pull requests…), done ones still last;
 * within a source they keep the order they came in (sortRows).
 */
export function groupRows(rows: WorkRow[], group: Group, clientName: (id: string) => string, keepOrder = false): RowGroup[] {
  if (group === "none") return [{ key: "all", label: "", rows }];
  const groups = new Map<string, RowGroup>();
  for (const r of rows) {
    const key = group === "client" ? (r.clientId ?? "") : r.source;
    const label = group === "client" ? (r.clientId ? clientName(r.clientId) : "No client") : r.sourceName;
    const g = groups.get(key) ?? { key, label, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  }
  // A column sort (the label row) keeps its order within the groups.
  if (group === "client" && !keepOrder) for (const g of groups.values()) g.rows.sort((a, b) => Number(a.done) - Number(b.done) || bySource(a, b));
  return [...groups.values()].sort((a, b) =>
    group === "client" ? Number(a.key === "") - Number(b.key === "") || byText(a.label, b.label) : Number(b.key === TODOS) - Number(a.key === TODOS) || byText(a.label, b.label),
  );
}

/** The label row's columns that sort (2.1.1). */
export type Column = "key" | "title" | "rank" | "client" | "status" | "estimate" | "due";
export interface ColumnSort {
  by: Column;
  desc: boolean;
}

/** Click on a column's label: sort by it, again reversed, a third time back to the default order (null). */
export function nextColumnSort(current: ColumnSort | null, by: Column): ColumnSort | null {
  if (current?.by !== by) return { by, desc: false };
  return current.desc ? null : { by, desc: true };
}

/**
 * Sorted by one column (the label row): rows without a value last either way, done work still last,
 * then the default order for ties.
 */
export function sortByColumn(rows: WorkRow[], sort: ColumnSort, ctx: { ranks?: Record<string, PluginRank> | null; clientName: (id: string) => string; status: (r: WorkRow) => string }): WorkRow[] {
  const value = (r: WorkRow): string | number | null => {
    switch (sort.by) {
      case "key":
        return r.key || null;
      case "title":
        return r.title;
      case "rank":
        return ctx.ranks?.[r.uid]?.rank ?? null;
      case "client":
        return r.clientId ? ctx.clientName(r.clientId) : null;
      case "status":
        return ctx.status(r) || null;
      case "estimate":
        return r.estimateMin || null;
      case "due":
        return r.dueDate;
    }
  };
  const base = sortRows(rows, "due");
  const order = new Map(base.map((r, i) => [r.uid, i]));
  return base.sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    const va = value(a);
    const vb = value(b);
    if (va !== vb) {
      if (va === null) return 1;
      if (vb === null) return -1;
      const c = typeof va === "number" && typeof vb === "number" ? va - vb : byText(String(va), String(vb));
      if (c) return sort.desc ? -c : c;
    }
    return order.get(a.uid)! - order.get(b.uid)!;
  });
}

/** A whole word or phrase in text, case-insensitive ("Acme" in "acme.nl" and "ACME-12", not in "Acmeshop"). */
const hasWord = (text: string, word: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s_-]+")}(?![\\p{L}\\p{N}])`, "iu").test(text);

/**
 * The client a row without one is probably about (2.1.1): a client's name (≥ 3 letters) as a whole word
 * in its title, key or the source's own hints (a channel, a sender). None when two clients match, except
 * when one name contains the other ("Acme Shop" over "Acme"): then the longer.
 */
export function suggestClient<F extends { id: string; path: string }>(texts: (string | null | undefined)[], clients: F[]): F | null {
  const text = texts.filter(Boolean).join("\n");
  if (!text) return null;
  const found = clients.filter((c) => {
    const name = c.path.split("/").pop()?.trim() ?? "";
    return name.replace(/[^\p{L}\p{N}]/gu, "").length >= 3 && hasWord(text, name);
  });
  if (found.length <= 1) return found[0] ?? null;
  const name = (c: F) => (c.path.split("/").pop() ?? "").toLowerCase();
  const longest = [...found].sort((a, b) => name(b).length - name(a).length)[0];
  return found.every((c) => c === longest || hasWord(name(longest), name(c))) ? longest : null;
}

/** Attended minutes per client in these work log entries (subfolders count for their client). */
export function minutesPerClient(entries: WorkEntry[], folders: Folder[]): Map<string | null, number> {
  const client = clientOf(folders);
  const out = new Map<string | null, number>();
  for (const e of entries) {
    if (!e.attended) continue;
    const c = client(e.folderId);
    out.set(c, (out.get(c) ?? 0) + minutesOf(e));
  }
  return out;
}

/** Work that runs by itself and was seen in the last few minutes (an agent or a script going on now). */
export function runningNow(entries: WorkEntry[], now: number, withinMs = 3 * 60_000): WorkEntry[] {
  // One line per thing: a thread's previous run ended moments ago, and would otherwise show next to its new one.
  const latest = new Map<string, WorkEntry>();
  for (const e of entries) {
    if (e.attended || now - Date.parse(e.end) > withinMs) continue;
    const key = `${e.source}|${e.ref ?? e.title}`;
    const had = latest.get(key);
    if (!had || Date.parse(e.start) > Date.parse(had.start)) latest.set(key, e);
  }
  return [...latest.values()];
}

/** What the user spent the most time on (by subject), most first. */
export function topSubjects(entries: WorkEntry[], limit = 8): { key: string; title: string; ref: string | null; minutes: number }[] {
  const per = new Map<string, { key: string; title: string; ref: string | null; minutes: number }>();
  for (const e of entries) {
    if (!e.attended) continue;
    const key = `${e.source}|${e.kind}|${e.ref ?? e.title}`;
    const s = per.get(key) ?? { key, title: e.title, ref: e.ref, minutes: 0 };
    s.minutes += minutesOf(e);
    s.title = e.title;
    per.set(key, s);
  }
  return [...per.values()].sort((a, b) => b.minutes - a.minutes).slice(0, limit);
}
