import { useQuery } from "@tanstack/react-query";
import type { PluginView } from "@/app/store";
import { queryClient } from "@/app/queries";
import { jira, type JiraAccount } from "@/platform/jira";
import {
  columnOf,
  paths,
  toBoardColumns,
  toBoardSprints,
  toIssue,
  toIssueTypes,
  transitionInto,
  type JiraBoardColumn,
  type JiraBoardRef,
  type JiraBoardSprint,
  type JiraIssue,
} from "@/lib/jira";
import { accountFor, accountId, transitionsQuery, useJiraAccounts } from "./state";

/**
 * A folder's board as a page (`board`, param: the folder id): everyone's
 * tickets, not only mine. Scrum boards: the open sprints and the backlog, and
 * the active sprint as columns. Kanban boards have no sprints: the list is
 * every ticket on the board, the columns the same tickets.
 */

export const boardView = (folderId: string): PluginView => ({ kind: "plugin", plugin: "jira", page: "board", param: folderId });

export interface BoardData {
  kind: "scrum" | "kanban";
  /** The board's project (new tickets go there). */
  projectKey: string | null;
  columns: JiraBoardColumn[];
  /** Scrum: the active sprints, then the future ones. */
  sprints: { sprint: JiraBoardSprint; issues: JiraIssue[] }[];
  /** Scrum: open tickets in no open sprint. Kanban: every ticket on the board. */
  backlog: JiraIssue[];
}

/** The most a list fetches (Jira pages them by 100). */
const MAX_ISSUES = 1000;

type Page = { issues: { key: string; fields: Record<string, unknown> }[]; total?: number; isLast?: boolean };

async function allPages(account: JiraAccount, path: (startAt: number) => string): Promise<JiraIssue[]> {
  const issues: JiraIssue[] = [];
  while (issues.length < MAX_ISSUES) {
    const r = await jira().get<Page>(account, path(issues.length));
    issues.push(...r.issues.map((i) => toIssue(i, account.site)));
    if (!r.issues.length || r.isLast || (r.total != null && issues.length >= r.total)) break;
  }
  return issues;
}

async function loadBoard(account: JiraAccount, boardId: number): Promise<BoardData> {
  const [info, config] = await Promise.all([jira().get<{ type?: string; location?: { projectKey?: string } }>(account, paths.board(boardId)), jira().get(account, paths.boardConfig(boardId))]);
  const columns = toBoardColumns(config);
  const projectKey = info.location?.projectKey ?? null;
  if (info.type !== "scrum") {
    // A kanban board with its backlog turned on has it as its first column: the list shows it, the board doesn't.
    return { kind: "kanban", projectKey, columns, sprints: [], backlog: await allPages(account, (at) => paths.boardAll(boardId, at)) };
  }
  const sprints = toBoardSprints(await jira().get(account, paths.boardSprints(boardId)));
  const [lists, backlog] = await Promise.all([
    Promise.all(sprints.map((s) => allPages(account, (at) => paths.sprintIssues(boardId, s.id, at)))),
    allPages(account, (at) => paths.backlog(boardId, at)),
  ]);
  return { kind: "scrum", projectKey, columns, sprints: sprints.map((sprint, i) => ({ sprint, issues: lists[i] })), backlog };
}

export const boardKey = (account: JiraAccount | null, boardId: number | undefined) => ["jira", account && accountId(account), "board-page", boardId];

export function useBoard(board: JiraBoardRef | null) {
  const accounts = useJiraAccounts();
  const account = board ? accountFor(board.site, accounts) : null;
  return useQuery({
    queryKey: boardKey(account, board?.id),
    enabled: !!account && !!board,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: 5 * 60_000,
    // While moves are on their way, a refresh (focus, timer, another change) would show them undone: keep what's shown, the last move refreshes it.
    queryFn: async () => (boardBusy(account!, board!.id) && queryClient.getQueryData<BoardData>(boardKey(account, board!.id))) || loadBoard(account!, board!.id),
  });
}

/** Columns a kanban board shows: its backlog column (when on) stays in the list. */
export function boardColumns(data: BoardData): JiraBoardColumn[] {
  return data.kind === "kanban" && data.columns.length > 1 && /^backlog$/i.test(data.columns[0].name) ? data.columns.slice(1) : data.columns;
}

