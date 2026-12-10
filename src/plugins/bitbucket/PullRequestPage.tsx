import { useMemo, useState, type ReactNode } from "react";
import { tabClass, tabStripClass } from "@/components/ui/tabs";
import { showError } from "@/components/Toasts";
import { format, isToday, isYesterday } from "date-fns";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  CircleAlert,
  Clock,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Ticket,
  TriangleAlert,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useUI } from "@/app/store";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import { TabBackButton } from "@/components/TabBack";
import { CopyLinkButton } from "@/components/CopyLinkButton";
import { LoadError } from "@/components/LoadError";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Avatar, CollapsedCompose, Section } from "@/components/Compose";
import { MarkdownEditor } from "@/components/MarkdownEditor";
import { confirmDialog } from "@/components/ConfirmDialog";
import { FolderLabel } from "@/features/folder/folderColors";
import { openExternal } from "@/platform/os";
import { cn } from "@/lib/utils";
import { MERGE_STRATEGY_LABELS, commentThreads, jiraKeys, mentionNames, myReview, withMentionIds, parsePrRef, type PrEvent, type PrPerson, type PullRequest, type ReviewState } from "@/lib/bitbucket";
import { usePluginEnabled } from "../host";
import {
  approvePr,
  declinePr,
  mergePr,
  requestChangesPr,
  updatePr,
  useBitbucketAccounts,
  useBuilds,
  useDiffStat,
  useMergeConflicts,
  useFolderForPullRequest,
  usePrActivity,
  usePrComments,
  usePipelines,
  usePrCommits,
  usePrPeople,
  usePullRequest,
  usePullRequestRefreshing,
  refreshPullRequest,
  pullRequestView,
} from "./state";
import { BuildIcon, DraftChip, buildSummary } from "./PullRequestRow";
import { CommentText, CommentThread, NewComment, ago, run, when } from "./PrComments";
import { PrFiles } from "./PrFiles";
import { PrCommits } from "./PrCommits";
import { PipelineTabIcon, PrPipelines } from "./PrPipelines";

/** A pull request as a page (its own tab), laid out like Bitbucket's: overview (description, activity), files changed, commits; reviewers and details on the right. */
export function PullRequestPage({ param }: { param: string }) {
  const ref = parsePrRef(param);
  const { data: pr, error, isLoading, refetch } = usePullRequest(ref);
  const refreshing = usePullRequestRefreshing(ref);
  if (!ref) return null;

  return (
    <div className="mx-auto max-w-6xl px-8 pb-12" data-testid="pr-detail">
      {/* Stays at the top while the pull request scrolls. */}
      <div className="sticky top-0 z-20 -mx-8 mb-3 flex items-center justify-between gap-2 bg-background px-8 pb-2 pt-5" data-testid="pr-bar">
        <span className="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground">
          <TabBackButton view={pullRequestView(param)} />
          <span>{ref.workspace}</span>
          <span>/</span>
          <span>{pr?.repo.name ?? ref.slug}</span>
          <span>/</span>
          <span>Pull requests</span>
        </span>
        <div className="flex shrink-0 items-center">
          <Tooltip content="Refresh">
            <Button size="icon" variant="ghost" onClick={() => void refreshPullRequest(ref).catch(showError)} aria-label="Refresh" disabled={refreshing} data-testid="pr-refresh" data-page-refresh>
              <RefreshCw className={refreshing ? "animate-spin" : undefined} />
            </Button>
          </Tooltip>
          {pr && <CopyLinkButton url={pr.url} testId="pr-copy-link" />}
          {pr && (
            <Button size="sm" variant="ghost" onClick={() => void openExternal(pr.url)} data-testid="open-in-bitbucket">
              <ExternalLink /> Open in Bitbucket
            </Button>
          )}
        </div>
      </div>
      {isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading…
        </p>
      ) : error || !pr ? (
        <LoadError error={error} fallback="Not found" onRetry={refetch} testId="pr-error" />
      ) : (
        <PullRequestBody pr={pr} />
      )}
    </div>
  );
}

