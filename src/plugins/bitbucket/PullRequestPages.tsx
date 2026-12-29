import { useMemo, useState } from "react";
import { CheckCircle2, FolderGit2, Loader2, RefreshCw, Search, Settings } from "lucide-react";
import { useFolders } from "@/app/queries";
import { useUI } from "@/app/store";
import { openExternal } from "@/platform/os";
import { FolderGlyph } from "@/features/folder/folderColors";
import { PageHeader } from "@/features/todos/TodosPage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import { basename } from "@/lib/paths";
import { cn } from "@/lib/utils";
import { effectiveFolderColor } from "@/lib/folderColors";
import { ProjectRail, type RailItem } from "@/components/ProjectRail";
import type { Folder } from "@/data/types";
import { approvedByMe, isActiveBranch, pipelineDone, sameRepo, type BitbucketRepoRef, type PullRequest } from "@/lib/bitbucket";
import { openPluginSettings, pluginIcon } from "../host";

const BitbucketIcon = pluginIcon("bitbucket");
import { folderForPullRequest, useBitbucketAccount, useLinkedRepos, useBranches, usePullRequests, useRecentPipelines, type PullRequestsResult, type RepoBranches } from "./state";
import { PullRequestRow, Segmented } from "./PullRequestRow";
import { RecentPipelines } from "./RecentPipelines";
import { Branches } from "./Branches";
import { useStored } from "./useStored";
import { LoadError } from "@/components/LoadError";

type RoleFilter = "all" | "review" | "mine";
type PageView = "prs" | "pipelines" | "branches";

/** Main menu → Pull requests: my open PRs (everywhere) and the ones I'm asked to review (in linked repositories). */
export function PullRequestsOverview() {
  const repos = useLinkedRepos();
  const query = usePullRequests(repos, true);
  // Pipelines and branches: the linked repositories, and those my open PRs are in.
  const pipelineRepos = useMemo(() => {
    const list = [...repos];
    for (const p of query.data ?? []) if (!list.some((r) => sameRepo(r, p.repo))) list.push({ ...p.repo, account: p.me });
    return list;
  }, [repos, query.data]);
  return (
    <PullRequestListPage
      title="Bitbucket"
      icon={<BitbucketIcon className="size-5 text-muted-foreground" />}
      query={query}
      pipelineRepos={pipelineRepos}
      storageKey="forgor.bitbucket"
      rail
      hint={repos.length === 0 ? "Pull requests from colleagues come from repositories linked to a folder: link one in a folder's panel." : undefined}
    />
  );
}

/** A folder's repositories → "View all". */
export function PullRequestsFolderPage({ folderId }: { folderId: string }) {
  const { data: folders = [] } = useFolders();
  const folder = folders.find((f) => f.id === folderId);
  const repos = folder?.bitbucketRepos ?? [];
  const query = usePullRequests(repos);
  return (
    <PullRequestListPage
      title={folder ? basename(folder.path) : "Pull requests"}
      subtitle={repos.map((r) => r.name).join(" · ")}
      icon={folder ? <FolderGlyph icon={folder.icon} color={null} className="size-5 text-muted-foreground" /> : <FolderGit2 className="size-5 text-muted-foreground" />}
      query={query}
      pipelineRepos={repos}
      storageKey="forgor.bitbucket.folder"
    />
  );
}