/** The sprints the board tab shows: the picked ones still on the board, else the active ones. */
export function shownSprints(data: BoardData, picked: number[] = []): BoardData["sprints"] {
  const chosen = data.sprints.filter((s) => picked.includes(s.sprint.id));
  return chosen.length ? chosen : data.sprints.filter((s) => s.sprint.state === "active");
}

/** What the board tab shows: the shown sprints' tickets (scrum) or everything (kanban). */
export function boardIssues(data: BoardData, picked: number[] = []): JiraIssue[] {
  return data.kind === "kanban" ? data.backlog : shownSprints(data, picked).flatMap((s) => s.issues);
}

/** The board's filters (each empty = everyone / every status / the active sprints). */
export interface BoardFilter {
  /** Assignee account ids; "none" = unassigned. */
  people: string[];
  /** Status names. */
  statuses: string[];
  /** Sprint ids (scrum, board tab). */
  sprints: number[];
}
export const NO_FILTER: BoardFilter = { people: [], statuses: [], sprints: [] };

export function matchFilter(f: BoardFilter, i: JiraIssue): boolean {
  if (f.people.length && !f.people.includes(i.assigneeId ?? "none")) return false;
  if (f.statuses.length && !f.statuses.includes(i.status)) return false;
  return true;
}

/** A swimlane: a parent and its sub-tasks, or (parent null) every other ticket. */
export interface Lane {
  parent: { key: string; summary: string } | null;
  /** The parent's own ticket when the board has it (its status, assignee). */
  issue: JiraIssue | null;
  issues: JiraIssue[];
}

/**
 * Like Jira's "Subtasks" swimlanes: every parent with sub-tasks among `issues`
 * gets a lane of its own (in the board's order, by the parent or else its
 * first sub-task) and isn't a card itself; the rest is one last lane. Without
 * sub-tasks there's just that one.
 */
export function swimlanes(issues: JiraIssue[], all: JiraIssue[]): Lane[] {
  const lanes = new Map<string, Lane>();
  const order = new Map<string, number>();
  issues.forEach((i, n) => {
    if (i.subtask && i.parent) {
      let lane = lanes.get(i.parent.key);
      if (!lane) {
        lane = { parent: i.parent, issue: all.find((x) => x.key === i.parent!.key) ?? null, issues: [] };
        lanes.set(i.parent.key, lane);
        order.set(i.parent.key, n);
      }
      lane.issues.push(i);
    }
  });
  issues.forEach((i, n) => {
    if (lanes.has(i.key)) order.set(i.key, Math.min(order.get(i.key)!, n));
  });
  const rest = issues.filter((i) => !lanes.has(i.key) && !(i.subtask && i.parent));
  const parents = [...lanes.values()].sort((a, b) => order.get(a.parent!.key)! - order.get(b.parent!.key)!);
  return [...parents, { parent: null, issue: null, issues: rest }];
}

// ---------------------------------------------------------------- changes

/**
 * Where dragged tickets go: a board column (their status) or a list (a
 * sprint, or `sprintId: null` for the backlog; a kanban board's list too),
 * placed right before `before` or, when it's the last, right after `after`
 * (the visible neighbours where they were dropped; none: the order stays).
 */
export type DropTarget =
  | { kind: "column"; column: JiraBoardColumn; before: string | null; after: string | null }
  | { kind: "list"; sprintId: number | null; before: string | null; after: string | null };

/** The list a ticket is in: a sprint's id, or null (backlog, a kanban board's list). */
export function listOf(data: BoardData, key: string): number | null | undefined {
  for (const s of data.sprints) if (s.issues.some((i) => i.key === key)) return s.sprint.id;
  return data.backlog.some((i) => i.key === key) ? null : undefined;
}

/** Puts `moved` into `list` before `before` / after `after` (else at the end). */
function place(list: JiraIssue[], moved: JiraIssue[], before: string | null, after: string | null): JiraIssue[] {
  const rest = list.filter((i) => !moved.some((m) => m.key === i.key));
  let at = before ? rest.findIndex((i) => i.key === before) : -1;
  if (at < 0 && after) {
    const a = rest.findIndex((i) => i.key === after);
    if (a >= 0) at = a + 1;
  }
  if (at < 0) at = rest.length;
  return [...rest.slice(0, at), ...moved, ...rest.slice(at)];
}

