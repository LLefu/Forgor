import { useMemo } from "react";
import { useIsFetching, useQueries, useQuery, type Query } from "@tanstack/react-query";
import { useUI, type PluginView } from "@/app/store";
import { queryClient, useFolders } from "@/app/queries";
import type { Folder } from "@/data/types";
import { bitbucket, type BitbucketAccount } from "@/platform/bitbucket";
import {
  jiraKeys,
  mergePullRequests,
  nextPath,
  paths,
  pipelineDone,
  sameRepo,
  sumDiffstat,
  conflictPaths,
  toBuilds,
  toComment,
  toCommit,
  toEvents,
  toPerson,
  toPipeline,
  toPipelineStep,
  toPullRequest,
  type BitbucketRepoRef,
  type Build,
  type DiffStat,
  type PrComment,
  type PrCommit,
  type PrEvent,
  type PrPerson,
  type Pipeline,
  type PipelineStep,
  type PullRequest,
} from "@/lib/bitbucket";
import { parseDiff, type DiffFile } from "@/lib/unifiedDiff";
import { usePluginEnabled } from "../host";

/**
 * Bitbucket at runtime: the connected accounts and the queries. Each account
 * is an email + API token; repositories and pull requests are the same on
 * every account (workspace/slug/id), so lists are fetched per account and
 * merged, each pull request remembering the account it came with (`me`).
 * Like Jira's, the queries are remote: left out of "refresh everything on
 * every local change" (app/queries.ts), refreshed after a minute, on window
 * focus and every few minutes instead. Only open pull requests, only mine or
 * ones I review.
 */

const NO_ACCOUNTS: BitbucketAccount[] = [];

/** The accounts, while the plugin is on. */
export function useBitbucketAccounts(): BitbucketAccount[] {
  const enabled = usePluginEnabled("bitbucket");
  const accounts = useUI((s) => s.settings.bitbucketAccounts);
  return enabled ? accounts : NO_ACCOUNTS;
}

/** The first account (null: not connected), for "is it connected" checks. */
export function useBitbucketAccount(): BitbucketAccount | null {
  return useBitbucketAccounts()[0] ?? null;
}

export const bitbucketAccounts = () => useUI.getState().settings.bitbucketAccounts;

/**
 * The account a linked repository is fetched with: the one that linked it
 * (null while that one isn't connected: the repository is skipped, not read
 * with an account that can't see it). Linked before 1.3.2: the first account.
 */
export function accountForRepo(repo: BitbucketRepoRef, accounts = bitbucketAccounts()): BitbucketAccount | null {
  if (repo.account) return accounts.find((a) => a.uuid === repo.account) ?? null;
  return accounts[0] ?? null;
}

/** The account a pull request was fetched with. */
export const accountForPr = (pr: { me: string } | null | undefined, accounts = bitbucketAccounts()) => (pr ? (accounts.find((a) => a.uuid === pr.me) ?? null) : null);

const REMOTE = { staleTime: 60_000, refetchOnWindowFocus: true, refetchInterval: 5 * 60_000 } as const;

const get = <T,>(account: BitbucketAccount, path: string) => bitbucket().get<T>(account, path);

type Page = { values?: unknown[]; next?: string };

/** Every page of a list (up to `max` pages). */
async function all(account: BitbucketAccount, path: string, max = 10): Promise<unknown[]> {
  const out: unknown[] = [];
  let next: string | null = path;
  for (let i = 0; next && i < max; i++) {
    const page: Page = await get<Page>(account, next);
    out.push(...(page.values ?? []));
    next = nextPath(page.next);
  }
  return out;
}

/** The page of a pull request (`pr`, param: workspace/slug/id). */
export const pullRequestView = (ref: string): PluginView => ({ kind: "plugin", plugin: "bitbucket", page: "pr", param: ref });

/** Opens a pull request's page: in a preview tab, unless `preview: false` (a middle click). */
export function openPullRequest(ref: string, { preview = true } = {}) {
  useUI.getState().setView(pullRequestView(ref), { preview });
}

