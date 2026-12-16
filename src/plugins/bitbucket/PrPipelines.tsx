import { useState, type ReactNode } from "react";
import { ChevronRight, CircleCheck, CircleDashed, CirclePause, CircleSlash, CircleX, ExternalLink, Loader2, RotateCw, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { showError } from "@/components/Toasts";
import { openExternal } from "@/platform/os";
import { cn } from "@/lib/utils";
import { LoadError } from "@/components/LoadError";
import { formatDuration, pipelineDone, type Pipeline, type PipelineState, type PipelineStep, type PullRequest } from "@/lib/bitbucket";
import { ago, when } from "./PrComments";
import { repoUrl } from "./PrCommits";
import { LOG_LINES, pipelineRepoOf, rerunPipeline, stopPipeline, useBitbucketAccounts, usePipelines, usePipelineSteps, useStepLog, type PipelineRepo } from "./state";

const STATE: Record<PipelineState, { label: string; icon: typeof CircleCheck; cls: string }> = {
  passed: { label: "Successful", icon: CircleCheck, cls: "text-success" },
  failed: { label: "Failed", icon: CircleX, cls: "text-destructive" },
  running: { label: "In progress", icon: Loader2, cls: "animate-spin text-primary" },
  paused: { label: "Paused", icon: CirclePause, cls: "text-warning" },
  halted: { label: "Halted", icon: CirclePause, cls: "text-warning" },
  pending: { label: "Pending", icon: CircleDashed, cls: "text-muted-foreground" },
  stopped: { label: "Stopped", icon: CircleSlash, cls: "text-muted-foreground" },
};

function StateIcon({ state, className }: { state: PipelineState; className?: string }) {
  const s = STATE[state];
  return <s.icon className={cn("size-4 shrink-0", s.cls, className)} aria-label={s.label} />;
}

/** The latest run's state, next to the tab's name. */
export const PipelineTabIcon = ({ state }: { state: PipelineState }) => <StateIcon state={state} className="!size-3.5" />;

/** The pipelines tab: the source branch's runs, newest first; a run opens into its steps, a step into its log. */
export function PrPipelines({ pr }: { pr: PullRequest }) {
  const { data: runs, isLoading, error, refetch } = usePipelines(pr);
  const repo = pipelineRepoOf(pr, useBitbucketAccounts());
  const [open, setOpen] = useState<string | null>(null);
  // The newest run is open until another is picked.
  const shown = open ?? runs?.[0]?.uuid ?? null;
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
            <PipelineRun key={run.uuid} repo={repo} run={run} open={run.uuid === shown} onToggle={() => setOpen(run.uuid === shown ? "" : run.uuid)} />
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

/** One run: a row that opens into its steps and logs. `where` replaces the pipeline's name (the repository list shows the branch there). */
export function PipelineRun({ repo, run, open, onToggle, where }: { repo: PipelineRepo; run: Pipeline; open: boolean; onToggle: () => void; where?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const act = (what: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    fn()
      .catch((e) => showError(e, what))
      .finally(() => setBusy(false));
  };
  return (
    <section data-testid="pr-pipeline" data-number={run.number} data-state={run.state}>
      <div className="flex items-center gap-3 px-3 py-2">
        <button className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={onToggle} aria-expanded={open}>
          <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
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
        </button>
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
      </div>
      {open && <Steps repo={repo} run={run} />}
    </section>
  );
}

function Steps({ repo, run }: { repo: PipelineRepo; run: Pipeline }) {
  const { data: steps, isLoading, error, refetch } = usePipelineSteps(repo, run);
  const [picked, setPicked] = useState<string | null>(null);
  // Until one is picked: the failed or running step, else the last that ran.
  const auto = steps?.find((s) => s.state === "failed" || s.state === "running") ?? [...(steps ?? [])].reverse().find((s) => s.state !== "pending");
  const step = steps?.find((s) => s.uuid === (picked ?? auto?.uuid)) ?? null;
  if (isLoading)
    return (
      <p className="flex items-center gap-2 px-10 pb-3 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading steps…
      </p>
    );
  if (error) return <LoadError error={error} onRetry={refetch} className="px-10 pb-3" />;
  return (
    <div className="grid gap-3 border-t bg-muted/20 p-3 md:grid-cols-[14rem_minmax(0,1fr)]">
      <ul className="space-y-px" data-testid="pr-pipeline-steps">
        {(steps ?? []).map((s) => (
          <li key={s.uuid}>
            <button
              className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-foreground/[0.04]", s.uuid === step?.uuid && "bg-foreground/[0.07]")}
              onClick={() => setPicked(s.uuid)}
              aria-current={s.uuid === step?.uuid || undefined}
              data-testid="pr-pipeline-step"
              data-state={s.state}
            >
              <StateIcon state={s.state} />
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              {s.duration != null && <span className="text-xs tabular-nums text-muted-foreground">{formatDuration(s.duration)}</span>}
            </button>
          </li>
        ))}
      </ul>
      {step ? <Log repo={repo} run={run} step={step} /> : <p className="text-sm text-muted-foreground">No steps have run yet.</p>}
    </div>
  );
}

function Log({ repo, run, step }: { repo: PipelineRepo; run: Pipeline; step: PipelineStep }) {
  const { data: log, isLoading, error, refetch } = useStepLog(repo, run, step);
  if (step.state === "pending") return <p className="text-sm text-muted-foreground">This step hasn't started.</p>;
  return (
    <div className="min-w-0">
      {isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading the log…
        </p>
      ) : error ? (
        <LoadError error={error} onRetry={refetch} />
      ) : (
        <>
          <pre className="max-h-[28rem] overflow-auto rounded-md border bg-background p-3 font-mono text-[12px] leading-relaxed" data-testid="pr-pipeline-log">
            {log || "(empty)"}
          </pre>
          {(log ?? "").split("\n").length >= LOG_LINES && <p className="mt-1 text-xs text-muted-foreground">The last {LOG_LINES} lines; the whole log is in Bitbucket.</p>}
        </>
      )}
    </div>
  );
}
