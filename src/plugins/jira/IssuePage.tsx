import { useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ExternalLink, Loader2, Pencil, RefreshCw, Reply, Ticket, Trash2 } from "lucide-react";
import { format, formatDistanceToNowStrict } from "date-fns";
import { useUI } from "@/app/store";
import {
  addIssueComment,
  deleteIssueComment,
  editIssueComment,
  assignIssue,
  meAsUser,
  editIssueFields,
  issueView,
  moveToSprint,
  parseIssueRef,
  transitionIssue,
  useComments,
  useEditMeta,
  useFolderForIssue,
  useIssue,
  useIssueRefreshing,
  refreshIssue,
  useMyAccount,
  useSprints,
  useTransitions,
} from "./state";
import { commentThreads, issueUrl, type AdfNode, type JiraComment, type JiraIssue, type JiraUser, type StatusCategory } from "@/lib/jira";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import { TabBackButton } from "@/components/TabBack";
import { CopyLinkButton } from "@/components/CopyLinkButton";
import { LoadError } from "@/components/LoadError";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { Avatar, CollapsedCompose, Section } from "@/components/Compose";
import { showError } from "@/components/Toasts";
import { confirmDialog } from "@/components/ConfirmDialog";
import { FolderLabel } from "@/features/folder/folderColors";
import { openWebPage } from "@/app/links";
import { friendlyDate, todayStr } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { JiraDoc } from "./JiraDoc";
import { PriorityMark } from "./IssueRow";
import { JiraEditor, type JiraEditorHandle } from "./JiraEditor";
import { AssignPopover } from "./AssignPopover";

const when = (iso: string) => (iso ? format(new Date(iso), "d MMM yyyy, HH:mm") : "");
const ago = (iso: string) => (iso ? `${formatDistanceToNowStrict(new Date(iso))} ago` : "");

/** Runs a change; failures are a toast (the page stays as it was). */
async function run(what: string, fn: () => Promise<unknown>) {
  try {
    await fn();
    return true;
  } catch (e) {
    showError(e, what);
    return false;
  }
}