/**
 * The board as it will be after the move (shown at once, before Jira has
 * answered). A column move changes the status to the column's first status
 * (Jira's answer corrects it) and reorders the ticket within its own sprint.
 */
export function applyMove(data: BoardData, keys: string[], target: DropTarget): BoardData {
  const all = [...data.sprints.flatMap((s) => s.issues), ...data.backlog];
  const moved = keys.map((k) => all.find((i) => i.key === k)).filter((i): i is JiraIssue => !!i);
  if (!moved.length) return data;
  if (target.kind === "list") {
    const into = (id: number | null, list: JiraIssue[]) => (id === target.sprintId ? place(list, moved, target.before, target.after) : list.filter((i) => !keys.includes(i.key)));
    return { ...data, sprints: data.sprints.map((s) => ({ ...s, issues: into(s.sprint.id, s.issues) })), backlog: into(null, data.backlog) };
  }
  const statusId = target.column.statusIds[0];
  const changed = moved.map((i) => (columnOf(i, [target.column]) === 0 || !statusId ? i : { ...i, statusId }));
  const reorder = (list: JiraIssue[]) => {
    if (!list.some((i) => keys.includes(i.key))) return list;
    const here = changed.filter((m) => list.some((i) => i.key === m.key));
    const sameList = [target.before, target.after].some((k) => k && list.some((i) => i.key === k));
    if (sameList) return place(list, here, target.before, target.after);
    return list.map((i) => here.find((m) => m.key === i.key) ?? i);
  };
  return { ...data, sprints: data.sprints.map((s) => ({ ...s, issues: reorder(s.issues) })), backlog: reorder(data.backlog) };
}

/** Rank body: before the next ticket, or after the previous one; null when there's nothing to rank against. */
export function rankBody(keys: string[], before: string | null, after: string | null) {
  if (before && !keys.includes(before)) return { issues: keys, rankBeforeIssue: before };
  if (after && !keys.includes(after)) return { issues: keys, rankAfterIssue: after };
  return null;
}

/** Per board: the changes still being sent, one after another, and how many. */
const queues = new Map<string, { tail: Promise<void>; pending: number }>();

/**
 * Shows `next` at once, then makes the changes in Jira after the board's
 * earlier ones (several quick drags each stay where they were dropped, and
 * none is undone by another's refresh). Jira's answer replaces the board
 * once nothing is waiting any more, also after a failure (which shows the
 * board as Jira has it, without undoing the other moves).
 */
async function optimistically(account: JiraAccount, boardId: number, next: (d: BoardData) => BoardData, work: () => Promise<void>) {
  const key = boardKey(account, boardId);
  const id = JSON.stringify(key);
  // A refresh still on its way would put the old board back over this move.
  await queryClient.cancelQueries({ queryKey: key });
  const now = queryClient.getQueryData<BoardData>(key);
  if (now) queryClient.setQueryData(key, next(now));
  const queue = queues.get(id) ?? { tail: Promise.resolve(), pending: 0 };
  queues.set(id, queue);
  queue.pending++;
  const run = queue.tail.then(work);
  queue.tail = run.catch(() => {});
  try {
    await run;
  } finally {
    if (--queue.pending === 0) {
      queues.delete(id);
      await queryClient.invalidateQueries({ queryKey: ["jira"] });
    } else {
      // Keep the moves still waiting on screen: no refresh until they're sent.
      await queryClient.cancelQueries({ queryKey: key });
    }
  }
}

/** Whether the board still has changes on their way to Jira (its refreshes would show them undone). */
const boardBusy = (account: JiraAccount, boardId: number) => (queues.get(JSON.stringify(boardKey(account, boardId)))?.pending ?? 0) > 0;

/** Why a ticket can't go into a column (its workflow has no way there), or null. */
export async function blockedFrom(account: JiraAccount, issue: JiraIssue, column: JiraBoardColumn): Promise<string | null> {
  if (columnOf(issue, [column]) === 0) return null;
  const transitions = await queryClient.fetchQuery(transitionsQuery(account, issue));
  return transitionInto(transitions, column) ? null : `${issue.key} can't move to ${column.name}: its workflow has no way there.`;
}