/** Save the accounts; the first is also kept as `bitbucketAccount`, so going back to 1.3.1 keeps it. */
async function saveAccounts(accounts: BitbucketAccount[]) {
  const ui = useUI.getState();
  await ui.updateSetting("bitbucketAccounts", accounts);
  await ui.updateSetting("bitbucketAccount", accounts[0] ?? null);
}

/** Connect an account (the same account again replaces it). */
export async function connectBitbucket(email: string, token: string) {
  const account = await bitbucket().connect(email, token);
  const list = bitbucketAccounts();
  const at = list.findIndex((a) => a.uuid === account.uuid);
  await saveAccounts(at < 0 ? [...list, account] : list.map((a, i) => (i === at ? account : a)));
  // Reset, not remove: lists already on screen (the sidebar count) must load again, not stay empty.
  await queryClient.resetQueries({ queryKey: ["bitbucket"] });
  // The items list (Overview, search) was read before connecting: read it again now, not a minute later.
  void queryClient.invalidateQueries({ queryKey: ["plugin-items"] });
  return account;
}

export async function disconnectBitbucket(account: BitbucketAccount) {
  await bitbucket().disconnect(account);
  await saveAccounts(bitbucketAccounts().filter((a) => a.uuid !== account.uuid));
  queryClient.removeQueries({ queryKey: ["bitbucket"] });
}

