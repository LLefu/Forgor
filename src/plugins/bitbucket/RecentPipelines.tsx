import { useState } from "react";
import { ExternalLink, GitPullRequest, Loader2 } from "lucide-react";
import { useFolders } from "@/app/queries";
import { useUI } from "@/app/store";
import { openExternal } from "@/platform/os";
import { FolderGlyph } from "@/features/folder/folderColors";
import { Tooltip } from "@/components/ui/tooltip";
import { basename } from "@/lib/paths";
import { sameRepo, type Pipeline } from "@/lib/bitbucket";
import { PipelineRun, PipelinesError } from "./PrPipelines";
import { pullRequestView, RECENT_PIPELINES, type RepoPipelines, type useRecentPipelines } from "./state";

/**
 * The Bitbucket page's Pipelines switch: each repository's newest runs (any
 * branch), a section per repository, under the folder it's linked to. A run
 * opens into its steps and logs like on a pull request's page.
 */
export function RecentPipelines({ result, repos }: { result: ReturnType<typeof useRecentPipelines>; repos: RepoPipelines[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const { data: folders = [] } = useFolders();
  if (result.isLoading && repos.every((r) => !r.pipelines))
    return (
      <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading pipelines…
      </p>
    );
  if (!repos.length)
    return (
      <p className="py-10 text-sm text-muted-foreground" data-testid="pipelines-none">
        No repositories yet: link one to a folder in the folder's panel.
      </p>
    );
  // Repositories with runs first (the newest run first), then the ones without.
  const newest = (r: RepoPipelines) => r.pipelines?.[0]?.created ?? "";
  const sorted = [...repos].sort((a, b) => newest(b).localeCompare(newest(a)));
  return (
    <div className="space-y-6" data-testid="pipelines-list">
      {sorted.map((r) => {
        const folder = folders.find((f) => f.bitbucketRepos?.some((x) => sameRepo(x, r.repo)));
        const key = `${r.repo.workspace}/${r.repo.slug}`;
        return (
          <section key={key} data-testid="pipelines-repo" data-repo={key}>
            <h3 className="mb-2 flex items-center gap-2 px-1 text-xs font-medium text-muted-foreground">
              {folder && (
                <>
                  <FolderGlyph icon={folder.icon} color={null} className="size-3.5" />
                  <span className="text-foreground">{basename(folder.path)}</span>
                  <span aria-hidden>·</span>
                </>
              )}
              <span className={folder ? undefined : "text-foreground"}>{r.repo.name}</span>
              <Tooltip content="Open the repository's pipelines in Bitbucket">
                <button className="ml-auto rounded p-1 hover:bg-foreground/[0.04] hover:text-foreground" onClick={() => void openExternal(`https://bitbucket.org/${key}/pipelines`)} aria-label="Open in Bitbucket">
                  <ExternalLink className="size-3.5" />
                </button>
              </Tooltip>
            </h3>
            {r.error ? (
              <div className="px-1">
                <PipelinesError error={r.error} />
              </div>
            ) : !r.pipelines ? (
              <p className="flex items-center gap-2 px-1 text-sm text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> Loading…
              </p>
            ) : !r.pipelines.length ? (
              <p className="px-1 text-sm text-muted-foreground">No pipelines have run here.</p>
            ) : (
              <div className="divide-y rounded-lg border">
                {r.pipelines.slice(0, RECENT_PIPELINES).map((run) => (
                  <PipelineRun
                    key={run.uuid}
                    repo={r.where}
                    run={run}
                    open={open === run.uuid}
                    onToggle={() => setOpen(open === run.uuid ? null : run.uuid)}
                    where={<RunWhere run={run} repo={key} />}
                  />
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

/** The branch, and the pull request it ran for (opens its page). */
function RunWhere({ run, repo }: { run: Pipeline; repo: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="min-w-0 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs" data-testid="pipeline-branch">
        {run.branch || run.pipeline}
      </span>
      {run.pullRequest != null && (
        <span
          role="link"
          tabIndex={0}
          className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 text-xs text-primary hover:underline"
          onClick={(e) => {
            e.stopPropagation();
            useUI.getState().openInTab(pullRequestView(`${repo}/${run.pullRequest}`));
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.stopPropagation();
            useUI.getState().openInTab(pullRequestView(`${repo}/${run.pullRequest}`));
          }}
          data-testid="pipeline-pr"
        >
          <GitPullRequest className="size-3" />#{run.pullRequest}
        </span>
      )}
    </span>
  );
}