/** Moves tickets (a drag, or the right-click menu): into another sprint/the backlog, another column (status), and/or another place in the order. */
export async function moveIssues(account: JiraAccount, boardId: number, data: BoardData, keys: string[], target: DropTarget) {
  const send = (method: "POST" | "PUT", path: string, body: unknown) => jira().send(account, method, path, body);
  const all = [...data.sprints.flatMap((s) => s.issues), ...data.backlog];
  const issues = keys.map((k) => all.find((i) => i.key === k)).filter((i): i is JiraIssue => !!i);
  if (!issues.length) return;
  // A status change can be refused by the workflow: find that out before anything changes
  // (the drag already knew, so this is normally the cached answer, no wait).
  if (target.kind === "column") {
    const reasons = (await Promise.all(issues.map((i) => blockedFrom(account, i, target.column)))).filter(Boolean);
    if (reasons.length) throw new Error(reasons.join(" "));
  }
  await optimistically(account, boardId, (d) => applyMove(d, keys, target), async () => {
    const rank = rankBody(keys, target.before, target.after);
    if (target.kind === "list") {
      const leaving = keys.filter((k) => listOf(data, k) !== target.sprintId);
      if (leaving.length && target.sprintId !== null) {
        // Into a sprint: Jira ranks in the same call.
        await send("POST", paths.toSprint(target.sprintId), { issues: leaving, ...(rank && rank.issues.length === leaving.length ? rank : {}) });
        if (rank && rank.issues.length !== leaving.length) await send("PUT", paths.rank(), rank);
        return;
      }
      if (leaving.length && data.kind === "scrum") await send("POST", paths.toBacklog(), { issues: leaving });
      if (rank) await send("PUT", paths.rank(), rank);
      return;
    }
    for (const i of issues) {
      if (columnOf(i, [target.column]) === 0) continue;
      // Asked now, not from the cache: an earlier move in the queue may have changed its status.
      const t = transitionInto(await queryClient.fetchQuery({ ...transitionsQuery(account, i), staleTime: 0 }), target.column);
      if (t) await send("POST", paths.transitions(i.key), { transition: { id: t.id } });
    }
    if (rank) await send("PUT", paths.rank(), rank);
  });
}

/** The ticket types the board's project can create ("Task" first). */
export const issueTypesQuery = (account: JiraAccount, projectKey: string) => ({
  queryKey: ["jira", accountId(account), "issue-types", projectKey],
  staleTime: 30 * 60_000,
  queryFn: async () => toIssueTypes(await jira().get(account, paths.issueTypes(projectKey))),
});

export function useIssueTypes(account: JiraAccount | null, projectKey: string | null) {
  return useQuery({
    ...(account && projectKey ? issueTypesQuery(account, projectKey) : { queryKey: ["jira", null, "issue-types", projectKey], queryFn: () => [] }),
    enabled: !!account && !!projectKey,
  });
}

/**
 * A new ticket on the board, in a sprint (`sprintId`) or the backlog / a
 * kanban board (null); made in a board column other than where new tickets
 * start, it then moves into that column. Answers its key.
 */
export async function createIssue(account: JiraAccount, data: BoardData, fields: { summary: string; typeId: string }, sprintId: number | null, column?: JiraBoardColumn): Promise<string> {
  if (!data.projectKey) throw new Error("This board has no project to create tickets in.");
  const created = await jira().send<{ key?: string }>(account, "POST", paths.createIssue(), {
    fields: { project: { key: data.projectKey }, summary: fields.summary, issuetype: { id: fields.typeId } },
  });
  const key = created?.key;
  if (!key) throw new Error("Jira didn't say which ticket it made.");
  try {
    if (sprintId !== null) await jira().send(account, "POST", paths.toSprint(sprintId), { issues: [key] });
    if (column) {
      // Its first status is the workflow's; only Jira knows it, so ask which status changes it has.
      const t = transitionInto(await queryClient.fetchQuery(transitionsQuery(account, { key, status: "" })), column);
      const fresh = toIssue(await jira().get<{ key: string; fields: Record<string, unknown> }>(account, paths.issue(key)), account.site);
      if (t && columnOf(fresh, [column]) !== 0) await jira().send(account, "POST", paths.transitions(key), { transition: { id: t.id } });
    }
  } finally {
    await queryClient.invalidateQueries({ queryKey: ["jira"] });
  }
  return key;
}
