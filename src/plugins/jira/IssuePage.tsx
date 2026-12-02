import { ExternalLink, Loader2, RefreshCw, Ticket } from "lucide-react";
import { format } from "date-fns";
import { useUI } from "@/app/store";
import { parseIssueRef, useComments, useFolderForIssue, useIssue } from "./state";
import { issueUrl, type JiraIssue } from "@/lib/jira";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { FolderLabel } from "@/features/folder/folderColors";
import { openExternal } from "@/platform/os";
import { friendlyDate, todayStr } from "@/lib/dates";
import { JiraDoc } from "./JiraDoc";
import { StatusBadge } from "./IssueRow";

const when = (iso: string) => (iso ? format(new Date(iso), "d MMM yyyy, HH:mm") : "");

/** A Jira ticket as a page (its own tab): details, description and comments (read-only). */
export function IssuePage({ param: ref }: { param: string }) {
  const { data: issue, error, isLoading, refetch, isFetching } = useIssue(ref);
  if (!ref) return null;
  const key = parseIssueRef(ref).key;
  const url = issue ? issueUrl(issue.site, issue.key) : undefined;

  return (
    <div className="mx-auto max-w-3xl px-8 pb-12 pt-5" data-testid="issue-detail">
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="truncate font-mono text-xs text-muted-foreground">{key}</span>
        <div className="flex shrink-0 items-center">
          <Tooltip content="Refresh">
            <Button size="icon" variant="ghost" onClick={() => void refetch()} aria-label="Refresh" disabled={isFetching}>
              <RefreshCw className={isFetching ? "animate-spin" : undefined} />
            </Button>
          </Tooltip>
          {url && (
            <Button size="sm" variant="ghost" onClick={() => void openExternal(url)} data-testid="open-in-jira">
              <ExternalLink /> Open in Jira
            </Button>
          )}
        </div>
      </div>
      {isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading…
        </p>
      ) : error || !issue ? (
        <p className="text-sm text-destructive">{String((error as Error)?.message ?? error ?? "Not found")}</p>
      ) : (
        <IssueBody issue={issue} url={url} />
      )}
    </div>
  );
}

/** The ticket's tab: its key and title once loaded (from the same cached query as the page). */
export function useIssueTab(ref: string | undefined) {
  const { data: issue } = useIssue(ref ?? null);
  const key = ref ? parseIssueRef(ref).key : "Ticket";
  return { label: issue ? `${key} ${issue.summary}` : key, icon: Ticket };
}

function IssueBody({ issue, url }: { issue: JiraIssue; url?: string }) {
  const { data: comments = [], isLoading } = useComments(issue);
  const linkedFolder = useFolderForIssue(issue)?.id ?? null;
  const today = todayStr();
  return (
    <>
      <h1 className="text-xl font-semibold leading-snug tracking-tight" data-testid="issue-summary">
        {issue.summary}
      </h1>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <StatusBadge issue={issue} />
        {issue.type && <span className="text-xs text-muted-foreground">{issue.type}</span>}
        {issue.labels.map((l) => (
          <span key={l} className="rounded border px-1.5 text-[11px] text-muted-foreground">
            {l}
          </span>
        ))}
      </div>

      <dl className="mt-4 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-[13px]">
        <Prop label="Project">
          {issue.project.name || issue.project.key}
          {linkedFolder && (
            <button className="ml-2 inline-flex" onClick={() => useUI.getState().openFolder(linkedFolder)} title="Open the linked folder">
              <FolderLabel folderId={linkedFolder} className="text-xs [&_svg]:size-3.5" />
            </button>
          )}
        </Prop>
        <Prop label="Priority">{issue.priority ?? "None"}</Prop>
        <Prop label="Assignee">{issue.assignee ?? "Unassigned"}</Prop>
        <Prop label="Reporter">{issue.reporter ?? "Unknown"}</Prop>
        {issue.due && <Prop label="Due">{friendlyDate(issue.due, today)}</Prop>}
        <Prop label="Created">{when(issue.created)}</Prop>
        <Prop label="Updated">{when(issue.updated)}</Prop>
      </dl>

      <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Description</h3>
      <div data-testid="issue-description">
        <JiraDoc doc={issue.description} issueUrl={url} attachments={issue.attachments} fallbackInOrder />
      </div>

      <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Comments{comments.length > 0 && ` · ${comments.length}`}
      </h3>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : comments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No comments.</p>
      ) : (
        <ul className="space-y-4" data-testid="issue-comments">
          {comments.map((c) => (
            <li key={c.id}>
              <div className="mb-1 flex items-baseline gap-2 text-xs">
                <span className="font-semibold">{c.author}</span>
                <span className="text-muted-foreground">{when(c.created)}</span>
              </div>
              <JiraDoc doc={c.body} issueUrl={url} attachments={issue.attachments} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Prop({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}
