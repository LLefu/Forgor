import { useIsFetching, useQueries, useQuery, type Query } from "@tanstack/react-query";
import { useUI, type PluginView } from "@/app/store";
import { usePluginEnabled } from "../host";
import { queryClient, useFolders } from "@/app/queries";
import type { Folder } from "@/data/types";
import { jira, type JiraAccount } from "@/platform/jira";
import {
  MY_DONE_JQL,
  MY_OPEN_JQL,
  MY_RECENT_JQL,
  SPRINT_SCHEMA,
  paths,
  toComment,
  toEditMeta,
  toIssue,
  toTransitions,
  toUser,
  type AdfNode,
  type JiraAttachment,
  type JiraBoardRef,
  type JiraComment,
  type JiraIssue,
  type JiraSprint,
  type JiraUser,
} from "@/lib/jira";

/**
 * Jira at runtime: the connected accounts and the queries. Each account is an
 * email + API token on one site (a second email, or a second site, is another
 * account); lists are fetched per account and shown together, each ticket
 * tagged with its site. Jira is remote, so its queries are left out of the
 * "refresh everything on every local change" rule (app/queries.ts); they
 * refresh after a minute, on window focus and every few minutes instead.
 */

const NO_ACCOUNTS: JiraAccount[] = [];

/** The accounts, while the plugin is on. */
export function useJiraAccounts(): JiraAccount[] {
  const enabled = usePluginEnabled("jira");
  const accounts = useUI((s) => s.settings.jiraAccounts);
  return enabled ? accounts : NO_ACCOUNTS;
}

/** The accounts, outside React. */
export const jiraAccounts = () => useUI.getState().settings.jiraAccounts;

