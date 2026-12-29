import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Check, CircleHelp, Copy, ExternalLink, GitBranch, GitMerge, GitPullRequest, Loader2, Search, Ticket, Trash2, TriangleAlert } from "lucide-react";
import { queryClient, useFolders } from "@/app/queries";
import { useUI } from "@/app/store";
import { confirmDialog } from "@/components/ConfirmDialog";
import { LoadError } from "@/components/LoadError";
import { showError } from "@/components/Toasts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { FolderGlyph } from "@/features/folder/folderColors";
import { basename } from "@/lib/paths";
import {
  ACTIVE_DAYS,
  branchBase,
  compareBranches,
  isActiveBranch,
  isStaleBranch,
  jiraKeys,
  newestFirst,
  sameRepo,
  STALE_DAYS,
  type Branch,
  type BranchDetail,
  type BranchFilter,
  type BranchPr,
  type BranchSort,
  type Pipeline,
} from "@/lib/bitbucket";
import { openExternal } from "@/platform/os";
import { cn } from "@/lib/utils";
import { usePluginEnabled } from "../host";
import { ago, when } from "./PrComments";
import { pipelineUrl, StateIcon } from "./PrPipelines";
import { Segmented } from "./PullRequestRow";
import { branchDetailQuery, deleteBranch, pullRequestView, type RepoBranches, type useBranches } from "./state";
import { useStored } from "./useStored";

/** With every project on the page: this many of each. */
export const LATEST_PER_PROJECT = 3;

interface Row {
  repo: RepoBranches;
  branch: Branch;
  /** Null for the main branch. */
  base: Branch | null;
  prs: BranchPr[];
}

const refOf = (r: RepoBranches) => `${r.repo.workspace}/${r.repo.slug}`;

/**
 * The Bitbucket page's Branches switch: a section per repository. With every
 * project on the page (`latestOnly`) each shows its latest three; with one
 * picked, all its active branches, older ones behind a button.
 */