export interface PullRequestsResult {
  data: PullRequest[] | undefined;
  /** My PRs from other repositories couldn't be loaded (the rest still shows). */
  warning: string | null;
  isLoading: boolean;
  isSuccess: boolean;
  isFetching: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

/**
 * Open pull requests I opened or review, in these repositories (one request
 * each, cached per repo, with the account that linked it), plus with
 * `withMine` my own in every repository on every account (Bitbucket can list
 * those for a user, not the ones to review).
 */
export function usePullRequests(repos: BitbucketRepoRef[], withMine = false): PullRequestsResult {
  const accounts = useBitbucketAccounts();
  const repoQueries = repos.flatMap((r) => {
    const account = accountForRepo(r, accounts);
    return account ? [{ ...repoPullRequestsQuery(account, r), ...REMOTE }] : [];
  });
  // Mine everywhere: per workspace (Bitbucket has no list across workspaces any more). Extra, so a failure is a warning, not an error.
  const mineQueries = withMine ? accounts.map((a) => ({ ...myPullRequestsQuery(a), ...REMOTE })) : [];
  const n = repoQueries.length;
  return useQueries({
    queries: [...repoQueries, ...mineQueries],
    combine: (results) => {
      const repos = results.slice(0, n);
      const mine = results.slice(n);
      const done = repos.every((r) => r.isSuccess) && mine.every((m) => m.isSuccess || m.isError);
      const failed = mine.find((m) => m.error)?.error;
      return {
        data: done ? mergePullRequests(results.map((r) => r.data ?? [])) : undefined,
        warning: failed ? String((failed as Error).message ?? failed) : null,
        isLoading: results.some((r) => r.isLoading),
        isSuccess: done,
        isFetching: results.some((r) => r.isFetching),
        error: repos.find((r) => r.error)?.error ?? null,
        refetch: () => Promise.all(results.map((r) => r.refetch())),
      };
    },
  });
}

/** My open PRs in every repository: per workspace (Bitbucket has no list across workspaces any more). */
export function myPullRequestsQuery(account: BitbucketAccount) {
  const me = account.uuid;
  return {
    queryKey: ["bitbucket", me, "mine"],
    queryFn: async () => {
      const prs: PullRequest[] = [];
      for (const ws of await workspaces(account)) prs.push(...(await all(account, paths.myPullRequests(ws, me), 4)).map((x) => toPullRequest(x, me)));
      return prs;
    },
  };
}

/** One repository's open PRs that I opened or review (also fetched by the notification check). */
export function repoPullRequestsQuery(account: BitbucketAccount, r: BitbucketRepoRef) {
  const me = account.uuid;
  return {
    queryKey: ["bitbucket", me, "repo", r.workspace, r.slug],
    queryFn: async () => (await all(account, paths.repoPullRequests(r, me), 4)).map((x) => toPullRequest(x, me)),
  };
}

/** One repository's PRs I opened or review, merged or declined since `since` (for the items API's finished items). */
export function closedPullRequestsQuery(account: BitbucketAccount, r: BitbucketRepoRef, since: string) {
  const me = account.uuid;
  return {
    queryKey: ["bitbucket", me, "repo-closed", r.workspace, r.slug, since],
    queryFn: async () => (await all(account, paths.repoClosedPullRequests(r, me, since), 2)).map((x) => toPullRequest(x, me)),
  };
}

/** Mine, merged or declined since `since`, in every workspace. */
export function myClosedPullRequestsQuery(account: BitbucketAccount, since: string) {
  const me = account.uuid;
  return {
    queryKey: ["bitbucket", me, "mine-closed", since],
    queryFn: async () => {
      const prs: PullRequest[] = [];
      for (const ws of await workspaces(account)) prs.push(...(await all(account, paths.myClosedPullRequests(ws, me, since), 2)).map((x) => toPullRequest(x, me)));
      return prs;
    },
  };
}

/** Every repository linked to some folder (for the overview). */
export function useLinkedRepos(): BitbucketRepoRef[] {
  const { data: folders = [] } = useFolders();
  const repos: BitbucketRepoRef[] = [];
  for (const f of folders) for (const r of f.bitbucketRepos ?? []) if (!repos.some((x) => sameRepo(x, r))) repos.push(r);
  return repos;
}

type PrId = { workspace: string; slug: string; id: number };

/** Every query about one pull request (it, its comments, activity, commits, diff, builds): keyed with workspace, slug, id in a row. */
const aboutPr = (ref: PrId) => (q: Query) =>
  q.queryKey[0] === "bitbucket" && q.queryKey.some((k, i) => k === ref.workspace && q.queryKey[i + 1] === ref.slug && q.queryKey[i + 2] === ref.id);

/** The page's Refresh: the pull request and everything shown with it (a new comment too). */
export const refreshPullRequest = (ref: PrId) => queryClient.invalidateQueries({ predicate: aboutPr(ref) });

/** Something about the pull request is being fetched (Refresh's spinner). */
export const usePullRequestRefreshing = (ref: PrId | null) => useIsFetching({ predicate: (q) => !!ref && aboutPr(ref)(q) }) > 0;

/** A pull request by its place (the panel): with the account of the repository's link, else each account in turn. */
export function usePullRequest(ref: PrId | null) {
  const accounts = useBitbucketAccounts();
  const { data: folders = [] } = useFolders();
  const linked = ref ? folders.flatMap((f) => f.bitbucketRepos ?? []).find((r) => r.workspace === ref.workspace && r.slug === ref.slug) : undefined;
  const first = linked ? accountForRepo(linked, accounts) : null;
  const order = first ? [first, ...accounts.filter((a) => a !== first)] : accounts;
  return useQuery({
    queryKey: ["bitbucket", "pr", ref?.workspace, ref?.slug, ref?.id, order.map((a) => a.uuid)],
    enabled: order.length > 0 && !!ref,
    ...REMOTE,
    queryFn: async () => {
      let error: unknown = null;
      for (const a of order) {
        try {
          return toPullRequest(await get(a, paths.pullRequest(ref!.workspace, ref!.slug, ref!.id)), a.uuid);
        } catch (e) {
          error ??= e;
        }
      }
      throw error;
    },
  });
}

const idOf = (pr: PullRequest | null | undefined): PrId | null => (pr ? { workspace: pr.repo.workspace, slug: pr.repo.slug, id: pr.id } : null);

function buildsQuery(account: BitbucketAccount | null, ref: PrId | null) {
  return {
    queryKey: ["bitbucket", account?.uuid, "builds", ref?.workspace, ref?.slug, ref?.id],
    enabled: !!account && !!ref,
    ...REMOTE,
    queryFn: async (): Promise<Build[]> => toBuilds(await all(account!, paths.statuses(ref!.workspace, ref!.slug, ref!.id), 2)),
  };
}

/** The PR's builds (pipelines/CI). Also for list rows, so cached like the lists. */
export function useBuilds(pr: PullRequest | null | undefined) {
  const accounts = useBitbucketAccounts();
  return useQuery(buildsQuery(accountForPr(pr, accounts), idOf(pr)));
}

/** The builds of several PRs (the rows' own queries), in the same order. */
export function useBuildsOf(prs: PullRequest[]): (Build[] | undefined)[] {
  const accounts = useBitbucketAccounts();
  return useQueries({
    queries: prs.map((p) => buildsQuery(accountForPr(p, accounts), idOf(p))),
    combine: (results) => results.map((r) => r.data),
  });
}

export function useDiffStat(pr: PullRequest | null | undefined) {
  const accounts = useBitbucketAccounts();
  const account = accountForPr(pr, accounts);
  const ref = idOf(pr);
  return useQuery({
    queryKey: ["bitbucket", account?.uuid, "diffstat", ref?.workspace, ref?.slug, ref?.id],
    enabled: !!account && !!ref,
    ...REMOTE,
    queryFn: async (): Promise<DiffStat> => sumDiffstat(await all(account!, paths.diffstat(ref!.workspace, ref!.slug, ref!.id))),
  });
}

/**
 * Files that conflict when the PR is merged: Bitbucket's conflicts answer (`paths.conflicts`,
 * keyed with both head commits, so a destination that moved on is checked again), plus any the
 * PR's own diffstat marks. Up to Bitbucket 1.8.0 this asked the merge preview
 * (`diffstat/<a>..<b>?merge=true`), which Bitbucket switched off in September 2026 (410): the
 * notice never showed. Fails soft: no answer = no notice, a warning in the console.
 */
export function useMergeConflicts(pr: PullRequest | null | undefined): string[] {
  const accounts = useBitbucketAccounts();
  const account = accountForPr(pr, accounts);
  const ref = idOf(pr);
  const { data: diff } = useDiffStat(pr);
  const commits = pr?.commits;
  const { data: preview } = useQuery({
    queryKey: ["bitbucket", account?.uuid, "merge-preview", ref?.workspace, ref?.slug, commits?.source, commits?.destination],
    enabled: !!account && !!ref && pr?.state === "OPEN",
    ...REMOTE,
    retry: false,
    queryFn: async (): Promise<string[]> => {
      try {
        return conflictPaths(await all(account!, paths.conflicts(ref!.workspace, ref!.slug, ref!.id)));
      } catch (e) {
        console.warn("Bitbucket: couldn't check the pull request for merge conflicts", e);
        return [];
      }
    },
  });
  return useMemo(() => [...new Set([...(preview ?? []), ...(diff?.conflicts ?? [])])], [preview, diff]);
}

// ---------------------------------------------------------------- the PR page

/** A PR's own query: with the account it came with, refreshed when the PR changes (`updated`). */
function prQuery<T>(name: string, pr: PullRequest | null | undefined, accounts: BitbucketAccount[], queryFn: (account: BitbucketAccount, ref: PrId) => Promise<T>, enabled = true) {
  const account = accountForPr(pr, accounts);
  const ref = idOf(pr);
  return {
    queryKey: ["bitbucket", account?.uuid, name, ref?.workspace, ref?.slug, ref?.id, pr?.updated],
    enabled: enabled && !!account && !!ref,
    ...REMOTE,
    queryFn: () => queryFn(account!, ref!),
  };
}

export function usePrComments(pr: PullRequest | null | undefined) {
  const accounts = useBitbucketAccounts();
  return useQuery(prQuery("comments", pr, accounts, async (a, r): Promise<PrComment[]> => (await all(a, paths.comments(r.workspace, r.slug, r.id), 5)).map(toComment)));
}

export function usePrActivity(pr: PullRequest | null | undefined) {
  const accounts = useBitbucketAccounts();
  return useQuery(prQuery("activity", pr, accounts, async (a, r): Promise<PrEvent[]> => toEvents(await all(a, paths.activity(r.workspace, r.slug, r.id), 4))));
}

export function usePrCommits(pr: PullRequest | null | undefined) {
  const accounts = useBitbucketAccounts();
  return useQuery(prQuery("commits", pr, accounts, async (a, r): Promise<PrCommit[]> => (await all(a, paths.commits(r.workspace, r.slug, r.id), 3)).map(toCommit)));
}

/** The changed files with their lines (only while the Files tab is open). */
export function usePrDiff(pr: PullRequest | null | undefined, enabled: boolean) {
  const accounts = useBitbucketAccounts();
  return useQuery(prQuery("diff", pr, accounts, async (a, r): Promise<DiffFile[]> => parseDiff(await bitbucket().text(a, paths.diff(r.workspace, r.slug, r.id))), enabled));
}

/** How many commits the destination branch has that the source doesn't (100: "100+"); null when unknown. Fails soft. */
export function useBehind(pr: PullRequest | null | undefined) {
  const accounts = useBitbucketAccounts();
  return useQuery(
    prQuery("behind", pr, accounts, async (a, r): Promise<number | null> => {
      try {
        return ((await get<Page>(a, paths.behind(r.workspace, r.slug, pr!.destination, pr!.source))).values ?? []).length;
      } catch {
        return null;
      }
    }, !!pr && pr.state === "OPEN"),
  );
}

/** People to add as reviewer or mention: the workspace's members, else the people already on the PR. */
export function usePrPeople(pr: PullRequest | null | undefined, enabled: boolean) {
  const accounts = useBitbucketAccounts();
  const account = accountForPr(pr, accounts);
  return useQuery({
    queryKey: ["bitbucket", account?.uuid, "members", pr?.repo.workspace],
    enabled: enabled && !!account && !!pr,
    staleTime: 10 * 60_000,
    queryFn: async (): Promise<PrPerson[]> => {
      let members: PrPerson[] = [];
      try {
        members = (await all(account!, paths.members(pr!.repo.workspace), 5)).map((m) => toPerson((m as { user?: unknown }).user));
      } catch {
        // Listing members needs more access than reading pull requests: the people on the PR still work.
      }
      const people = [...members, ...pr!.people];
      return people.filter((p, i) => p.uuid && people.findIndex((q) => q.uuid === p.uuid) === i).sort((a, b) => a.name.localeCompare(b.name));
    },
  });
}

function accountOf(pr: PullRequest): BitbucketAccount {
  const a = accountForPr(pr);
  if (!a) throw new Error("This pull request's Bitbucket account isn't connected any more");
  return a;
}

/** Makes a change, then refreshes everything Bitbucket (lists, counts, the page). */
async function change<T = unknown>(pr: PullRequest, method: "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  const result = await bitbucket().send<T>(accountOf(pr), method, path, body);
  await queryClient.invalidateQueries({ queryKey: ["bitbucket"] });
  return result;
}

const refOf = (pr: PullRequest) => idOf(pr)!;

/** Approve (or take it back). */
export const approvePr = (pr: PullRequest, on: boolean) => change(pr, on ? "POST" : "DELETE", paths.approve(refOf(pr)));

/** Request changes (or take it back). */
export const requestChangesPr = (pr: PullRequest, on: boolean) => change(pr, on ? "POST" : "DELETE", paths.requestChanges(refOf(pr)));

/** A comment on the PR, a reply (`parentId`) or on a line (`inline`: `to` = new side's line, `from` = old side's). */
export const addPrComment = (pr: PullRequest, raw: string, opts: { parentId?: number; inline?: { path: string; from?: number | null; to?: number | null } } = {}) =>
  change<unknown>(pr, "POST", paths.addComment(refOf(pr)), {
    content: { raw },
    ...(opts.parentId ? { parent: { id: opts.parentId } } : {}),
    ...(opts.inline ? { inline: { path: opts.inline.path, ...(opts.inline.to ? { to: opts.inline.to } : { from: opts.inline.from }) } } : {}),
  });

export const editPrComment = (pr: PullRequest, commentId: number, raw: string) => change(pr, "PUT", paths.comment(refOf(pr), commentId), { content: { raw } });

export const resolvePrComment = (pr: PullRequest, commentId: number, on: boolean) => change(pr, on ? "POST" : "DELETE", paths.resolve(refOf(pr), commentId));

/**
 * Title, description and reviewers: a PUT with all three (Bitbucket drops the
 * reviewers when a PUT leaves them out).
 */
export const updatePr = (pr: PullRequest, patch: { title?: string; description?: string; reviewers?: string[] }) =>
  change(pr, "PUT", paths.update(refOf(pr)), {
    title: patch.title ?? pr.title,
    description: patch.description ?? pr.description,
    reviewers: (patch.reviewers ?? pr.reviewers.map((r) => r.person.uuid)).map((uuid) => ({ uuid })),
  });

export async function mergePr(pr: PullRequest, opts: { strategy: string | null; closeSourceBranch: boolean; message?: string }) {
  const answer = await bitbucket().send<{ forgorTask?: string } | null>(accountOf(pr), "POST", paths.merge(refOf(pr)), {
    type: "pullrequest_merge_parameters",
    close_source_branch: opts.closeSourceBranch,
    ...(opts.strategy ? { merge_strategy: opts.strategy } : {}),
    ...(opts.message?.trim() ? { message: opts.message.trim() } : {}),
  });
  try {
    // Bitbucket finishes a slow merge in the background (202): wait for its answer, or a failure looked like nothing happened.
    if (answer && typeof answer === "object" && "forgorTask" in answer) await waitForMerge(accountOf(pr), answer.forgorTask ?? "");
  } finally {
    await queryClient.invalidateQueries({ queryKey: ["bitbucket"] });
  }
}

async function waitForMerge(account: BitbucketAccount, location: string) {
  const path = nextPath(location);
  if (!path) throw new Error("Bitbucket is merging it in the background but didn't say where to follow it. Check the pull request in Bitbucket.");
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const task = await get<{ task_status?: string }>(account, path);
    if (task?.task_status !== "PENDING") return;
  }
  throw new Error("Bitbucket is still merging after two minutes. Check the pull request in Bitbucket.");
}