/** Unique per account; the keychain entry's name too. */
export const accountId = (a: JiraAccount) => `${a.email} @ ${a.site}`;
const host = (site: string) => site.replace(/^https?:\/\//, "");

/** The account for a site (a board linked before 1.3.2 has none: the first account's). */
export function accountFor(site: string | null | undefined, accounts = jiraAccounts()): JiraAccount | null {
  if (!site) return accounts[0] ?? null;
  return accounts.find((a) => a.site === site || host(a.site) === site) ?? null;
}

/**
 * How a ticket is named in panel params, notifications and items: its key on
 * the first account's site (as before there were several), `KEY@host` on the
 * others.
 */
export function issueRef(issue: { key: string; site: string }, accounts = jiraAccounts()): string {
  return !accounts.length || issue.site === accounts[0].site || !issue.site ? issue.key : `${issue.key}@${host(issue.site)}`;
}

export function parseIssueRef(ref: string): { key: string; site: string | null } {
  const at = ref.indexOf("@");
  return at < 0 ? { key: ref, site: null } : { key: ref.slice(0, at), site: `https://${ref.slice(at + 1)}` };
}

const REMOTE = { staleTime: 60_000, refetchOnWindowFocus: true, refetchInterval: 5 * 60_000 } as const;

function get<T>(account: JiraAccount, path: string) {
  return jira().get<T>(account, path);
}

/** The overview page (main menu → Jira). */
export const overviewView: PluginView = { kind: "plugin", plugin: "jira", page: "overview" };

/** The page of a ticket (`issue`, param: its ref). */
export const issueView = (issue: { key: string; site: string } | string): PluginView => ({ kind: "plugin", plugin: "jira", page: "issue", param: typeof issue === "string" ? issue : issueRef(issue) });

/** Opens a ticket's page: in a preview tab, unless `preview: false` (a middle click). */
export function openIssue(issue: { key: string; site: string } | string, { preview = true } = {}) {
  useUI.getState().setView(issueView(issue), { preview });
}

/** Save the accounts; the first is also kept as `jiraAccount`, so going back to 1.3.1 keeps it. */
async function saveAccounts(accounts: JiraAccount[]) {
  const ui = useUI.getState();
  await ui.updateSetting("jiraAccounts", accounts);
  await ui.updateSetting("jiraAccount", accounts[0] ?? null);
}

/** Connect an account (connecting the same email on the same site again replaces it). */
export async function connectJira(site: string, email: string, token: string) {
  const account = await jira().connect(site, email, token);
  const others = jiraAccounts().filter((a) => accountId(a) !== accountId(account));
  const old = jiraAccounts().findIndex((a) => accountId(a) === accountId(account));
  await saveAccounts(old < 0 ? [...others, account] : [...others.slice(0, old), account, ...others.slice(old)]);
  // Reset, not remove: lists already on screen (the sidebar count) must load again, not stay empty.
  await queryClient.resetQueries({ queryKey: ["jira"] });
  // The items list (Overview, search) was read before connecting: read it again now, not a minute later.
  void queryClient.invalidateQueries({ queryKey: ["plugin-items"] });
  return account;
}

export async function disconnectJira(account: JiraAccount) {
  await jira().disconnect(account);
  await saveAccounts(jiraAccounts().filter((a) => accountId(a) !== accountId(account)));
  queryClient.removeQueries({ queryKey: ["jira"] });
}

/** What the list pages need of a query (several accounts or boards together). */
export interface IssuesResult {
  data: JiraIssue[] | undefined;
  isLoading: boolean;
  isSuccess: boolean;
  isFetching: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

type Result = { data?: JiraIssue[]; isLoading: boolean; isSuccess: boolean; isFetching: boolean; error: unknown; refetch: () => Promise<unknown> };

/**
 * Several lists as one: a ticket in two once, last updated first. The lists
 * that loaded are shown even when another failed (its error comes along).
 */
function merged(results: Result[]): IssuesResult {
  const byRef = new Map<string, JiraIssue>();
  for (const r of results) for (const i of r.data ?? []) byRef.set(`${i.site} ${i.key}`, i);
  const loading = results.some((r) => r.isLoading);
  const anyData = results.some((r) => r.isSuccess);
  return {
    data: !loading && (anyData || !results.length) ? [...byRef.values()].sort((a, b) => b.updated.localeCompare(a.updated)) : undefined,
    isLoading: loading,
    isSuccess: !loading && results.every((r) => r.isSuccess),
    isFetching: results.some((r) => r.isFetching),
    error: results.find((r) => r.error)?.error ?? null,
    refetch: () => Promise.all(results.map((r) => r.refetch())),
  };
}

/** Everything assigned to me on every account (open, or also done in the last 30 days). */
export function useMyIssues(withDone: boolean): IssuesResult {
  const accounts = useJiraAccounts();
  return useQueries({ queries: accounts.map((a) => ({ ...myIssuesQuery(a, withDone), ...REMOTE })), combine: merged });
}

/** The query behind useMyIssues for one account, also fetched by the notification check. */
export function myIssuesQuery(account: JiraAccount, withDone: boolean) {
  return {
    queryKey: ["jira", accountId(account), "mine", withDone],
    queryFn: async () => {
      const issues: JiraIssue[] = [];
      let token: string | undefined;
      // Up to 500; the search pages with a token.
      for (let page = 0; page < 5; page++) {
        const r = await get<{ issues: { key: string; fields: Record<string, unknown> }[]; nextPageToken?: string; isLast?: boolean }>(
          account,
          paths.search(withDone ? MY_RECENT_JQL : MY_OPEN_JQL, token),
        );
        issues.push(...r.issues.map((i) => toIssue(i, account.site)));
        token = r.nextPageToken;
        if (!token || r.isLast) break;
      }
      return issues;
    },
  };
}

/** My tickets resolved in the last 7 days (one page is plenty). */
export function myDoneIssuesQuery(account: JiraAccount) {
  return {
    queryKey: ["jira", accountId(account), "done-recently"],
    queryFn: async () => {
      const r = await get<{ issues: { key: string; fields: Record<string, unknown> }[] }>(account, paths.search(MY_DONE_JQL));
      return r.issues.map((i) => toIssue(i, account.site));
    },
  };
}

/**
 * My tickets on a folder's boards, together: one request per board (cached
 * per board, with the board's account), merged.
 */
export function useBoardsIssues(boards: JiraBoardRef[], withDone = false): IssuesResult {
  const accounts = useJiraAccounts();
  return useQueries({
    queries: boards.map((b) => {
      const account = accountFor(b.site, accounts);
      return {
        queryKey: ["jira", account && accountId(account), "board", b.id, withDone],
        enabled: !!account,
        ...REMOTE,
        queryFn: async () => {
          if (!account) throw new Error(`Not connected to ${b.site ? host(b.site) : "Jira"}`);
          const r = await get<{ issues: { key: string; fields: Record<string, unknown> }[] }>(account, paths.boardIssues(b.id, withDone));
          return r.issues.map((i) => toIssue(i, account.site));
        },
      };
    }),
    combine: merged,
  });
}

/** The account a ticket reference is on; a bare key is looked for on each account in turn. */
async function findIssue(ref: string): Promise<JiraIssue> {
  const { key, site } = parseIssueRef(ref);
  const accounts = site ? [accountFor(site)].filter((a): a is JiraAccount => !!a) : jiraAccounts();
  if (!accounts.length) throw new Error(site ? `Not connected to ${host(site)}` : "Not connected to Jira");
  let error: unknown = null;
  for (const a of accounts) {
    try {
      const sprintField = await queryClient.fetchQuery(sprintFieldQuery(a)).catch(() => null);
      return toIssue(await get(a, paths.issue(key, sprintField)), a.site, sprintField);
    } catch (e) {
      error ??= e;
    }
  }
  throw error;
}

/** The site's sprint field id (a custom field; null on sites without Jira Software). Asked once per run. */
function sprintFieldQuery(account: JiraAccount) {
  return {
    queryKey: ["jira", accountId(account), "sprint-field"],
    staleTime: Infinity,
    queryFn: async () => {
      const fields = await get<{ id: string; schema?: { custom?: string } }[]>(account, paths.fields());
      return fields.find((f) => f.schema?.custom === SPRINT_SCHEMA)?.id ?? null;
    },
  };
}

export function useIssue(ref: string | null) {
  const accounts = useJiraAccounts();
  return useQuery({
    queryKey: ["jira", "issue", ref, accounts.map(accountId)],
    enabled: accounts.length > 0 && !!ref,
    ...REMOTE,
    queryFn: () => findIssue(ref!),
  });
}

/** Every query about one ticket (the ticket, its comments, what can be edited…): they're keyed with its key or ref. */
const aboutIssue = (ref: string) => {
  const { key } = parseIssueRef(ref);
  return (q: Query) => q.queryKey[0] === "jira" && q.queryKey.some((k) => k === key || k === ref);
};

/** The page's Refresh: the ticket and everything shown with it (a new comment too, not only the fields). */
export const refreshIssue = (ref: string) => queryClient.invalidateQueries({ predicate: aboutIssue(ref) });

/** Something about the ticket is being fetched (Refresh's spinner). */
export const useIssueRefreshing = (ref: string) => useIsFetching({ predicate: aboutIssue(ref) }) > 0;

/** The panel's query for a ticket's comments (also fetched by the chat). */
export function commentsQuery(account: JiraAccount, key: string) {
  return {
    queryKey: ["jira", accountId(account), "comments", key],
    queryFn: async (): Promise<JiraComment[]> => {
      const r = await get<{ comments: { id: string; author?: unknown; created?: string; body?: unknown }[] }>(account, paths.comments(key));
      return r.comments.map(toComment);
    },
  };
}

export function useComments(issue: JiraIssue | null) {
  const accounts = useJiraAccounts();
  const account = issue ? accountFor(issue.site, accounts) : null;
  return useQuery({
    queryKey: ["jira", account && accountId(account), "comments", issue?.key],
    queryFn: () => commentsQuery(account!, issue!.key).queryFn(),
    enabled: !!account && !!issue,
    ...REMOTE,
  });
}

type BoardsResult = { data: JiraBoardRef[] | undefined; isLoading: boolean; error: unknown };

/**
 * Every board I can see on every account (for linking to a folder), page by
 * page: only the first 50 were fetched before, and Jira's own search only
 * matches board names, so a project's board could be missing. Searched with
 * `matchBoards`.
 */
export function useAllBoards(enabled: boolean): BoardsResult {
  const accounts = useJiraAccounts();
  return useQueries({
    queries: accounts.map((account) => ({
      queryKey: ["jira", accountId(account), "boards"],
      enabled,
      staleTime: 5 * 60_000,
      queryFn: async (): Promise<JiraBoardRef[]> => {
        const boards: JiraBoardRef[] = [];
        for (let page = 0; page < 40; page++) {
          const r = await get<{ values: { id: number; name: string; location?: { projectKey?: string; projectName?: string } }[]; isLast?: boolean }>(
            account,
            paths.boards(boards.length),
          );
          boards.push(
            ...r.values.map((b) => ({ id: b.id, site: account.site, name: b.name, projectKey: b.location?.projectKey ?? null, projectName: b.location?.projectName ?? null })),
          );
          if (r.isLast !== false || !r.values.length) break;
        }
        return boards;
      },
    })),
    combine: (results) => ({
      data: results.some((r) => r.isLoading) ? undefined : results.flatMap((r) => r.data ?? []),
      isLoading: results.some((r) => r.isLoading),
      error: results.find((r) => r.error)?.error ?? null,
    }),
  });
}

/** An attachment as an object URL (fetched once per session; attachments don't change). */
export function useAttachmentUrl(attachment: JiraAttachment) {
  const accounts = useJiraAccounts();
  const account = accountFor(attachment.site, accounts);
  return useQuery({
    queryKey: ["jira", account && accountId(account), "attachment", attachment.id],
    enabled: !!account,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    queryFn: async () => URL.createObjectURL(new Blob([await jira().attachment(account!, attachment.id)], { type: attachment.mimeType })),
  });
}

/** Whether a linked board is this ticket's project on its site (boards linked before 1.3.2: the first account's site). */
export function boardHasIssue(b: JiraBoardRef, issue: { project: { key: string }; site: string }, accounts = jiraAccounts()) {
  if (b.projectKey !== issue.project.key) return false;
  const site = b.site ?? accounts[0]?.site;
  return !issue.site || !site || site === issue.site;
}

/** The folder with a linked board on this ticket's project (the first, if several). */
export function useFolderForIssue(issue: { project: { key: string }; site: string }): Folder | null {
  const { data: folders = [] } = useFolders();
  const accounts = useJiraAccounts();
  return folders.find((f) => f.jiraBoards?.some((b) => boardHasIssue(b, issue, accounts))) ?? null;
}

/** The folder with a linked board on this project, on any site (for a project key without a ticket). */
export function useFolderForProject(projectKey: string): Folder | null {
  const { data: folders = [] } = useFolders();
  return folders.find((f) => f.jiraBoards?.some((b) => b.projectKey === projectKey)) ?? null;
}

// ---------------------------------------------------------------- changes (the ticket page)

/** The account a ticket was fetched with (its site's). */
function accountOf(issue: { site: string }): JiraAccount {
  const a = accountFor(issue.site);
  if (!a) throw new Error(`Not connected to ${host(issue.site)}`);
  return a;
}

/** What may be changed on the ticket: fields, priorities, the sprint field. */
export function useEditMeta(issue: JiraIssue | null) {
  const accounts = useJiraAccounts();
  const account = issue ? accountFor(issue.site, accounts) : null;
  return useQuery({
    queryKey: ["jira", account && accountId(account), "editmeta", issue?.key],
    enabled: !!account && !!issue,
    staleTime: 5 * 60_000,
    queryFn: async () => toEditMeta(await get(account!, paths.editMeta(issue!.key))),
  });
}

/** The status changes a ticket can make now (the status menu, a drag on the board). */
export function transitionsQuery(account: JiraAccount, issue: Pick<JiraIssue, "key" | "status">) {
  return {
    queryKey: ["jira", accountId(account), "transitions", issue.key, issue.status],
    staleTime: 60_000,
    queryFn: async () => toTransitions(await get(account, paths.transitions(issue.key))),
  };
}

/** The status changes the ticket can make now (asked when the menu opens). */
export function useTransitions(issue: JiraIssue | null, enabled: boolean) {
  const accounts = useJiraAccounts();
  const account = issue ? accountFor(issue.site, accounts) : null;
  return useQuery({
    ...(account && issue ? transitionsQuery(account, issue) : { queryKey: ["jira", null, "transitions", issue?.key], queryFn: () => [] }),
    enabled: enabled && !!account && !!issue,
  });
}

/** Open sprints (active, future) of the ticket's board: its sprint's board, else the project's first scrum board. */
export function useSprints(issue: JiraIssue | null, enabled: boolean) {
  const accounts = useJiraAccounts();
  const account = issue ? accountFor(issue.site, accounts) : null;
  return useQuery({
    queryKey: ["jira", account && accountId(account), "sprints", issue?.project.key, issue?.sprint?.boardId],
    enabled: enabled && !!account && !!issue,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<JiraSprint[]> => {
      let boardId = issue!.sprint?.boardId ?? null;
      if (!boardId) boardId = (await get<{ values?: { id: number }[] }>(account!, paths.projectBoards(issue!.project.key))).values?.[0]?.id ?? null;
      if (!boardId) return [];
      const r = await get<{ values?: { id: number; name?: string; state?: string; originBoardId?: number }[] }>(account!, paths.boardSprints(boardId));
      return (r.values ?? []).map((x) => ({ id: x.id, name: x.name ?? `Sprint ${x.id}`, state: (x.state ?? "").toLowerCase(), boardId: x.originBoardId ?? boardId }));
    },
  });
}

/** People to assign the ticket to (`assignable`) or to mention (`mention`), by name. */
export async function searchUsers(issue: { key: string; site: string }, query: string, purpose: "assign" | "mention"): Promise<JiraUser[]> {
  const a = accountOf(issue);
  const list = await get<{ accountId?: string; displayName?: string; accountType?: string }[]>(a, purpose === "assign" ? paths.assignable(issue.key, query) : paths.mentionable(issue.key, query));
  // Apps and bots aren't people to mention or assign.
  return list.filter((u) => !u.accountType || u.accountType === "atlassian").map(toUser);
}

/** Makes a change, then refreshes everything Jira (lists, the ticket, comments): a status or assignee changes lists too. */
async function change(issue: { site: string }, method: "POST" | "PUT" | "DELETE", path: string, body?: unknown) {
  const result = await jira().send(accountOf(issue), method, path, body);
  await queryClient.invalidateQueries({ queryKey: ["jira"] });
  return result;
}

export const transitionIssue = (issue: JiraIssue, transitionId: string) => change(issue, "POST", paths.transitions(issue.key), { transition: { id: transitionId } });

/**
 * Shows `patch` at once on every cached copy of the ticket (lists, boards,
 * its page), before Jira has answered; returns what puts them back.
 */
async function patchCached(issue: { key: string; site: string }, patch: Partial<JiraIssue>) {
  await queryClient.cancelQueries({ queryKey: ["jira"] });
  const before = queryClient.getQueriesData({ queryKey: ["jira"] });
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) {
      const next = v.map(walk);
      return next.some((x, i) => x !== v[i]) ? next : v;
    }
    if (!v || typeof v !== "object" || Object.getPrototypeOf(v) !== Object.prototype) return v;
    const o = v as Record<string, unknown>;
    if (o.key === issue.key && o.site === issue.site && "assigneeId" in o) return { ...o, ...patch };
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      next[k] = walk(x);
      if (next[k] !== x) changed = true;
    }
    return changed ? next : v;
  };
  queryClient.setQueriesData({ queryKey: ["jira"] }, walk);
  return () => {
    for (const [key, data] of before) queryClient.setQueryData(key, data);
  };
}

