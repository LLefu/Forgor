import { useQuery } from "@tanstack/react-query";
import type { PluginView } from "@/app/store";
import { jira, type JiraAccount } from "@/platform/jira";
import { paths, toBoardColumns, toBoardSprints, toIssue, type JiraBoardColumn, type JiraBoardRef, type JiraBoardSprint, type JiraIssue } from "@/lib/jira";
import { accountFor, accountId, useJiraAccounts } from "./state";

/**
 * A folder's board as a page (`board`, param: the folder id): everyone's
 * tickets, not only mine. Scrum boards: the open sprints and the backlog, and
 * the active sprint as columns. Kanban boards have no sprints: the list is
 * every ticket on the board, the columns the same tickets.
 */

export const boardView = (folderId: string): PluginView => ({ kind: "plugin", plugin: "jira", page: "board", param: folderId });

export interface BoardData {
  kind: "scrum" | "kanban";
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
  const [info, config] = await Promise.all([jira().get<{ type?: string }>(account, paths.board(boardId)), jira().get(account, paths.boardConfig(boardId))]);
  const columns = toBoardColumns(config);
  if (info.type !== "scrum") {
    // A kanban board with its backlog turned on has it as its first column: the list shows it, the board doesn't.
    return { kind: "kanban", columns, sprints: [], backlog: await allPages(account, (at) => paths.boardAll(boardId, at)) };
  }
  const sprints = toBoardSprints(await jira().get(account, paths.boardSprints(boardId)));
  const [lists, backlog] = await Promise.all([
    Promise.all(sprints.map((s) => allPages(account, (at) => paths.sprintIssues(boardId, s.id, at)))),
    allPages(account, (at) => paths.backlog(boardId, at)),
  ]);
  return { kind: "scrum", columns, sprints: sprints.map((sprint, i) => ({ sprint, issues: lists[i] })), backlog };
}

export function useBoard(board: JiraBoardRef | null) {
  const accounts = useJiraAccounts();
  const account = board ? accountFor(board.site, accounts) : null;
  return useQuery({
    queryKey: ["jira", account && accountId(account), "board-page", board?.id],
    enabled: !!account && !!board,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: 5 * 60_000,
    queryFn: () => loadBoard(account!, board!.id),
  });
}

/** Columns a kanban board shows: its backlog column (when on) stays in the list. */
export function boardColumns(data: BoardData): JiraBoardColumn[] {
  return data.kind === "kanban" && data.columns.length > 1 && /^backlog$/i.test(data.columns[0].name) ? data.columns.slice(1) : data.columns;
}

/** What the board tab shows: the active sprints' tickets (scrum) or everything (kanban). */
export function boardIssues(data: BoardData): JiraIssue[] {
  return data.kind === "kanban" ? data.backlog : data.sprints.filter((s) => s.sprint.state === "active").flatMap((s) => s.issues);
}
