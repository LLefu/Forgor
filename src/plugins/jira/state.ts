import { useQueries, useQuery } from "@tanstack/react-query";
import { useUI, type PluginView } from "@/app/store";
import { usePluginEnabled } from "../host";
import { queryClient, useFolders } from "@/app/queries";
import type { Folder } from "@/data/types";
import { jira, type JiraAccount } from "@/platform/jira";
import { MY_DONE_JQL, MY_OPEN_JQL, MY_RECENT_JQL, paths, toComment, toIssue, type JiraAttachment, type JiraBoardRef, type JiraComment, type JiraIssue } from "@/lib/jira";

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
      return toIssue(await get(a, paths.issue(key)), a.site);
    } catch (e) {
      error ??= e;
    }
  }
  throw error;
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