export function Branches({
  result,
  repos,
  latestOnly,
  projectOf,
  onProject,
  storageKey,
}: {
  result: ReturnType<typeof useBranches>;
  repos: RepoBranches[];
  latestOnly: boolean;
  projectOf: (r: RepoBranches) => string;
  /** Pick a project (its whole list). */
  onProject: (id: string) => void;
  storageKey: string;
}) {
  const { data: folders = [] } = useFolders();
  const [filter, setFilter] = useStored<BranchFilter>(`${storageKey}.branch-filter`, "all");
  const [sort, setSort] = useStored<BranchSort>(`${storageKey}.branch-sort`, "updated");
  const [text, setText] = useState("");
  const [older, setOlder] = useState<string[]>([]);
  const search = text.trim().toLowerCase();

  const sections = useMemo(() => {
    const matches = ({ repo, branch, base, prs }: Row) => {
      if (search && ![branch.name, branch.message, branch.author.name, ...prs.map((p) => `#${p.id} ${p.title}`)].some((s) => s.toLowerCase().includes(search))) return false;
      if (filter === "all") return true;
      if (!base) return false; // the main branch isn't anyone's work
      if (filter === "no-pr") return !prs.length;
      if (filter === "stale") return isStaleBranch(branch);
      const { uuid, email } = repo.account;
      return branch.author.uuid === uuid || branch.email.toLowerCase() === email.toLowerCase() || prs.some((p) => p.author.uuid === uuid);
    };
    const all = repos.map((repo) => {
      const branches = repo.branches ?? [];
      const rows = branches
        .map((branch): Row => ({ repo, branch, base: branchBase(branch, repo.main, branches, repo.prs), prs: repo.prs.filter((p) => p.source === branch.name) }))
        .filter(matches);
      return { repo, rows, shown: rows };
    });
    if (search) return all;
    if (latestOnly) {
      const byProject = new Map<string, Row[]>();
      for (const s of all) byProject.set(projectOf(s.repo), [...(byProject.get(projectOf(s.repo)) ?? []), ...s.rows]);
      const latest = new Set([...byProject.values()].flatMap((rows) => rows.sort((a, b) => newestFirst(a.branch, b.branch)).slice(0, LATEST_PER_PROJECT)));
      return all.map((s) => ({ ...s, shown: s.rows.filter((r) => latest.has(r)) }));
    }
    if (filter === "stale") return all;
    return all.map((s) => (older.includes(refOf(s.repo)) ? s : { ...s, shown: s.rows.filter((r) => !r.base || isActiveBranch(r.branch)) }));
  }, [repos, search, filter, latestOnly, projectOf, older]);

  // When each branch started takes a request per branch, so only while sorting by it.
  const listed = sections.flatMap((s) => s.shown).filter((r) => r.base);
  const started = useQueries({
    queries: sort === "started" ? listed.map((r) => branchDetailQuery(r.repo, r.branch)) : [],
    combine: (results) => ({
      done: results.filter((q) => !q.isPending).length,
      total: results.length,
      at: new Map(results.map((q, i) => [listed[i] && `${refOf(listed[i].repo)} ${listed[i].branch.name}`, q.data?.started])),
    }),
  });
  // Until every answer is in, the rows stay in their usual order instead of jumping one by one.
  const order: BranchSort = sort === "started" && started.done < started.total ? "updated" : sort;

  // Repositories by their latest branch; ones with nothing to show only when that says something.
  const newest = (s: (typeof sections)[number]) => [...s.shown].sort((a, b) => newestFirst(a.branch, b.branch))[0]?.branch.date ?? "";
  const visible = sections
    .filter((s) => s.shown.length || s.repo.error || !s.repo.branches || (!latestOnly && !search && filter === "all"))
    .sort((a, b) => (Date.parse(newest(b)) || 0) - (Date.parse(newest(a)) || 0));

  if (!repos.length)
    return (
      <p className="py-10 text-sm text-muted-foreground" data-testid="branches-none">
        No repositories yet: link one to a folder in the folder's panel.
      </p>
    );
  return (
    <div data-testid="branches">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented<BranchFilter>
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "mine", label: "Mine" },
            { value: "no-pr", label: "Without a PR" },
            { value: "stale", label: "Stale" },
          ]}
          testId="branch-filter"
        />
        <div className="relative min-w-40 flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search branch, commit or person" className="pl-7" aria-label="Search branches" />
        </div>
        <Select<BranchSort>
          value={sort}
          onChange={setSort}
          aria-label="Sort branches"
          data-testid="branch-sort"
          options={[
            { value: "updated", label: "Latest update" },
            { value: "oldest", label: "Oldest update" },
            { value: "started", label: "Newest branch" },
            { value: "name", label: "Name" },
          ]}
        />
      </div>
      {order !== sort && (
        <p className="mb-3 flex items-center gap-2 text-xs text-muted-foreground" data-testid="branches-sorting">
          <Loader2 className="size-3.5 animate-spin" /> Looking up when each branch started ({started.done} of {started.total})…
        </p>
      )}
      {filter === "stale" && <p className="mb-3 text-xs text-muted-foreground">No commits for more than {STALE_DAYS} days.</p>}
      {result.isLoading && repos.every((r) => !r.branches) ? (
        <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading branches…
        </p>
      ) : !visible.length ? (
        <p className="py-6 text-sm text-muted-foreground" data-testid="branches-empty">
          No branches found.
        </p>
      ) : (
        <div className="space-y-6" data-testid="branches-list">
          {visible.map(({ repo, rows, shown }) => {
            const key = refOf(repo);
            const folder = folders.find((f) => f.bitbucketRepos?.some((x) => sameRepo(x, repo.repo)));
            const compare = compareBranches(order, (b) => started.at.get(`${key} ${b.name}`));
            const hidden = rows.length - shown.length;
            return (
              <section key={key} data-testid="branches-repo" data-repo={key}>
                <h3 className="mb-2 flex items-center gap-2 px-1 text-xs font-medium text-muted-foreground">
                  {folder && (
                    <>
                      <FolderGlyph icon={folder.icon} color={null} className="size-3.5" />
                      <span className="truncate text-foreground">{basename(folder.path)}</span>
                      <span aria-hidden>·</span>
                    </>
                  )}
                  <span className={cn("truncate", !folder && "text-foreground")}>{repo.repo.name}</span>
                  <Tooltip content="Open the repository's branches in Bitbucket">
                    <button className="ml-auto rounded p-1 hover:bg-foreground/[0.04] hover:text-foreground" onClick={() => void openExternal(`https://bitbucket.org/${key}/branches/`)} aria-label="Open in Bitbucket">
                      <ExternalLink className="size-3.5" />
                    </button>
                  </Tooltip>
                </h3>
                {repo.error ? (
                  <LoadError error={repo.error} onRetry={repo.refetch} className="px-1" />
                ) : !repo.branches ? (
                  <p className="flex items-center gap-2 px-1 text-sm text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" /> Loading…
                  </p>
                ) : shown.length ? (
                  <div className="divide-y rounded-lg border">
                    {[...shown]
                      .sort((a, b) => compare(a.branch, b.branch))
                      .map((r) => (
                        <BranchRow key={r.branch.name} row={r} pipeline={repo.pipelines.get(r.branch.name)} showStarted={sort === "started"} />
                      ))}
                  </div>
                ) : (
                  <p className="px-1 text-sm text-muted-foreground">{rows.length ? `No commits in the last ${ACTIVE_DAYS / 30} months.` : "No branches."}</p>
                )}
                {hidden > 0 && (
                  <button
                    className="mt-1.5 rounded px-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
                    onClick={() => (latestOnly ? onProject(projectOf(repo)) : setOlder((o) => [...o, key]))}
                    data-testid="branches-more"
                  >
                    {latestOnly ? `${hidden} more` : `Show ${hidden} without commits in the last ${ACTIVE_DAYS / 30} months`}
                  </button>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** True once the element has been on screen: what a row looks up waits for that. */
function useSeen<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    // The element's own window's (the page can be in a window of its own).
    const Observer = (el.ownerDocument.defaultView as typeof globalThis | null)?.IntersectionObserver ?? IntersectionObserver;
    const o = new Observer((entries) => entries.some((e) => e.isIntersecting) && setSeen(true));
    o.observe(el);
    return () => o.disconnect();
  }, [seen]);
  return [ref, seen] as const;
}

const chip = "inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium";
const count = (n: number, one: string, more = false) => `${n}${more ? "+" : ""} ${n === 1 ? one : `${one}s`}`;

function BranchRow({ row, pipeline, showStarted }: { row: Row; pipeline: Pipeline | undefined; showStarted: boolean }) {
  const { repo, branch, base, prs } = row;
  const [ref, seen] = useSeen<HTMLDivElement>();
  const { data: detail, error } = useQuery({ ...branchDetailQuery(repo, branch), enabled: seen && !!base });
  const [deleting, setDeleting] = useState(false);
  const jiraEnabled = usePluginEnabled("jira");
  const jiraConnected = useUI((s) => s.settings.jiraAccounts.length > 0);
  const tickets = jiraEnabled && jiraConnected ? jiraKeys({ title: "", source: branch.name }) : [];
  const remove = async () => {
    setDeleting(true);
    try {
      if (await confirmDelete(row)) await deleteBranch(repo, branch);
    } catch (e) {
      showError(e, `Couldn't delete ${branch.name}`);
    } finally {
      setDeleting(false);
    }
  };
  return (
    <div ref={ref} className="group relative px-3 py-2" data-testid="branch-row" data-branch={branch.name}>
      <div className="flex min-w-0 items-center gap-2">
        {pipeline ? (
          <Tooltip content={`Pipeline #${pipeline.number}, ${ago(pipeline.created)}`}>
            <button className="flex shrink-0" onClick={() => void openExternal(pipelineUrl(repo.repo, pipeline))} aria-label={`Open pipeline #${pipeline.number} in Bitbucket`} data-testid="branch-pipeline" data-state={pipeline.state}>
              <StateIcon state={pipeline.state} />
            </button>
          </Tooltip>
        ) : (
          <GitBranch className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-16 truncate font-mono text-[12.5px] font-medium" title={branch.name} data-testid="branch-name">
          {branch.name}
        </span>
        {!base && branch.name === repo.main && <span className={cn(chip, "bg-muted text-muted-foreground")}>Main</span>}
        {prs.map((p) => (
          <Tooltip key={p.id} content={`${p.title} (into ${p.destination})`}>
            <button className={cn(chip, "bg-primary/10 text-primary hover:bg-primary/20")} onClick={() => useUI.getState().openInTab(pullRequestView(`${refOf(repo)}/${p.id}`))} data-testid="branch-pr">
              <GitPullRequest className="size-3" /> #{p.id}
            </button>
          </Tooltip>
        ))}
        {tickets.map((k) => (
          <button
            key={k}
            className={cn(chip, "hidden border font-mono hover:bg-muted @lg:inline-flex")} // the name goes first in a narrow page
            // The Jira plugin's ticket page, by id (plugins don't import each other).
            onClick={() => useUI.getState().setView({ kind: "plugin", plugin: "jira", page: "issue", param: k }, { preview: true })}
            title="Open the ticket"
            data-testid="branch-ticket"
          >
            <Ticket className="size-3 text-muted-foreground" /> {k}
          </button>
        ))}
        <span className="ml-auto flex shrink-0 items-center gap-2 pl-1">{base && <Standing detail={detail} error={error} base={base.name} />}</span>
      </div>
      <div className="mt-0.5 flex min-w-0 items-center gap-1.5 pl-6 text-xs text-muted-foreground">
        <span className="min-w-0 truncate" title={branch.message} data-testid="branch-commit">
          {branch.message}
        </span>
        <span className="ml-auto max-w-32 shrink-0 truncate pl-2">{branch.author.name}</span>
        <span aria-hidden>·</span>
        <span className="shrink-0" title={`Latest commit ${when(branch.date)}${detail?.started ? `\nFirst commit of its own ${when(detail.started)}` : ""}`} data-testid="branch-date">
          {showStarted && base ? (detail?.started ? `started ${ago(detail.started)}` : detail ? "no commits of its own" : ago(branch.date)) : ago(branch.date)}
        </span>
      </div>
      <div
        className={cn(
          "absolute bottom-1 right-1.5 flex items-center rounded-md border bg-background shadow-raised transition-opacity focus-within:opacity-100 group-hover:opacity-100",
          deleting ? "opacity-100" : "opacity-0",
        )}
      >
        <CopyName name={branch.name} />
        <Tooltip content="Open in Bitbucket">
          <Button size="icon-sm" variant="ghost" onClick={() => void openExternal(`https://bitbucket.org/${refOf(repo)}/branch/${branch.name.split("/").map(encodeURIComponent).join("/")}`)} aria-label="Open the branch in Bitbucket" data-testid="branch-open">
            <ExternalLink />
          </Button>
        </Tooltip>
        {/* Never the main branch (nor one Forgor can't compare with it) */}
        {base && (
          <Tooltip content="Delete branch">
            <Button size="icon-sm" variant="ghost" className="hover:text-destructive" onClick={() => void remove()} disabled={deleting} aria-label={`Delete ${branch.name}`} data-testid="branch-delete">
              {deleting ? <Loader2 className="animate-spin" /> : <Trash2 />}
            </Button>
          </Tooltip>
        )}
      </div>
    </div>
  );
}

/** Conflicts, and how far ahead and behind its base the branch is. */
function Standing({ detail, error, base }: { detail: BranchDetail | undefined; error: unknown; base: string }) {
  if (error)
    return (
      <Tooltip content={`Couldn't compare it with ${base}: ${String((error as Error).message ?? error)}`}>
        <CircleHelp className="size-3.5 text-muted-foreground" aria-label="Couldn't compare" data-testid="branch-unknown" />
      </Tooltip>
    );
  if (!detail) return null;
  const { ahead, aheadMore, behind, conflicts } = detail;
  if (!ahead)
    return (
      <Tooltip content={`It has no commits that aren't in ${base}${behind ? `, and is ${behind >= 100 ? "100+ commits" : count(behind, "commit")} behind` : ""}`}>
        <span className={cn(chip, "bg-success/15 text-success")} data-testid="branch-in-base">
          <GitMerge className="size-3" /> In {base}
        </span>
      </Tooltip>
    );
  return (
    <>
      {conflicts === null ? (
        <Tooltip content={`Couldn't check for merge conflicts with ${base}`}>
          <CircleHelp className="size-3.5 text-muted-foreground" aria-label="Couldn't check for merge conflicts" data-testid="branch-conflicts-unknown" />
        </Tooltip>
      ) : (
        conflicts.length > 0 && (
          <Tooltip content={<span className="whitespace-pre-line break-all">{[`Conflicts with ${base} in:`, ...conflicts.slice(0, 10), ...(conflicts.length > 10 ? [`and ${conflicts.length - 10} more`] : [])].join("\n")}</span>}>
            <span className={cn(chip, "bg-destructive/12 text-destructive")} aria-label={count(conflicts.length, "conflict")} data-testid="branch-conflicts">
              <TriangleAlert className="size-3" /> {conflicts.length}
              <span className="hidden @lg:inline">{conflicts.length === 1 ? "conflict" : "conflicts"}</span>
            </span>
          </Tooltip>
        )
      )}
      {/* Conflicts say more: in a very narrow page only those */}
      <Tooltip content={`${count(ahead, "commit", aheadMore)} ahead of ${base}, ${behind >= 100 ? "100+ commits" : count(behind, "commit")} behind`}>
        <span className={cn("items-center gap-1.5 text-xs tabular-nums text-muted-foreground", conflicts?.length ? "hidden @sm:flex" : "flex")} data-testid="branch-standing">
          <span className="flex items-center">
            <ArrowUp className="size-3" />
            {ahead}
            {aheadMore && "+"}
          </span>
          <span className="flex items-center">
            <ArrowDown className="size-3" />
            {behind >= 100 ? "100+" : behind}
          </span>
        </span>
      </Tooltip>
    </>
  );
}

function CopyName({ name }: { name: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = () =>
    navigator.clipboard
      .writeText(name)
      .then(() => setCopied(true))
      .catch((e) => showError(e, "Couldn't copy the branch name"));
  return (
    <Tooltip content={copied ? "Copied" : "Copy name"}>
      <Button size="icon-sm" variant="ghost" onClick={() => void copy()} aria-label={copied ? "Copied" : "Copy the branch name"} data-testid="branch-copy">
        {copied ? <Check className="text-success" /> : <Copy />}
      </Button>
    </Tooltip>
  );
}

/** Asks first, saying what would be lost. */
async function confirmDelete({ repo, branch, base, prs }: Row) {
  // Usually known already; not when Bitbucket couldn't answer, and then the question says so.
  const detail = await queryClient.fetchQuery(branchDetailQuery(repo, branch)).catch(() => null);
  const into = repo.prs.filter((p) => p.destination === branch.name);
  const lines = [
    !detail
      ? `Forgor couldn't check whether everything on it is in ${base!.name}. Commits that are only on this branch are lost.`
      : detail.ahead
        ? `It has ${count(detail.ahead, "commit", detail.aheadMore)} that ${detail.ahead === 1 ? "isn't" : "aren't"} in ${base!.name} (a squashed merge also counts as not in there). Without another copy ${detail.ahead === 1 ? "it's" : "they're"} lost.`
        : `Everything on it is in ${base!.name}.`,
    ...prs.map((p) => `Pull request #${p.id} is still open from this branch and can't be merged without it.`),
    ...(into.length ? [`${count(into.length, "open pull request")} ${into.length === 1 ? "goes" : "go"} into this branch.`] : []),
  ];
  return confirmDialog({ title: `Delete ${branch.name}?`, message: `${lines.join("\n\n")}\n\nThis deletes it in Bitbucket, for everyone.`, confirmLabel: "Delete branch", destructive: true });
}