/**
 * null: unassigned. The new person shows at once (Jira takes a few seconds
 * to answer); everything goes back when Jira refuses.
 */
export async function assignIssue(issue: JiraIssue, who: JiraUser | null) {
  const undo = await patchCached(issue, { assigneeId: who?.accountId ?? null, assignee: who?.displayName ?? null, assigneeAvatar: who?.avatar ?? null });
  try {
    return await change(issue, "PUT", paths.assignee(issue.key), { accountId: who?.accountId ?? null });
  } catch (e) {
    undo();
    throw e;
  }
}

/** Me as someone to assign (my picture from a ticket that already has me, when there is one). */
export function meAsUser(account: JiraAccount): JiraUser {
  let avatar: string | null = null;
  for (const [, data] of queryClient.getQueriesData({ queryKey: ["jira"] })) {
    const find = (v: unknown): string | null => {
      if (Array.isArray(v)) {
        for (const x of v) {
          const a = find(x);
          if (a) return a;
        }
        return null;
      }
      if (!v || typeof v !== "object") return null;
      const o = v as Record<string, unknown>;
      if (o.assigneeId === account.accountId && typeof o.assigneeAvatar === "string") return o.assigneeAvatar;
      for (const x of Object.values(o)) {
        const a = find(x);
        if (a) return a;
      }
      return null;
    };
    avatar = find(data);
    if (avatar) break;
  }
  return { accountId: account.accountId, displayName: account.displayName, avatar };
}