/** The pull request's tab: its title once loaded (from the same cached query as the page). */
/** For the work log: the pull request and its folder. */
export function usePullRequestWorkSubject(param: string | undefined) {
  const ref = param ? parsePrRef(param) : null;
  const { data: pr } = usePullRequest(ref);
  const folder = useFolderForPullRequest(pr ?? undefined);
  if (!param || !ref) return null;
  return { kind: "pull-request", ref: `bitbucket:${param}`, title: pr ? `${ref.slug} #${ref.id} ${pr.title}` : `${ref.slug} #${ref.id}`, folderId: folder?.id ?? null };
}

export function usePullRequestTab(param: string | undefined) {
  const ref = param ? parsePrRef(param) : null;
  const { data: pr } = usePullRequest(ref);
  return { label: pr ? pr.title : ref ? `${ref.slug} #${ref.id}` : "Pull request", icon: GitPullRequest };
}

type Tab = "overview" | "files" | "commits" | "pipelines";

function PullRequestBody({ pr }: { pr: PullRequest }) {
  const [tab, setTab] = useState<Tab>("overview");
  const { data: diff } = useDiffStat(pr);
  const { data: commits } = usePrCommits(pr);
  const { data: pipelines } = usePipelines(pr);
  const conflicts = useMergeConflicts(pr);
  return (
    <>
      {pr.state === "OPEN" && conflicts.length > 0 && <ConflictsNotice pr={pr} files={conflicts} />}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1">
          <Title pr={pr} />
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <Avatar name={pr.author.name} src={pr.author.avatar} size={22} />
            <span className="flex min-w-0 items-center gap-1.5 font-mono" data-testid="pr-branches">
              <span className="max-w-72 truncate rounded bg-muted px-1.5 py-0.5" title={pr.source}>
                {pr.source}
              </span>
              <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="max-w-72 truncate rounded bg-muted px-1.5 py-0.5" title={pr.destination}>
                {pr.destination}
              </span>
            </span>
            <StateBadge state={pr.state} />
            {pr.draft && <DraftChip />}
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            #{pr.id} · {pr.author.name} · Created <span title={when(pr.created)}>{ago(pr.created)}</span> · Last updated <span title={when(pr.updated)}>{ago(pr.updated)}</span>
          </p>
        </div>
        <ReviewActions pr={pr} conflicts={conflicts} />
      </div>

      <div className={cn(tabStripClass, "mt-5")} role="tablist">
        <TabButton active={tab === "overview"} onClick={() => setTab("overview")} testId="pr-tab-overview">
          Overview
        </TabButton>
        <TabButton active={tab === "files"} onClick={() => setTab("files")} count={diff?.files} testId="pr-tab-files">
          Files changed
        </TabButton>
        <TabButton active={tab === "commits"} onClick={() => setTab("commits")} count={commits?.length} testId="pr-tab-commits">
          Commits
        </TabButton>
        <TabButton active={tab === "pipelines"} onClick={() => setTab("pipelines")} testId="pr-tab-pipelines">
          Pipelines
          {pipelines?.[0] && <PipelineTabIcon state={pipelines[0].state} />}
        </TabButton>
      </div>

      <div className="mt-5">
        {tab === "overview" ? (
          <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
            <div className="min-w-0">
              <Description pr={pr} />
              <Activity pr={pr} />
            </div>
            <aside className="min-w-0 space-y-4">
              <Builds pr={pr} />
              <Reviewers pr={pr} />
              <Details pr={pr} />
            </aside>
          </div>
        ) : tab === "files" ? (
          <PrFiles pr={pr} />
        ) : tab === "commits" ? (
          <PrCommits pr={pr} />
        ) : (
          <PrPipelines pr={pr} />
        )}
      </div>
    </>
  );
}

function TabButton({ active, onClick, count, children, testId }: { active: boolean; onClick: () => void; count?: number; children: ReactNode; testId: string }) {
  return (
    <button
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={tabClass(active)}
      data-testid={testId}
    >
      {children}
      {count !== undefined && <span className="text-[11.5px] tabular-nums text-muted-foreground">{count}</span>}
    </button>
  );
}

const STATE_BADGE: Record<string, { label: string; cls: string }> = {
  OPEN: { label: "Open", cls: "bg-primary/15 text-primary" },
  MERGED: { label: "Merged", cls: "bg-success/15 text-success" },
  DECLINED: { label: "Declined", cls: "bg-destructive/15 text-destructive" },
  SUPERSEDED: { label: "Superseded", cls: "bg-muted text-muted-foreground" },
};