export const declinePr = (pr: PullRequest) => change(pr, "POST", paths.decline(refOf(pr)));

/** How long one answer of `workspaces` is shared: the queries of one items pass (mine, mine closed) ask at once. */
const WORKSPACES_FOR = 30_000;
const recentWorkspaces = new Map<string, { at: number; list: Promise<string[]> }>();

/** The slugs of my workspaces (one request per account for a moment, see `WORKSPACES_FOR`). */
function workspaces(account: BitbucketAccount): Promise<string[]> {
  const key = `${account.uuid}|${account.email}`;
  const recent = recentWorkspaces.get(key);
  if (recent && Date.now() - recent.at < WORKSPACES_FOR) return recent.list;
  const list = readWorkspaces(account);
  recentWorkspaces.set(key, { at: Date.now(), list });
  // A failure isn't shared: the next call asks again.
  list.catch(() => recentWorkspaces.get(key)?.list === list && recentWorkspaces.delete(key));
  return list;
}

async function readWorkspaces(account: BitbucketAccount): Promise<string[]> {
  const list = (await all(account, paths.workspaces())).map((w) => {
    const x = w as { workspace?: { slug?: string }; slug?: string };
    return x.workspace?.slug ?? x.slug ?? "";
  });
  return [...new Set(list.filter(Boolean))];
}