export const editIssueFields = (issue: JiraIssue, fields: Record<string, unknown>) => change(issue, "PUT", paths.edit(issue.key), { fields });

/** Into a sprint, or (null) back to the backlog. */
export const moveToSprint = (issue: JiraIssue, sprintId: number | null) =>
  sprintId === null ? change(issue, "POST", paths.toBacklog(), { issues: [issue.key] }) : change(issue, "POST", paths.toSprint(sprintId), { issues: [issue.key] });

/** `parentId`: a reply in that comment's thread (Jira's own field for it, like its site sends). */
export const addIssueComment = (issue: JiraIssue, body: AdfNode, parentId?: string) =>
  change(issue, "POST", paths.addComment(issue.key), parentId ? { body, parentId: Number(parentId) || parentId } : { body });
export const editIssueComment = (issue: JiraIssue, id: string, body: AdfNode) => change(issue, "PUT", paths.editComment(issue.key, id), { body });
export const deleteIssueComment = (issue: JiraIssue, id: string) => change(issue, "DELETE", paths.editComment(issue.key, id));

/** My account on the ticket's site (for "Assign to me"). */
export function useMyAccount(issue: { site: string } | null): JiraAccount | null {
  const accounts = useJiraAccounts();
  return issue ? accountFor(issue.site, accounts) : null;
}