/** A Jira ticket as a page (its own tab), laid out like Jira's: the text and activity on the left, status and details on the right. */
export function IssuePage({ param: ref }: { param: string }) {
  const { data: issue, error, isLoading, refetch } = useIssue(ref);
  const refreshing = useIssueRefreshing(ref);
  if (!ref) return null;
  const key = parseIssueRef(ref).key;
  const url = issue ? issueUrl(issue.site, issue.key) : undefined;

  return (
    <div className="mx-auto max-w-6xl px-8 pb-12" data-testid="issue-detail">
      {/* Stays at the top while the ticket scrolls. */}
      <div className="sticky top-0 z-20 -mx-8 mb-3 flex items-center justify-between gap-2 bg-background px-8 pb-2 pt-5" data-testid="issue-bar">
        <span className="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground">
          <TabBackButton view={issueView(ref)} />
          {issue?.type && <span>{issue.type}</span>}
          {issue?.type && <span>/</span>}
          <span className="font-mono">{key}</span>
        </span>
        <div className="flex shrink-0 items-center">
          <Tooltip content="Refresh">
            <Button size="icon" variant="ghost" onClick={() => void refreshIssue(ref).catch(showError)} aria-label="Refresh" disabled={refreshing} data-testid="issue-refresh" data-page-refresh>
              <RefreshCw className={refreshing ? "animate-spin" : undefined} />
            </Button>
          </Tooltip>
          {url && <CopyLinkButton url={url} testId="issue-copy-link" />}
          {url && (
            <Button size="sm" variant="ghost" onClick={() => void openWebPage(url)} data-testid="open-in-jira">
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
        <LoadError error={error} fallback="Not found" onRetry={refetch} testId="issue-error" />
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

const NO_ISSUE = { project: { key: "" }, site: "" };

/** For the work log: the ticket and the folder its board is linked to. */
export function useIssueWorkSubject(ref: string | undefined) {
  const { data: issue } = useIssue(ref ?? null);
  const folder = useFolderForIssue(issue ?? NO_ISSUE);
  if (!ref) return null;
  const key = parseIssueRef(ref).key;
  return { kind: "jira-issue", ref: `jira:${ref}`, title: issue ? `${key} ${issue.summary}` : key, folderId: issue ? (folder?.id ?? null) : null };
}

function IssueBody({ issue, url }: { issue: JiraIssue; url?: string }) {
  const { data: meta } = useEditMeta(issue);
  return (
    <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="min-w-0">
        <Title issue={issue} editable={meta?.summary ?? false} />
        <Description issue={issue} url={url} editable={meta?.description ?? false} />
        <Activity issue={issue} url={url} />
      </div>
      <aside className="min-w-0 space-y-4 lg:pt-1">
        <StatusMenu issue={issue} />
        <Details issue={issue} />
        <div className="space-y-0.5 px-1 text-xs text-muted-foreground">
          <p title={when(issue.created)}>Created {ago(issue.created)}</p>
          <p title={when(issue.updated)}>Updated {ago(issue.updated)}</p>
        </div>
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------- title

function Title({ issue, editable }: { issue: JiraIssue; editable: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const text = draft?.trim();
    if (!text || text === issue.summary) return setDraft(null);
    setBusy(true);
    if (await run("Couldn't rename the ticket", () => editIssueFields(issue, { summary: text }))) setDraft(null);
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
        data-testid="issue-summary-input"
      />
    );
  return (
    <h1
      className={cn("rounded px-1 -mx-1 text-xl font-semibold leading-snug tracking-tight", editable && "cursor-text hover:bg-muted/60")}
      onClick={() => editable && setDraft(issue.summary)}
      title={editable ? "Click to edit" : undefined}
      data-testid="issue-summary"
    >
      {issue.summary}
    </h1>
  );
}

// ---------------------------------------------------------------- description

function Description({ issue, url, editable }: { issue: JiraIssue; url?: string; editable: boolean }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async (doc: AdfNode | null) => {
    setBusy(true);
    if (await run("Couldn't save the description", () => editIssueFields(issue, { description: doc }))) setEditing(false);
    setBusy(false);
  };
  return (
    <Section
      title="Description"
      testId="issue-description-section"
      right={
        editable &&
        !editing && (
          <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setEditing(true)} data-testid="issue-description-edit">
            <Pencil /> Edit
          </Button>
        )
      }
    >
      {editing ? (
        <JiraEditor
          issue={issue}
          issueUrl={url}
          initial={issue.description}
          mediaIds={issue.mediaIds}
          onSubmit={(doc) => void save(doc)}
          onCancel={() => setEditing(false)}
          placeholder="Add a description…"
          busy={busy}
          allowEmpty
          fallbackInOrder
          autoFocus
          testId="issue-description-editor"
        />
      ) : (
        <div data-testid="issue-description" onDoubleClick={() => editable && setEditing(true)}>
          <JiraDoc doc={issue.description} issueUrl={url} attachments={issue.attachments} mediaIds={issue.mediaIds} fallbackInOrder />
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- activity

function Activity({ issue, url }: { issue: JiraIssue; url?: string }) {
  const { data: comments = [], isLoading } = useComments(issue);
  const me = useMyAccount(issue);
  /** The open comment box and what it starts with. */
  const [draft, setDraft] = useState<{ initial: AdfNode | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const editor = useRef<JiraEditorHandle>(null);
  const threads = useMemo(() => commentThreads(comments), [comments]);
  /** The thread a reply is being written in (its first comment's id). */
  const [replying, setReplying] = useState<{ root: string; initial: AdfNode | null } | null>(null);

  const save = async (doc: AdfNode | null) => {
    if (!doc) return;
    setBusy(true);
    if (await run("Couldn't add the comment", () => addIssueComment(issue, doc))) setDraft(null);
    setBusy(false);
  };

  /**
   * Like Jira: a reply goes in the thread (`parentId` = the thread's first comment). Replying to a
   * reply by someone else starts with a mention of them, so they're told.
   */
  const reply = (root: JiraComment, to: JiraComment) => {
    const mention = to !== root && to.authorId && to.authorId !== me?.accountId ? { id: to.authorId, name: to.author } : null;
    const start: AdfNode[] = mention ? [{ type: "mention", attrs: { id: mention.id, text: `@${mention.name}`, accessLevel: "" } }, { type: "text", text: " " }] : [];
    setReplying({ root: root.id, initial: start.length ? { type: "doc", content: [{ type: "paragraph", content: start }] } : null });
  };
  const saveReply = async (doc: AdfNode | null) => {
    if (!doc || !replying) return;
    setBusy(true);
    if (await run("Couldn't add the reply", () => addIssueComment(issue, doc, replying.root))) setReplying(null);
    setBusy(false);
  };

  return (
    <Section title={`Activity${comments.length ? ` · ${comments.length}` : ""}`} testId="issue-activity">
      <div ref={box} className="flex gap-3">
        <Avatar name={me?.displayName ?? "Me"} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          {draft ? (
            <JiraEditor
              ref={editor}
              issue={issue}
              issueUrl={url}
              initial={draft.initial}
              onSubmit={(doc) => void save(doc)}
              onCancel={() => setDraft(null)}
              placeholder="Add a comment…"
              busy={busy}
              autoFocus
              testId="issue-comment-box"
            />
          ) : (
            <CollapsedCompose placeholder="Add a comment…" onOpen={() => setDraft({ initial: null })} testId="issue-comment-open" />
          )}
        </div>
      </div>
      {isLoading ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : comments.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No comments yet.</p>
      ) : (
        <ul className="mt-5 space-y-6" data-testid="issue-comments">
          {threads.map(({ comment: root, replies }) => (
            <li key={root.id} data-testid="issue-thread">
              <ul className="space-y-4">
                <CommentItem issue={issue} url={url} comment={root} mine={!!me && root.authorId === me.accountId} onReply={() => reply(root, root)} />
              </ul>
              {(replies.length > 0 || replying?.root === root.id) && (
                <ul className="ml-[13px] mt-3 space-y-4 border-l pl-[19px]" data-testid="issue-replies">
                  {replies.map((c) => (
                    <CommentItem key={c.id} issue={issue} url={url} comment={c} mine={!!me && c.authorId === me.accountId} onReply={() => reply(root, c)} />
                  ))}
                  {replying?.root === root.id && (
                    <li className="flex gap-3">
                      <Avatar name={me?.displayName ?? "Me"} className="mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <JiraEditor
                          key={JSON.stringify(replying!.initial)}
                          issue={issue}
                          issueUrl={url}
                          initial={replying!.initial}
                          onSubmit={(doc) => void saveReply(doc)}
                          onCancel={() => setReplying(null)}
                          placeholder="Reply…"
                          busy={busy}
                          autoFocus
                          testId="issue-reply-box"
                        />
                      </div>
                    </li>
                  )}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** One comment: reply to it, or edit it when it's mine. */
function CommentItem({ issue, url, comment: c, mine, onReply }: { issue: JiraIssue; url?: string; comment: JiraComment; mine: boolean; onReply: () => void }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async (doc: AdfNode | null) => {
    if (!doc) return;
    setBusy(true);
    if (await run("Couldn't save the comment", () => editIssueComment(issue, c.id, doc))) setEditing(false);
    setBusy(false);
  };
  const remove = async () => {
    const ok = await confirmDialog({ title: "Delete this comment?", message: "It's deleted in Jira too, for everyone.", confirmLabel: "Delete", destructive: true });
    if (!ok) return;
    setBusy(true);
    await run("Couldn't delete the comment", () => deleteIssueComment(issue, c.id));
    setBusy(false);
  };
  const action = "mt-1 inline-flex items-center gap-1 rounded px-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground";
  return (
    <li className="flex gap-3" data-testid="issue-comment">
      <Avatar name={c.author} src={c.authorAvatar} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-baseline gap-2 text-xs">
          <span className="font-semibold">{c.author}</span>
          <span className="text-muted-foreground" title={when(c.created)}>
            {ago(c.created)}
          </span>
          {c.edited && <span className="text-muted-foreground">· edited</span>}
        </div>
        {editing ? (
          <JiraEditor
            issue={issue}
            issueUrl={url}
            initial={c.body}
            mediaIds={c.mediaIds}
            onSubmit={(doc) => void save(doc)}
            onCancel={() => setEditing(false)}
            placeholder="Edit the comment…"
            busy={busy}
            autoFocus
            testId="issue-comment-edit-box"
          />
        ) : (
          <>
            <JiraDoc doc={c.body} issueUrl={url} attachments={issue.attachments} mediaIds={c.mediaIds} />
            <div className="flex gap-1">
              <button className={action} onClick={onReply} data-testid="issue-comment-reply">
                <Reply className="size-3.5" /> Reply
              </button>
              {mine && (
                <button className={action} onClick={() => setEditing(true)} data-testid="issue-comment-edit">
                  <Pencil className="size-3.5" /> Edit
                </button>
              )}
              {mine && (
                <button className={action} onClick={() => void remove()} disabled={busy} data-testid="issue-comment-delete">
                  <Trash2 className="size-3.5" /> Delete
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </li>
  );
}

// ---------------------------------------------------------------- status

const CATEGORY_BUTTON: Record<StatusCategory, string> = {
  new: "bg-muted text-foreground hover:bg-muted/70",
  indeterminate: "bg-primary/15 text-primary hover:bg-primary/25",
  done: "bg-success/15 text-success hover:bg-success/25",
};

function StatusMenu({ issue }: { issue: JiraIssue }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { data: transitions, isLoading, error } = useTransitions(issue, open);
  const go = async (id: string) => {
    setBusy(true);
    await run("Couldn't change the status", () => transitionIssue(issue, id));
    setBusy(false);
  };
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button className={cn("inline-flex h-8 items-center gap-1.5 rounded px-3 text-sm font-medium", CATEGORY_BUTTON[issue.statusCategory])} disabled={busy} data-testid="issue-status-button">
          {busy && <Loader2 className="size-3.5 animate-spin" />}
          <span data-testid="issue-status">{issue.status}</span>
          <ChevronDown className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56" data-testid="issue-status-menu">
        {isLoading ? (
          <p className="flex items-center gap-2 px-2 py-1.5 text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Loading…
          </p>
        ) : error ? (
          <p className="px-2 py-1.5 text-destructive">{String((error as Error).message ?? error)}</p>
        ) : !transitions?.length ? (
          <p className="px-2 py-1.5 text-muted-foreground">No status changes available.</p>
        ) : (
          transitions.map((t) => (
            <DropdownMenuItem key={t.id} onSelect={() => void go(t.id)} disabled={t.to === issue.status}>
              <span className={cn("rounded px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide", CATEGORY_BUTTON[t.toCategory])}>{t.to}</span>
              {t.name !== t.to && <span className="text-muted-foreground">{t.name}</span>}
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------- details

function Details({ issue }: { issue: JiraIssue }) {
  const linkedFolder = useFolderForIssue(issue)?.id ?? null;
  const today = todayStr();
  return (
    <div className="rounded-md border p-4" data-testid="issue-details">
      <p className="mb-3 text-sm font-semibold">Details</p>
      <dl className="space-y-3.5 text-[13px]">
        <Field label="Assignee">
          <AssigneePicker issue={issue} />
        </Field>
        <Field label="Reporter">
          <Person name={issue.reporter} avatar={issue.reporterAvatar} />
        </Field>
        <SprintField issue={issue} />
        <Field label="Priority">
          <PriorityPicker issue={issue} />
        </Field>
        {issue.due && <Field label="Due">{friendlyDate(issue.due, today)}</Field>}
        <Field label="Project">
          <span className="flex flex-wrap items-center gap-2">
            {issue.project.name || issue.project.key}
            {linkedFolder && (
              <button className="inline-flex" onClick={() => useUI.getState().openFolder(linkedFolder)} title="Open the linked folder">
                <FolderLabel folderId={linkedFolder} className="text-xs [&_svg]:size-3.5" />
              </button>
            )}
          </span>
        </Field>
      </dl>
    </div>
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

function Person({ name, avatar, empty = "Unknown" }: { name: string | null; avatar?: string | null; empty?: string }) {
  return name ? (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar name={name} src={avatar} size={22} /> <span className="truncate">{name}</span>
    </span>
  ) : (
    <span className="text-muted-foreground">{empty}</span>
  );
}

const pickerButton = "-mx-1.5 flex w-[calc(100%+0.75rem)] min-w-0 items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-muted disabled:opacity-60";

function AssigneePicker({ issue }: { issue: JiraIssue }) {
  const me = useMyAccount(issue);
  // The new person shows at once (assignIssue updates the cache first).
  const assign = (who: JiraUser | null) => void run("Couldn't change the assignee", () => assignIssue(issue, who));
  return (
    <>
      <AssignPopover issue={issue} onAssign={assign}>
        <button className={pickerButton} data-testid="issue-assignee">
          <Person name={issue.assignee} avatar={issue.assigneeAvatar} empty="Unassigned" />
        </button>
      </AssignPopover>
      {me && issue.assigneeId !== me.accountId && (
        <button className="mt-1 text-xs text-primary hover:underline" onClick={() => assign(meAsUser(me))} data-testid="issue-assign-me">
          Assign to me
        </button>
      )}
    </>
  );
}

function PriorityPicker({ issue }: { issue: JiraIssue }) {
  const { data: meta } = useEditMeta(issue);
  const [busy, setBusy] = useState(false);
  const label = (
    <span className="flex items-center gap-2">
      <PriorityMark priority={issue.priority} /> {issue.priority ?? <span className="text-muted-foreground">None</span>}
    </span>
  );
  if (!meta?.priorities?.length) return label;
  const set = async (id: string) => {
    setBusy(true);
    await run("Couldn't change the priority", () => editIssueFields(issue, { priority: { id } }));
    setBusy(false);
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className={pickerButton} disabled={busy} data-testid="issue-priority">
          {busy && <Loader2 className="size-4 animate-spin" />}
          {label}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {meta.priorities.map((p) => (
          <DropdownMenuItem key={p.id} onSelect={() => void set(p.id)}>
            <PriorityMark priority={p.name} /> {p.name}
            {p.name === issue.priority && <Check className="ml-auto" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Only on sites with sprints (Jira Software); changeable when Jira says the field is. */
function SprintField({ issue }: { issue: JiraIssue }) {
  const { data: meta } = useEditMeta(issue);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { data: sprints, isLoading } = useSprints(issue, open);
  if (!meta?.sprintField && !issue.sprint) return null;
  const label = issue.sprint ? <span className="text-primary">{issue.sprint.name}</span> : <span className="text-muted-foreground">None</span>;
  if (!meta?.sprintField)
    return (
      <Field label="Sprint">
        <span data-testid="issue-sprint">{label}</span>
      </Field>
    );
  const move = async (id: number | null) => {
    setBusy(true);
    await run("Couldn't change the sprint", () => moveToSprint(issue, id));
    setBusy(false);
  };
  return (
    <Field label="Sprint">
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <button className={pickerButton} disabled={busy} data-testid="issue-sprint">
            {busy && <Loader2 className="size-4 animate-spin" />}
            {label}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-56">
          {isLoading ? (
            <p className="flex items-center gap-2 px-2 py-1.5 text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Loading…
            </p>
          ) : (
            <>
              {(sprints ?? []).map((s) => (
                <DropdownMenuItem key={s.id} onSelect={() => void move(s.id)}>
                  {s.name}
                  <span className="text-xs text-muted-foreground">{s.state === "active" ? "Active" : "Future"}</span>
                  {s.id === issue.sprint?.id && <Check className="ml-auto" />}
                </DropdownMenuItem>
              ))}
              {!sprints?.length && <p className="px-2 py-1.5 text-muted-foreground">No open sprints on this project's board.</p>}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void move(null)} disabled={!issue.sprint}>
                Backlog (no sprint)
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </Field>
  );
}