/** Every repository I'm a member of, in all my workspaces, on every account (for linking to a folder). */
export function useAllRepos(enabled: boolean): { data: BitbucketRepoRef[] | undefined; isLoading: boolean; error: unknown } {
  const accounts = useBitbucketAccounts();
  return useQueries({
    queries: accounts.map((account) => ({
      queryKey: ["bitbucket", account.uuid, "repos"],
      enabled,
      staleTime: 5 * 60_000,
      queryFn: async (): Promise<BitbucketRepoRef[]> => {
        const repos: BitbucketRepoRef[] = [];
        for (const ws of await workspaces(account)) {
          for (const r of await all(account, paths.repos(ws))) {
            const x = r as { slug?: string; name?: string; full_name?: string };
            const slug = x.slug ?? x.full_name?.split("/")[1] ?? "";
            if (slug) repos.push({ workspace: ws, slug, name: x.name || slug, account: account.uuid });
          }
        }
        return repos;
      },
    })),
    combine: (results) => {
      const repos: BitbucketRepoRef[] = [];
      for (const r of results) for (const repo of r.data ?? []) if (!repos.some((x) => sameRepo(x, repo))) repos.push(repo);
      return {
        data: results.some((r) => r.isLoading) ? undefined : repos.sort((a, b) => a.name.localeCompare(b.name)),
        isLoading: results.some((r) => r.isLoading),
        error: results.find((r) => r.error)?.error ?? null,
      };
    },
  });
}