function PullRequestListPage({
  title,
  subtitle,
  icon,
  query,
  pipelineRepos,
  storageKey,
  hint,
  rail = false,
}: {
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  query: PullRequestsResult;
  /** The repositories the Pipelines and Branches switches show. */
  pipelineRepos: BitbucketRepoRef[];
  storageKey: string;
  hint?: string;
  /** The overview: the projects of the open PRs on the left (a folder, else the repository); a click shows only that project's. */
  rail?: boolean;
}) {
  const account = useBitbucketAccount();
  const [role, setRole] = useStored<RoleFilter>(`${storageKey}.role`, "all");
  const [view, setView] = useStored<PageView>(`${storageKey}.view`, "prs");
  // Review requests I approved need nothing from me, so they're hidden unless asked for (an approver who merges).
  const [allStored, setAll] = useStored<"0" | "1">(`${storageKey}.all`, "0");
  const showAll = allStored === "1";
  const counts = useMemo(() => (p: PullRequest) => showAll || !approvedByMe(p), [showAll]);
  const pipelines = useRecentPipelines(view === "pipelines" ? pipelineRepos : NO_REPOS);
  const branches = useBranches(view === "branches" ? pipelineRepos : NO_REPOS);
  const [text, setText] = useState("");
  const prs = useMemo(() => query.data ?? [], [query.data]);
  const { data: folders = [] } = useFolders();
  const iconSlot = folders.some((f) => f.icon && f.bitbucketRepos?.length);

  const [railPick, setRailPick] = useStored<string>(`${storageKey}.rail`, "");
  const projectOf = useMemo(() => {
    const cache = new Map<PullRequest, string>();
    return (p: PullRequest) => {
      if (!cache.has(p)) cache.set(p, projectKey(folderForPullRequest(folders, p), p));
      return cache.get(p)!;
    };
  }, [folders]);
  const prRail = useMemo(() => (rail ? projectItems(prs.filter(counts), folders, projectOf) : []), [rail, prs, folders, projectOf, counts]);
  const pipelineRail = useMemo(() => (rail && view === "pipelines" ? pipelineItems(pipelines.repos, folders) : []), [rail, view, pipelines.repos, folders]);
  // Not memoized: `branches.repos` is new every render.
  const railItems = view === "pipelines" ? pipelineRail : view === "branches" ? (rail ? branchItems(branches.repos, folders) : []) : prRail;
  const railKey = railItems.some((r) => r.id === railPick) ? railPick : null;

  const matching = useMemo(() => {
    const q = text.trim().toLowerCase();
    const inProject = railKey ? prs.filter((p) => projectOf(p) === railKey) : prs;
    return q ? inProject.filter((p) => [p.title, p.repo.name, p.source, p.author.name, `#${p.id}`].some((s) => s.toLowerCase().includes(q))) : inProject;
  }, [prs, text, railKey, projectOf]);
  const review = matching.filter((p) => p.role === "review" && counts(p));
  const mine = matching.filter((p) => p.role === "mine");
  const open = prs.filter(counts).length;
  const approvedCount = prs.filter((p) => p.role === "review" && approvedByMe(p)).length;

  if (!account) return <NotConnected />;

  const counted = (n: number) => (query.isSuccess ? n : undefined);
  const railItem = railItems.find((r) => r.id === railKey);
  const running = pipelines.repos.reduce((n, r) => n + (r.pipelines?.filter((p) => !pipelineDone(p.state)).length ?? 0), 0);
  const shownRepos = railKey ? pipelines.repos.filter((r) => repoProjectKey(folders, r.repo) === railKey) : pipelines.repos;
  const projectOfRepo = (r: RepoBranches) => repoProjectKey(folders, r.repo);
  const branchRepos = railKey ? branches.repos.filter((r) => projectOfRepo(r) === railKey) : branches.repos;
  const branchCount = branchRepos.reduce((n, r) => n + (r.branches?.length ?? 0), 0);
  const shown = view === "pipelines" ? pipelines : view === "branches" ? branches : query;
  const summary =
    view === "pipelines" ? (pipelines.isLoading ? null : `${running} running`) : view === "branches" ? (branches.isLoading ? null : `${branchCount} ${branchCount === 1 ? "branch" : "branches"}`) : query.isSuccess ? `${open} open` : null;
  const page = (
    <div className="@container mx-auto max-w-3xl pb-16" data-testid="pr-page">
      <PageHeader
        title={railItem ? railItem.name : title}
        icon={railItem?.icon ? <FolderGlyph icon={railItem.icon} color={null} className="size-5" /> : icon}
        subtitle={[subtitle, summary].filter(Boolean).join(" · ") || undefined}
      >
        <Tooltip content="Refresh">
          <Button size="icon" variant="ghost" onClick={() => void shown.refetch()} disabled={shown.isFetching} aria-label="Refresh" data-page-refresh>
            <RefreshCw className={shown.isFetching ? "animate-spin" : undefined} />
          </Button>
        </Tooltip>
      </PageHeader>
      <div className="px-8">
        <Segmented<PageView>
          label="Show"
          value={view}
          onChange={setView}
          options={[
            { value: "prs", label: "Pull requests" },
            { value: "pipelines", label: "Pipelines" },
            { value: "branches", label: "Branches" },
          ]}
          testId="pr-view"
        />
        {view === "pipelines" ? (
          <div className="mt-4">
            <RecentPipelines result={pipelines} repos={shownRepos} />
          </div>
        ) : view === "branches" ? (
          <div className="mt-4">
            <Branches result={branches} repos={branchRepos} latestOnly={rail && !railKey} projectOf={projectOfRepo} onProject={setRailPick} storageKey={storageKey} />
          </div>
        ) : (
        <div className="mt-4">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Segmented<RoleFilter>
            label="Show"
            value={role}
            onChange={setRole}
            options={[
              { value: "all", label: "All", count: counted(review.length + mine.length) },
              { value: "review", label: "From colleagues", count: counted(review.length) },
              { value: "mine", label: "Mine", count: counted(mine.length) },
            ]}
          />
          <div className="relative min-w-40 flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search title, repository or branch" className="pl-7" aria-label="Search pull requests" />
          </div>
          <button
            type="button"
            aria-pressed={showAll}
            onClick={() => setAll(showAll ? "0" : "1")}
            title="Also show pull requests from colleagues that you already approved"
            data-testid="pr-show-all"
            className={cn(
              "flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs tabular-nums transition-colors [&_svg]:size-3.5",
              showAll ? "border-primary/50 bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <CheckCircle2 /> Show all PRs{approvedCount ? ` · ${approvedCount} approved` : ""}
          </button>
        </div>

        {hint && <p className="mb-3 text-xs text-muted-foreground">{hint}</p>}
        {query.warning && (
          <p className="mb-3 text-xs text-warning" data-testid="pr-warning">
            Couldn't load your pull requests from other repositories: {query.warning}
          </p>
        )}

        {query.isLoading ? (
          <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading pull requests…
          </p>
        ) : query.error ? (
          <LoadError error={query.error} onRetry={query.refetch} className="py-10" testId="pr-list-error" />
        ) : (
          // Both groups stay mounted, so switching slides and fades instead of jumping.
          <div data-testid="pr-list">
            <Group title="From colleagues" prs={review} shown={role !== "mine"} empty="No open pull requests from colleagues." iconSlot={iconSlot} testId="pr-group-review" />
            <Group title="Mine" prs={mine} shown={role !== "review"} empty="You have no open pull requests." iconSlot={iconSlot} testId="pr-group-mine" />
          </div>
        )}
        </div>
        )}
      </div>
    </div>
  );
  if (!railItems.length) return page;
  return (
    <div className="flex min-h-full">
      <ProjectRail
        items={railItems}
        selected={railKey}
        onSelect={(id) => setRailPick(id ?? "")}
        // A project is a folder ("f:<id>") or, without one, a repository ("r:<workspace>/<slug>").
        actions={(id) =>
          id.startsWith("f:")
            ? [{ label: "Show folder", run: () => useUI.getState().openFolder(id.slice(2)), testId: "rail-menu-folder" }]
            : [{ label: "Open repository in Bitbucket", run: () => void openExternal(`https://bitbucket.org/${id.slice(2)}`), testId: "rail-menu-repo" }]
        }
        testId="pr-rail"
      />
      <div className="min-w-0 flex-1">{page}</div>
    </div>
  );
}

const NO_REPOS: BitbucketRepoRef[] = [];

/** A repository's project: the folder it's linked to, else itself (the same keys as `projectKey`). */
function repoProjectKey(folders: Folder[], repo: BitbucketRepoRef) {
  const folder = folders.find((f) => f.bitbucketRepos?.some((r) => sameRepo(r, repo)));
  return folder ? `f:${folder.id}` : `r:${repo.workspace}/${repo.slug}`;
}

/** The rail in Pipelines: projects whose repositories have runs; the count is what's running, the dot says so too. */
function pipelineItems(repos: { repo: BitbucketRepoRef; pipelines: { state: Parameters<typeof pipelineDone>[0] }[] | undefined }[], folders: Folder[]): RailItem[] {
  const items = new Map<string, RailItem>();
  for (const { repo, pipelines } of repos) {
    if (!pipelines?.length) continue;
    const id = repoProjectKey(folders, repo);
    const running = pipelines.filter((p) => !pipelineDone(p.state)).length;
    const item = items.get(id);
    if (item) {
      item.count = (item.count ?? 0) + running;
      item.live = item.live || running > 0;
      continue;
    }
    const folder = id.startsWith("f:") ? folders.find((f) => f.id === id.slice(2)) : undefined;
    const base = folder ? { id, name: basename(folder.path), icon: folder.icon, color: effectiveFolderColor(folder.id, folders) } : { id, name: repo.name };
    items.set(id, { ...base, count: running, live: running > 0 });
  }
  return [...items.values()].sort((a, b) => Number(b.id.startsWith("f:")) - Number(a.id.startsWith("f:")) || a.name.localeCompare(b.name));
}

/** The rail in Branches: every project, with how many branches had a commit lately. */
function branchItems(repos: RepoBranches[], folders: Folder[]): RailItem[] {
  const items = new Map<string, RailItem>();
  for (const { repo, branches } of repos) {
    const id = repoProjectKey(folders, repo);
    const active = branches?.filter((b) => isActiveBranch(b)).length ?? 0;
    const item = items.get(id);
    if (item) {
      item.count = (item.count ?? 0) + active;
      continue;
    }
    const folder = id.startsWith("f:") ? folders.find((f) => f.id === id.slice(2)) : undefined;
    items.set(id, { ...(folder ? { id, name: basename(folder.path), icon: folder.icon, color: effectiveFolderColor(folder.id, folders) } : { id, name: repo.name }), count: active });
  }
  return [...items.values()].sort((a, b) => Number(b.id.startsWith("f:")) - Number(a.id.startsWith("f:")) || a.name.localeCompare(b.name));
}

/** A PR's project: its folder (by linked repo, or a Jira board on a ticket key in it), else its repository. */
function projectKey(folder: Folder | null, pr: PullRequest) {
  return folder ? `f:${folder.id}` : `r:${pr.repo.workspace}/${pr.repo.slug}`;
}

/** The rail: one item per project with open PRs, folders by name first, then repositories. */
function projectItems(prs: PullRequest[], folders: Folder[], projectOf: (p: PullRequest) => string): RailItem[] {
  const items = new Map<string, RailItem>();
  for (const p of prs) {
    const id = projectOf(p);
    const item = items.get(id);
    if (item) {
      item.count = (item.count ?? 0) + 1;
      continue;
    }
    const folder = id.startsWith("f:") ? folders.find((f) => f.id === id.slice(2)) : undefined;
    items.set(id, folder ? { id, name: basename(folder.path), icon: folder.icon, color: effectiveFolderColor(folder.id, folders), count: 1 } : { id, name: p.repo.name, count: 1 });
  }
  return [...items.values()].sort((a, b) => Number(b.id.startsWith("f:")) - Number(a.id.startsWith("f:")) || a.name.localeCompare(b.name));
}

function Group({ title, prs, shown, empty, iconSlot, testId }: { title: string; prs: PullRequest[]; shown: boolean; empty: string; iconSlot: boolean; testId: string }) {
  return (
    <section
      className={cn("grid transition-[grid-template-rows,opacity] duration-200 ease-out", shown ? "grid-rows-[1fr] opacity-100" : "pointer-events-none grid-rows-[0fr] opacity-0")}
      aria-hidden={!shown}
      data-testid={testId}
      data-shown={shown}
    >
      <div className="min-h-0 overflow-hidden">
        <h3 className="mb-1 mt-2 flex items-center gap-2 px-2 text-xs font-medium text-muted-foreground">
          {title} <span className="tabular-nums">{prs.length}</span>
        </h3>
        {prs.length === 0 ? (
          <p className="mb-4 px-2 py-1.5 text-sm text-muted-foreground">{empty}</p>
        ) : (
          <div className="mb-4">
            {prs.map((p) => (
              <PullRequestRow key={`${p.repo.workspace}/${p.repo.slug}/${p.id}`} pr={p} iconSlot={iconSlot} inTab />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function NotConnected() {
  return (
    <div className="mx-auto max-w-3xl pb-16">
      <PageHeader title="Bitbucket" icon={<BitbucketIcon className="size-5 text-muted-foreground" />} />
      <div className="mx-8 flex items-center gap-3 rounded border bg-muted/40 p-3 text-sm" data-testid="bitbucket-not-connected">
        <Settings className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex-1">Connect your Bitbucket account to see your pull requests.</span>
        <Button size="sm" variant="outline" onClick={() => openPluginSettings("bitbucket")}>
          Connect
        </Button>
      </div>
    </div>
  );
}
