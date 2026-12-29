import { useState, type ReactNode } from "react";
import { CircleCheck, CircleDashed, CirclePause, CircleSlash, CircleX, ExternalLink, Loader2, RotateCw, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { showError } from "@/components/Toasts";
import { openExternal } from "@/platform/os";
import { cn } from "@/lib/utils";
import { LoadError } from "@/components/LoadError";
import { formatDuration, pipelineDone, type Pipeline, type PipelineState, type PullRequest } from "@/lib/bitbucket";
import { ago, when } from "./PrComments";
import { repoUrl } from "./PrCommits";
import { Tooltip } from "@/components/ui/tooltip";
import { pipelineRepoOf, rerunPipeline, stopPipeline, useBitbucketAccounts, usePipelines, type PipelineRepo } from "./state";

const STATE: Record<PipelineState, { label: string; icon: typeof CircleCheck; cls: string }> = {
  passed: { label: "Successful", icon: CircleCheck, cls: "text-success" },
  failed: { label: "Failed", icon: CircleX, cls: "text-destructive" },
  running: { label: "In progress", icon: Loader2, cls: "animate-spin text-primary" },
  paused: { label: "Paused", icon: CirclePause, cls: "text-warning" },
  halted: { label: "Halted", icon: CirclePause, cls: "text-warning" },
  pending: { label: "Pending", icon: CircleDashed, cls: "text-muted-foreground" },
  stopped: { label: "Stopped", icon: CircleSlash, cls: "text-muted-foreground" },
};

export function StateIcon({ state, className }: { state: PipelineState; className?: string }) {
  const s = STATE[state];
  return <s.icon className={cn("size-4 shrink-0", s.cls, className)} aria-label={s.label} />;
}

/** The latest run's state, next to the tab's name. */
export const PipelineTabIcon = ({ state }: { state: PipelineState }) => <StateIcon state={state} className="!size-3.5" />;

/** The pipelines tab: the source branch's runs, newest first, each with its state, Stop or Rerun, and a link to it in Bitbucket. */
export function PrPipelines({ pr }: { pr: PullRequest }) {
  const { data: runs, isLoading, error, refetch } = usePipelines(pr);
  const repo = pipelineRepoOf(pr, useBitbucketAccounts());
  return (
    <div data-testid="pr-pipelines-tab">
      <div className="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
        <span className="min-w-0 truncate">
          Pipelines on <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">{pr.source}</span>
        </span>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void openExternal(`${repoUrl(pr)}/pipelines`)}>
          <ExternalLink /> Open in Bitbucket
        </Button>
      </div>
      {isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading…
        </p>
      ) : error ? (
        <PipelinesError error={error} onRetry={refetch} testId="pr-pipelines-error" />
      ) : !runs?.length ? (
        <p className="text-sm text-muted-foreground" data-testid="pr-pipelines-empty">
          No pipelines have run on this branch.
        </p>
      ) : (
        <div className="divide-y rounded-lg border">
          {runs.map((run) => (
            <PipelineRun key={run.uuid} repo={repo} run={run} />
          ))}
        </div>
      )}
    </div>
  );
}

export function PipelinesError({ error, onRetry, testId }: { error: unknown; onRetry?: () => unknown; testId?: string }) {
  return (
    <div className="space-y-1 text-sm" data-testid={testId}>
      <LoadError error={error} onRetry={onRetry} testId={testId ? `${testId}-message` : undefined} />
      <p className="text-muted-foreground">Pipelines need an API token with the scope read:pipeline:bitbucket (and write:pipeline:bitbucket to rerun or stop them).</p>
    </div>
  );
}

/** A run's page in Bitbucket (its steps and logs are there). */
export const pipelineUrl = (repo: Pick<PipelineRepo, "workspace" | "slug">, run: Pipeline) =>
  `https://bitbucket.org/${encodeURIComponent(repo.workspace)}/${encodeURIComponent(repo.slug)}/pipelines/results/${run.number}`;

/** One run: its state, number, what it ran on, who and when, Stop or Rerun, and its page in Bitbucket. `where` replaces the pipeline's name (the repository list shows the branch there). */
export function PipelineRun({ repo, run, where }: { repo: PipelineRepo; run: Pipeline; where?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const act = (what: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    fn()
      .catch((e) => showError(e, what))
      .finally(() => setBusy(false));
  };
  return (
    <section className="flex items-center gap-3 px-3 py-2" data-testid="pr-pipeline" data-number={run.number} data-state={run.state}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <StateIcon state={run.state} />
        <span className="font-medium tabular-nums">#{run.number}</span>
        {(run.state === "halted" || run.state === "paused") && (
          <span
            className="shrink-0 text-xs font-medium text-warning"
            title={run.state === "halted" ? "Bitbucket halted it, usually because another pipeline was deploying to the same environment. Rerun it to continue." : "Waiting for a manual step."}
            data-testid="pr-pipeline-state"
          >
            {STATE[run.state].label}
          </span>
        )}
        <span className="min-w-0 truncate text-sm">{where ?? run.pipeline}</span>
        <span className="hidden min-w-0 truncate text-xs text-muted-foreground md:inline">
          {[run.trigger, run.creator].filter(Boolean).join(" · ")}
          {run.commit && <span className="ml-1.5 font-mono">{run.commit.slice(0, 7)}</span>}
        </span>
      </div>
      <span className="shrink-0 text-xs text-muted-foreground" title={when(run.created)}>
        {ago(run.created)}
        {run.duration != null && ` · ${formatDuration(run.duration)}`}
      </span>
      {pipelineDone(run.state) ? (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => act(`Couldn't run pipeline #${run.number} again`, () => rerunPipeline(repo, run))} data-testid="pr-pipeline-rerun">
          <RotateCw /> Rerun
        </Button>
      ) : (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => act(`Couldn't stop pipeline #${run.number}`, () => stopPipeline(repo, run))} data-testid="pr-pipeline-stop">
          <Square /> Stop
        </Button>
      )}
      <Tooltip content="Open the run in Bitbucket (its steps and logs)">
        <Button size="icon" variant="ghost" className="size-7 shrink-0" onClick={() => void openExternal(pipelineUrl(repo, run))} aria-label={`Open pipeline #${run.number} in Bitbucket`} data-testid="pr-pipeline-open">
          <ExternalLink />
        </Button>
      </Tooltip>
    </section>
  );
}