/**
 * The folder a pull request belongs to: the one its repository is linked to,
 * else one whose Jira board is on the project of a ticket key in its title or
 * branch. Its icon is the PR's "project icon".
 */
export function useFolderForPullRequest(pr: PullRequest | undefined): Folder | null {
  const { data: folders = [] } = useFolders();
  return pr ? folderForPullRequest(folders, pr) : null;
}

export function folderForPullRequest(folders: Folder[], pr: PullRequest): Folder | null {
  const byRepo = folders.find((f) => f.bitbucketRepos?.some((r) => sameRepo(r, pr.repo)));
  if (byRepo) return byRepo;
  const projects = jiraKeys(pr).map((k) => k.split("-")[0]);
  return folders.find((f) => f.jiraBoards?.some((b) => b.projectKey && projects.includes(b.projectKey))) ?? null;
}

// ---------------------------------------------------------------- pipelines

/** While something runs, pipelines are asked again every few seconds. */
const LIVE = 5_000;

/** The pull request's source branch's pipeline runs, newest first (refreshed every 5 s while one runs). */
export function usePipelines(pr: PullRequest | null | undefined, enabled = true) {
  const accounts = useBitbucketAccounts();
  const account = accountForPr(pr, accounts);
  const ref = idOf(pr);
  return useQuery({
    queryKey: ["bitbucket", account?.uuid, "pipelines", ref?.workspace, ref?.slug, pr?.source],
    enabled: enabled && !!account && !!ref && !!pr?.source,
    ...REMOTE,
    queryFn: async (): Promise<Pipeline[]> => ((await get<Page>(account!, paths.pipelines(ref!.workspace, ref!.slug, pr!.source))).values ?? []).map(toPipeline),
    refetchInterval: (q) => (q.state.data?.some((p) => !pipelineDone(p.state)) ? LIVE : REMOTE.refetchInterval),
  });
}