function StateBadge({ state }: { state: string }) {
  const s = STATE_BADGE[state] ?? { label: state, cls: "bg-muted text-muted-foreground" };
  return (
    <span className={cn("rounded px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide", s.cls)} data-testid="pr-state">
      {s.label}
    </span>
  );
}

// ---------------------------------------------------------------- title

function Title({ pr }: { pr: PullRequest }) {
  const editable = pr.role === "mine" && pr.state === "OPEN";
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const text = draft?.trim();
    if (!text || text === pr.title) return setDraft(null);
    setBusy(true);
    if (await run("Couldn't rename the pull request", () => updatePr(pr, { title: text }))) setDraft(null);
    setBusy(false);
  };
  if (draft !== null)
    return (
      <Input
        autoFocus
        value={draft}
        disabled={busy}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === "Enter") void save();
          if (e.key === "Escape") {
            e.stopPropagation();
            setDraft(null);
          }
        }}
        className="h-auto py-1 text-xl font-semibold"
        aria-label="Title"
        data-testid="pr-title-input"
      />
    );
  return (
    <h1
      className={cn("-mx-1 rounded px-1 text-xl font-semibold leading-snug tracking-tight", editable && "cursor-text hover:bg-muted/60")}
      onClick={() => editable && setDraft(pr.title)}
      title={editable ? "Click to edit" : undefined}
      data-testid="pr-title"
    >
      {pr.title}
    </h1>
  );
}

// ---------------------------------------------------------------- review, merge, decline

/** Like Bitbucket's own: the merge waits until the conflicts are resolved (in the branch, not here). At the top of the page, above the title, so it can't be missed. */
function ConflictsNotice({ pr, files }: { pr: PullRequest; files: string[] }) {
  return (
    <div className="mb-5 flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3.5 text-sm" role="alert" data-testid="pr-conflicts">
      <TriangleAlert className="mt-0.5 size-5 shrink-0 text-destructive" />
      <div className="min-w-0">
        <p className="text-base font-semibold">This pull request has merge conflicts and can't be merged</p>
        <p className="mt-1 text-muted-foreground">
          Resolve the conflicts in {files.length === 1 ? "this file" : `these ${files.length} files`} first, by merging <span className="font-mono">{pr.destination}</span> into <span className="font-mono">{pr.source}</span>:
        </p>
        <ul className="mt-1 space-y-0.5 font-mono text-xs">
          {files.slice(0, 8).map((f) => (
            <li key={f} className="truncate" title={f}>
              {f}
            </li>
          ))}
          {files.length > 8 && <li className="text-muted-foreground">and {files.length - 8} more</li>}
        </ul>
        <button className="mt-1.5 inline-flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline" onClick={() => void openExternal(pr.url)}>
          Open in Bitbucket <ExternalLink className="size-3" />
        </button>
      </div>
    </div>
  );
}

