import { Info, Loader2 } from "lucide-react";
import { Avatar } from "@/components/Compose";
import { LoadError } from "@/components/LoadError";
import { openExternal } from "@/platform/os";
import type { PullRequest } from "@/lib/bitbucket";
import { ago, when } from "./PrComments";
import { useBehind, usePrCommits } from "./state";

/** The repository's page on bitbucket.org, from the PR's link. */
export const repoUrl = (pr: PullRequest) => pr.url.replace(/\/pull-requests\/\d+.*$/, "");

/** "Commits": how far behind the destination the branch is, and its commits (newest first). */
export function PrCommits({ pr }: { pr: PullRequest }) {
  const { data: commits, isLoading, error, refetch } = usePrCommits(pr);
  const { data: behind } = useBehind(pr);
  return (
    <div data-testid="pr-commits-tab">
      {!!behind && (
        <p className="mb-4 flex items-center gap-2 rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-sm" data-testid="pr-behind">
          <Info className="size-4 shrink-0 text-primary" />
          This pull request is {behind >= 100 ? "100+" : behind} {behind === 1 ? "commit" : "commits"} behind “{pr.destination}”.
        </p>
      )}
      {isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading…
        </p>
      ) : error ? (
        <LoadError error={error} onRetry={refetch} />
      ) : !commits?.length ? (
        <p className="text-sm text-muted-foreground">No commits.</p>
      ) : (
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="py-2 pr-4 font-medium">Author</th>
              <th className="py-2 pr-4 font-medium">Commit</th>
              <th className="py-2 pr-4 font-medium">Message</th>
              <th className="py-2 text-right font-medium">Date</th>
            </tr>
          </thead>
          <tbody>
            {commits.map((c) => {
              const [first, ...rest] = c.message.split("\n");
              const merge = /^Merge (branch|remote-tracking branch|pull request)/.test(first);
              return (
                <tr key={c.hash} className="border-b align-top last:border-0" data-testid="pr-commit">
                  <td className="py-2 pr-4">
                    <span className="flex min-w-0 items-center gap-2 whitespace-nowrap">
                      <Avatar name={c.author} src={c.authorAvatar} size={22} /> {c.author}
                    </span>
                  </td>
                  <td className="py-2 pr-4">
                    <button className="font-mono text-xs text-primary hover:underline" onClick={() => void openExternal(`${repoUrl(pr)}/commits/${c.hash}`)} title="Open in Bitbucket">
                      {c.hash.slice(0, 7)}
                    </button>
                  </td>
                  <td className="py-2 pr-4" title={rest.join("\n").trim() || undefined}>
                    {merge && <span className="mr-1.5 rounded bg-success/15 px-1.5 py-0.5 text-[10.5px] font-semibold text-success">Merged</span>}
                    <span className="break-words">{first}</span>
                  </td>
                  <td className="whitespace-nowrap py-2 text-right text-muted-foreground" title={when(c.date)}>
                    {ago(c.date)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