/** Where a run is: its repository and the account that reads it. */
export interface PipelineRepo {
  account: BitbucketAccount | null;
  workspace: string;
  slug: string;
  name: string;
}

export const pipelineRepoOf = (pr: PullRequest, accounts: BitbucketAccount[]): PipelineRepo => ({ ...pr.repo, account: accountForPr(pr, accounts) });

/** How many runs per repository the Pipelines switch shows. */
export const RECENT_PIPELINES = 5;

export interface RepoPipelines {
  repo: BitbucketRepoRef;
  where: PipelineRepo;
  pipelines: Pipeline[] | undefined;
  error: unknown;
}

/** Each repository's newest runs, any branch (refreshed every 5 s while one runs). */
export function useRecentPipelines(repos: BitbucketRepoRef[]) {
  const accounts = useBitbucketAccounts();
  const withAccount = repos.flatMap((r) => {
    const account = accountForRepo(r, accounts);
    return account ? [{ r, account }] : [];
  });
  return useQueries({
    queries: withAccount.map(({ r, account }) => ({
      queryKey: ["bitbucket", account.uuid, "repo-pipelines", r.workspace, r.slug],
      ...REMOTE,
      queryFn: async (): Promise<Pipeline[]> => ((await get<Page>(account, paths.repoPipelines(r.workspace, r.slug, RECENT_PIPELINES))).values ?? []).map(toPipeline),
      refetchInterval: (q: Query<Pipeline[]>) => (q.state.data?.some((p) => !pipelineDone(p.state)) ? LIVE : REMOTE.refetchInterval),
    })),
    combine: (results) => ({
      repos: results.map((q, i): RepoPipelines => ({ repo: withAccount[i].r, where: { ...withAccount[i].r, account: withAccount[i].account }, pipelines: q.data, error: q.error })),
      isLoading: results.some((q) => q.isLoading),
      isFetching: results.some((q) => q.isFetching),
      refetch: () => Promise.all(results.map((q) => q.refetch())),
    }),
  });
}