function ReviewActions({ pr, conflicts }: { pr: PullRequest; conflicts: string[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [merging, setMerging] = useState(false);
  if (pr.state !== "OPEN") return null;
  const review = myReview(pr);
  const mine = pr.role === "mine";
  const act = async (what: string, label: string, fn: () => Promise<unknown>) => {
    setBusy(what);
    await run(label, fn);
    setBusy(null);
  };
  const decline = async () => {
    if (!(await confirmDialog({ title: "Decline this pull request?", message: `“${pr.title}” is closed without merging. It can't be reopened from Forgor.`, confirmLabel: "Decline", destructive: true }))) return;
    await act("decline", "Couldn't decline the pull request", () => declinePr(pr));
  };
  return (
    <div className="flex shrink-0 items-center gap-2" data-testid="pr-actions">
      {!mine && (
        <>
          <Button
            size="sm"
            variant="outline"
            className={cn(review === "changes_requested" && "border-warning/60 bg-warning/10 text-warning hover:bg-warning/20")}
            disabled={!!busy}
            onClick={() => void act("changes", "Couldn't change your review", () => requestChangesPr(pr, review !== "changes_requested"))}
            aria-pressed={review === "changes_requested"}
            data-testid="pr-request-changes"
          >
            {busy === "changes" ? <Loader2 className="animate-spin" /> : <CircleAlert />}
            {review === "changes_requested" ? "Changes requested" : "Request changes"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className={cn(review === "approved" && "border-success/60 bg-success/10 text-success hover:bg-success/20")}
            disabled={!!busy}
            onClick={() => void act("approve", "Couldn't change your review", () => approvePr(pr, review !== "approved"))}
            aria-pressed={review === "approved"}
            data-testid="pr-approve"
          >
            {busy === "approve" ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}
            {review === "approved" ? "Approved" : "Approve"}
          </Button>
        </>
      )}
      <Button
        size="sm"
        disabled={!!busy || pr.draft || conflicts.length > 0}
        onClick={() => setMerging(true)}
        title={pr.draft ? "A draft can't be merged" : conflicts.length ? "Resolve the merge conflicts first" : undefined}
        data-testid="pr-merge"
      >
        <GitMerge /> Merge
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" aria-label="More" disabled={!!busy} data-testid="pr-more">
            {busy === "decline" ? <Loader2 className="animate-spin" /> : <MoreHorizontal />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void openExternal(pr.url)}>
            <ExternalLink /> Open in Bitbucket
          </DropdownMenuItem>
          <DropdownMenuItem destructive onSelect={() => void decline()} data-testid="pr-decline">
            <GitPullRequestClosed /> Decline
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {merging && <MergeDialog pr={pr} onClose={() => setMerging(false)} />}
    </div>
  );
}

function MergeDialog({ pr, onClose }: { pr: PullRequest; onClose: () => void }) {
  const strategies = pr.mergeStrategies.length ? pr.mergeStrategies : [];
  const [strategy, setStrategy] = useState(pr.defaultMergeStrategy ?? strategies[0] ?? "");
  const [closeSource, setCloseSource] = useState(pr.closeSourceBranch);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const approvals = pr.reviewers.filter((r) => r.state === "approved").length;
  const changes = pr.reviewers.some((r) => r.state === "changes_requested");
  const merge = async () => {
    setBusy(true);
    const ok = await run("Couldn't merge the pull request", () => mergePr(pr, { strategy: strategy || null, closeSourceBranch: closeSource, message }));
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent title="Merge pull request" data-testid="pr-merge-dialog">
        <div className="space-y-4 text-sm">
          <p className="flex min-w-0 items-center gap-1.5 font-mono text-xs">
            <span className="truncate rounded bg-muted px-1.5 py-0.5">{pr.source}</span>
            <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate rounded bg-muted px-1.5 py-0.5">{pr.destination}</span>
          </p>
          {(changes || (pr.reviewers.length > 0 && approvals === 0)) && (
            <p className="flex items-start gap-2 rounded border border-warning/40 bg-warning/10 px-2.5 py-2 text-xs">
              <CircleAlert className="mt-px size-3.5 shrink-0 text-warning" />
              {changes ? "A reviewer requested changes." : "Nobody has approved it yet."}
            </p>
          )}
          {strategies.length > 0 && (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted-foreground">Merge strategy</span>
              <Select value={strategy} onChange={setStrategy} options={strategies.map((s) => ({ value: s, label: MERGE_STRATEGY_LABELS[s] ?? s }))} className="w-full" aria-label="Merge strategy" />
            </label>
          )}
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">Commit message (optional)</span>
            <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} placeholder={`Merged in ${pr.source} (pull request #${pr.id})`} />
          </label>
          <label className="flex items-center gap-2">
            <Switch checked={closeSource} onCheckedChange={setCloseSource} aria-label="Delete the source branch" />
            Delete <span className="font-mono text-xs">{pr.source}</span> after merging
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void merge()} disabled={busy} data-testid="pr-merge-confirm">
              {busy ? <Loader2 className="animate-spin" /> : <GitMerge />} Merge
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- description

function Description({ pr }: { pr: PullRequest }) {
  const editable = pr.role === "mine" && pr.state === "OPEN";
  /** The description being edited, mentions written as names (`@{id}` would show as code). */
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (markdown: string) => {
    setBusy(true);
    const people = pr.people.filter((p) => p.accountId).map((p) => ({ accountId: p.accountId!, name: p.name }));
    if (await run("Couldn't save the description", () => updatePr(pr, { description: withMentionIds(markdown, people) }))) setDraft(null);
    setBusy(false);
  };
  return (
    <Section
      title="Description"
      className="mt-0"
      testId="pr-description-section"
      right={
        editable &&
        draft === null && (
          <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setDraft(mentionNames(pr.description, pr.people))} data-testid="pr-description-edit">
            <Pencil /> Edit
          </Button>
        )
      }
    >
      {draft !== null ? (
        <MarkdownEditor initial={draft} onSubmit={(md) => void save(md)} onCancel={() => setDraft(null)} busy={busy} autoFocus testId="pr-description-editor" />
      ) : pr.description.trim() ? (
        <div data-testid="pr-description">
          <CommentText raw={pr.description} people={pr.people} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="pr-description">
          No description.
        </p>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- activity

type Entry = { at: string; key: string } & ({ kind: "event"; event: PrEvent } | { kind: "thread"; thread: ReturnType<typeof commentThreads>[number] });

const dayLabel = (iso: string) => {
  const d = new Date(iso);
  return isToday(d) ? "Today" : isYesterday(d) ? "Yesterday" : format(d, "d MMMM yyyy");
};

/** Newest first, by day: comment threads (on the PR and on lines) and what happened (opened, reviews, reviewers, merged). */
function Activity({ pr }: { pr: PullRequest }) {
  const { data: comments = [], isLoading } = usePrComments(pr);
  const { data: events = [] } = usePrActivity(pr);
  const me = useBitbucketAccounts().find((a) => a.uuid === pr.me);
  const [writing, setWriting] = useState(false);
  const entries = useMemo(() => {
    const list: Entry[] = [
      ...events.map((event, i): Entry => ({ kind: "event", event, at: event.at, key: `e${i}` })),
      ...commentThreads(comments).map((thread): Entry => ({ kind: "thread", thread, at: thread.root.created, key: `c${thread.root.id}` })),
    ];
    return list.sort((a, b) => b.at.localeCompare(a.at));
  }, [comments, events]);
  const days: { label: string; entries: Entry[] }[] = [];
  for (const e of entries) {
    const label = e.at ? dayLabel(e.at) : "Earlier";
    if (days[days.length - 1]?.label === label) days[days.length - 1].entries.push(e);
    else days.push({ label, entries: [e] });
  }
  return (
    <Section title={`Activity${comments.length ? ` · ${comments.filter((c) => !c.deleted).length}` : ""}`} testId="pr-activity">
      <div className="flex gap-3">
        <Avatar name={me?.displayName ?? "Me"} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          {writing ? (
            <NewComment pr={pr} onDone={() => setWriting(false)} testId="pr-comment-box" />
          ) : (
            <CollapsedCompose placeholder="What do you want to say?" onOpen={() => setWriting(true)} testId="pr-comment-open" />
          )}
        </div>
      </div>
      {isLoading ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="mt-5 space-y-5" data-testid="pr-timeline">
          {days.map((d) => (
            <div key={d.label}>
              <p className="mb-2.5 text-xs font-semibold text-muted-foreground">{d.label}</p>
              <ul className="space-y-3">
                {d.entries.map((e) => (
                  <li key={e.key}>{e.kind === "event" ? <EventLine event={e.event} /> : <CommentThread pr={pr} root={e.thread.root} replies={e.thread.replies} showPath />}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

function EventLine({ event: e }: { event: PrEvent }) {
  const [Icon, text] = eventText(e);
  return (
    <div className="flex items-center gap-2 text-[13px]" data-testid="pr-event" data-kind={e.kind}>
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted">
        <Icon className="size-3.5 text-muted-foreground" />
      </span>
      <span className="min-w-0">
        <span className="font-semibold">{e.who.name}</span> {text}
        {(e.kind === "opened" || e.kind === "state") && " the pull request"}{" "}
        <span className="text-xs text-muted-foreground" title={when(e.at)}>
          {ago(e.at)}
        </span>
      </span>
    </div>
  );
}

function eventText(e: PrEvent): [typeof Users, ReactNode] {
  const names = (people: PrPerson[]) => people.map((p) => p.name).join(", ");
  switch (e.kind) {
    case "opened":
      return [GitPullRequest, <Tag cls="bg-primary/15 text-primary">Opened</Tag>];
    case "approved":
      return [CheckCircle2, <Tag cls="bg-success/15 text-success">Approved</Tag>];
    case "changes_requested":
      return [CircleAlert, <Tag cls="bg-warning/15 text-warning">Requested changes</Tag>];
    case "reviewers":
      return [
        Users,
        <>
          {e.added.length > 0 && <>added {names(e.added)} as {e.added.length === 1 ? "reviewer" : "reviewers"}</>}
          {e.added.length > 0 && e.removed.length > 0 && "; "}
          {e.removed.length > 0 && <>removed {names(e.removed)}</>}
        </>,
      ];
    case "state":
      return [e.state === "MERGED" ? GitMerge : GitPullRequestClosed, <Tag cls={STATE_BADGE[e.state]?.cls ?? "bg-muted"}>{STATE_BADGE[e.state]?.label ?? e.state}</Tag>];
  }
}

function Tag({ cls, children }: { cls: string; children: ReactNode }) {
  return <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium", cls)}>{children}</span>;
}

// ---------------------------------------------------------------- sidebar

function Box({ title, right, children, testId }: { title: ReactNode; right?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <div className="rounded-md border p-4" data-testid={testId}>
      <div className="mb-3 flex items-center gap-2">
        <p className="text-sm font-semibold">{title}</p>
        <div className="ml-auto">{right}</div>
      </div>
      {children}
    </div>
  );
}

function Builds({ pr }: { pr: PullRequest }) {
  const { data: builds = [] } = useBuilds(pr);
  if (!builds.length) return null;
  return (
    <Box title={`${builds.length} ${builds.length === 1 ? "build" : "builds"}`}>
      <ul className="space-y-1.5 text-[13px]" data-testid="pr-builds">
        {builds.map((b) => (
          <li key={b.key} className="flex min-w-0 items-center gap-1.5">
            <BuildIcon summary={buildSummary(b)} />
            {b.url ? (
              <button className="min-w-0 truncate text-left hover:underline" onClick={() => void openExternal(b.url)} title="Open the build">
                {b.name}
              </button>
            ) : (
              <span className="min-w-0 truncate">{b.name}</span>
            )}
          </li>
        ))}
      </ul>
    </Box>
  );
}

const REVIEW_ICON: Record<ReviewState, { icon: typeof Clock; cls: string; label: string }> = {
  approved: { icon: CheckCircle2, cls: "text-success", label: "Approved" },
  changes_requested: { icon: CircleAlert, cls: "text-warning", label: "Changes requested" },
  waiting: { icon: Clock, cls: "text-muted-foreground", label: "Not reviewed yet" },
};

function Reviewers({ pr }: { pr: PullRequest }) {
  const [busy, setBusy] = useState(false);
  const editable = pr.state === "OPEN";
  const set = async (uuids: string[], label: string) => {
    setBusy(true);
    await run(label, () => updatePr(pr, { reviewers: uuids }));
    setBusy(false);
  };
  const uuids = pr.reviewers.map((r) => r.person.uuid);
  return (
    <Box title={`${pr.reviewers.length} ${pr.reviewers.length === 1 ? "reviewer" : "reviewers"}`} right={busy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />} testId="pr-reviewers-box">
      {pr.reviewers.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">None</p>
      ) : (
        <ul className="space-y-2 text-[13px]" data-testid="pr-reviewers">
          {pr.reviewers.map((r) => {
            const s = REVIEW_ICON[r.state];
            return (
              <li key={r.person.uuid} className="group flex min-w-0 items-center gap-2" title={s.label} data-state={r.state}>
                <s.icon className={cn("size-4 shrink-0", s.cls)} aria-label={s.label} />
                <Avatar name={r.person.name} src={r.person.avatar} size={22} />
                <span className="min-w-0 flex-1 truncate">
                  {r.person.name}
                  {r.person.uuid === pr.me && <span className="text-muted-foreground"> (you)</span>}
                </span>
                {editable && (
                  <button
                    className="invisible rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground group-hover:visible"
                    onClick={() => void set(uuids.filter((u) => u !== r.person.uuid), "Couldn't remove the reviewer")}
                    disabled={busy}
                    aria-label={`Remove ${r.person.name}`}
                    data-testid="pr-reviewer-remove"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {editable && <AddReviewer pr={pr} disabled={busy} onAdd={(uuid) => void set([...uuids, uuid], "Couldn't add the reviewer")} />}
    </Box>
  );
}

function AddReviewer({ pr, disabled, onAdd }: { pr: PullRequest; disabled: boolean; onAdd: (uuid: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { data: people = [], isLoading } = usePrPeople(pr, open);
  const q = query.trim().toLowerCase();
  const shown = people.filter((p) => p.uuid !== pr.author.uuid && !pr.reviewers.some((r) => r.person.uuid === p.uuid) && p.name.toLowerCase().includes(q)).slice(0, 30);
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <button className="mt-3 flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground disabled:opacity-50" disabled={disabled} data-testid="pr-add-reviewer">
          <UserPlus className="size-3.5" /> Add reviewer
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-1" data-testid="pr-reviewer-picker">
        <div className="relative mb-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people" className="h-8 pl-7" aria-label="Search people" />
        </div>
        <ul className="max-h-64 overflow-y-auto text-sm">
          {isLoading && <li className="px-2 py-1.5 text-muted-foreground">Loading…</li>}
          {!isLoading && shown.length === 0 && <li className="px-2 py-1.5 text-muted-foreground">Nobody found.</li>}
          {shown.map((p) => (
            <li key={p.uuid}>
              <button
                className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-muted"
                onClick={() => {
                  setOpen(false);
                  onAdd(p.uuid);
                }}
                data-testid="pr-reviewer-option"
              >
                <Avatar name={p.name} src={p.avatar} size={20} /> <span className="truncate">{p.name}</span>
                <Plus className="ml-auto size-3.5 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function Details({ pr }: { pr: PullRequest }) {
  const folder = useFolderForPullRequest(pr);
  // Clickable when Jira is on and connected (its page shows the ticket).
  const jiraEnabled = usePluginEnabled("jira");
  const jiraConnected = useUI((s) => s.settings.jiraAccounts.length > 0);
  const jiraOn = jiraEnabled && jiraConnected;
  const keys = jiraKeys(pr);
  return (
    <Box title="Details">
      <dl className="space-y-3.5 text-[13px]">
        <Field label="Repository">
          <span className="flex flex-wrap items-center gap-2">
            {pr.repo.name}
            {folder && (
              <button className="inline-flex" onClick={() => useUI.getState().openFolder(folder.id)} title="Open the linked folder">
                <FolderLabel folderId={folder.id} className="text-xs [&_svg]:size-3.5" />
              </button>
            )}
          </span>
        </Field>
        <Field label="Author">
          <span className="flex min-w-0 items-center gap-2">
            <Avatar name={pr.author.name} src={pr.author.avatar} size={22} /> <span className="truncate">{pr.author.name}</span>
          </span>
        </Field>
        {keys.length > 0 && (
          <Field label={keys.length === 1 ? "Ticket" : "Tickets"}>
            <span className="flex flex-wrap gap-1.5" data-testid="pr-tickets">
              {keys.map((k) =>
                jiraOn ? (
                  <button
                    key={k}
                    className="inline-flex items-center gap-1 rounded border px-1.5 font-mono text-xs hover:bg-muted"
                    // The Jira plugin's ticket page, by id (plugins don't import each other).
                    onClick={() => useUI.getState().setView({ kind: "plugin", plugin: "jira", page: "issue", param: k }, { preview: true })}
                    title="Open the ticket"
                  >
                    <Ticket className="size-3 text-muted-foreground" /> {k}
                  </button>
                ) : (
                  <span key={k} className="font-mono text-xs">
                    {k}
                  </span>
                ),
              )}
            </span>
          </Field>
        )}
        <Field label="Comments">
          <span className="flex items-center gap-1.5" data-testid="pr-comments">
            <MessageSquare className="size-3.5 text-muted-foreground" /> {pr.commentCount}
            {pr.taskCount > 0 && (
              <span className="text-muted-foreground">
                · {pr.taskCount} open {pr.taskCount === 1 ? "task" : "tasks"}
              </span>
            )}
          </span>
        </Field>
        {pr.state === "OPEN" && (
          <Field label="After merging">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              {pr.closeSourceBranch ? <Check className="size-3.5" /> : <X className="size-3.5" />}
              {pr.closeSourceBranch ? "The branch is deleted" : "The branch stays"}
            </span>
          </Field>
        )}
      </dl>
    </Box>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="mb-1 text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}
