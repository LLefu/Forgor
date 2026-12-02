import { useQueries, useQuery } from "@tanstack/react-query";
import { useUI, type PluginView } from "@/app/store";
import { queryClient, useFolders } from "@/app/queries";
import type { Folder } from "@/data/types";
import { bitbucket, type BitbucketAccount } from "@/platform/bitbucket";
import {
  jiraKeys,
  mergePullRequests,
  nextPath,
  paths,
  sameRepo,
  sumDiffstat,
  toBuilds,
  toPullRequest,
  type BitbucketRepoRef,
  type Build,
  type DiffStat,
  type PullRequest,
} from "@/lib/bitbucket";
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
    queryFn: async (): Promise<DiffStat> => sumDiffstat((await all(account!, paths.diffstat(ref!.workspace, ref!.slug, ref!.id))) as { lines_added?: number; lines_removed?: number }[]),
  });
}

/** The slugs of my workspaces. */
async function workspaces(account: BitbucketAccount): Promise<string[]> {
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