/** A run's steps (refreshed while it runs). */
export function usePipelineSteps(repo: PipelineRepo, pipeline: Pipeline | null) {
  const { account } = repo;
  return useQuery({
    queryKey: ["bitbucket", account?.uuid, "pipeline-steps", repo.workspace, repo.slug, pipeline?.uuid, pipeline?.state],
    enabled: !!account && !!pipeline,
    staleTime: 30_000,
    queryFn: async (): Promise<PipelineStep[]> => ((await get<Page>(account!, paths.pipelineSteps(repo.workspace, repo.slug, pipeline!.uuid))).values ?? []).map(toPipelineStep),
    refetchInterval: (q) => (pipeline && !pipelineDone(pipeline.state) && q.state.data ? LIVE : false),
  });
}

/** A step's log; logs are cut to their last `LOG_LINES` lines. */
export const LOG_LINES = 2000;
export function useStepLog(repo: PipelineRepo, pipeline: Pipeline, step: PipelineStep | null) {
  const { account } = repo;
  const running = step?.state === "running";
  return useQuery({
    queryKey: ["bitbucket", account?.uuid, "step-log", repo.workspace, repo.slug, pipeline.uuid, step?.uuid, step?.state],
    enabled: !!account && !!step && step.state !== "pending",
    staleTime: running ? 0 : Infinity,
    queryFn: async (): Promise<string> => {
      const text = await bitbucket().text(account!, paths.stepLog(repo.workspace, repo.slug, pipeline.uuid, step!.uuid));
      const lines = text.split("\n");
      return lines.length > LOG_LINES ? lines.slice(-LOG_LINES).join("\n") : text;
    },
    refetchInterval: running ? LIVE : false,
  });
}

function accountIn(repo: PipelineRepo): BitbucketAccount {
  if (!repo.account) throw new Error("This repository's Bitbucket account isn't connected.");
  return repo.account;
}

/** Stops a run. */
export async function stopPipeline(repo: PipelineRepo, pipeline: Pipeline) {
  await bitbucket().send(accountIn(repo), "POST", paths.stopPipeline(repo.workspace, repo.slug, pipeline.uuid));
  await queryClient.invalidateQueries({ queryKey: ["bitbucket"] });
}

/** Runs it again (the same branch or pull request, commit and pipeline: Rust reads them from Bitbucket). */
export async function rerunPipeline(repo: PipelineRepo, pipeline: Pipeline) {
  await bitbucket().rerunPipeline(accountIn(repo), repo.workspace, repo.slug, pipeline.uuid);
  await queryClient.invalidateQueries({ queryKey: ["bitbucket"] });
}
