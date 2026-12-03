import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ExternalLink, Loader2, Pencil, RefreshCw, Reply, Search, Ticket } from "lucide-react";
import { format, formatDistanceToNowStrict } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import { useUI } from "@/app/store";
import {
  addIssueComment,
  assignIssue,
  editIssueFields,
  issueView,
  moveToSprint,
  parseIssueRef,
  searchUsers,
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
import { adfToMarkdown, markdownToAdf, usedMentions, type AdfMention } from "@/lib/adf";
import { issueUrl, type JiraComment, type JiraIssue, type StatusCategory } from "@/lib/jira";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import { TabBackButton } from "@/components/TabBack";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Avatar, CollapsedCompose, Section } from "@/components/Compose";
import { showError } from "@/components/Toasts";
import { FolderLabel } from "@/features/folder/folderColors";
import { openExternal } from "@/platform/os";
import { friendlyDate, todayStr } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { JiraDoc } from "./JiraDoc";
import { PriorityMark } from "./IssueRow";
import { JiraComposer } from "./JiraComposer";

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
  const { data: issue, error, isLoading } = useIssue(ref);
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
            <Button size="icon" variant="ghost" onClick={() => void refreshIssue(ref).catch(showError)} aria-label="Refresh" disabled={refreshing} data-testid="issue-refresh">
              <RefreshCw className={refreshing ? "animate-spin" : undefined} />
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
  const [draft, setDraft] = useState<{ text: string; mentions: AdfMention[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!draft) return;
    setBusy(true);
    const doc = markdownToAdf(draft.text, usedMentions(draft.text, draft.mentions));
    if (await run("Couldn't save the description", () => editIssueFields(issue, { description: doc.content?.length ? doc : null }))) setDraft(null);
    setBusy(false);
  };
  return (
    <Section
      title="Description"
      testId="issue-description-section"
      right={
        editable &&
        !draft && (
          <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setDraft(adfToMarkdown(issue.description))} data-testid="issue-description-edit">
            <Pencil /> Edit
          </Button>
        )
      }
    >
      {draft ? (
        <JiraComposer
          issue={issue}
          value={draft.text}
          mentions={draft.mentions}
          onChange={(text, mentions) => setDraft({ text, mentions })}
          onSubmit={() => void save()}
          onCancel={() => setDraft(null)}
          busy={busy}
          autoFocus
          hint={draft.text.includes("<!-- jira:") ? "<!-- jira:… --> lines are Jira content (images, panels): keep them" : undefined}
          testId="issue-description-editor"
        />
      ) : (
        <div data-testid="issue-description" onDoubleClick={() => editable && setDraft(adfToMarkdown(issue.description))}>
          <JiraDoc doc={issue.description} issueUrl={url} attachments={issue.attachments} fallbackInOrder />
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- activity

function Activity({ issue, url }: { issue: JiraIssue; url?: string }) {
  const { data: comments = [], isLoading } = useComments(issue);
  const me = useMyAccount(issue);
  const [draft, setDraft] = useState<{ text: string; mentions: AdfMention[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const newestFirst = [...comments].reverse();

  const save = async () => {
    if (!draft?.text.trim()) return;
    setBusy(true);
    if (await run("Couldn't add the comment", () => addIssueComment(issue, markdownToAdf(draft.text, usedMentions(draft.text, draft.mentions))))) setDraft(null);
    setBusy(false);
  };

  /** Jira's comments are flat: a reply is a new comment mentioning the author. */
  const reply = (c: JiraComment) => {
    const mention = c.authorId && c.authorId !== me?.accountId ? { id: c.authorId, name: c.author } : null;
    const start = mention ? `@${mention.name} ` : "";
    setDraft((d) => ({ text: d?.text ? `${d.text}${d.text.endsWith(" ") ? "" : " "}${start}` : start, mentions: [...(d?.mentions ?? []), ...(mention ? [mention] : [])] }));
    box.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  return (
    <Section title={`Activity${comments.length ? ` · ${comments.length}` : ""}`} testId="issue-activity">
      <div ref={box} className="flex gap-3">
        <Avatar name={me?.displayName ?? "Me"} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          {draft ? (
            <JiraComposer
              key="comment"
              issue={issue}
              value={draft.text}
              mentions={draft.mentions}
              onChange={(text, mentions) => setDraft({ text, mentions })}
              onSubmit={() => void save()}
              onCancel={() => setDraft(null)}
              placeholder="Add a comment…"
              busy={busy}
              autoFocus
              testId="issue-comment-box"
            />
          ) : (
            <CollapsedCompose placeholder="Add a comment…" onOpen={() => setDraft({ text: "", mentions: [] })} testId="issue-comment-open" />
          )}
        </div>
      </div>
      {isLoading ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : comments.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No comments yet.</p>
      ) : (
        <ul className="mt-5 space-y-5" data-testid="issue-comments">
          {newestFirst.map((c) => (
            <li key={c.id} className="flex gap-3" data-testid="issue-comment">
              <Avatar name={c.author} src={c.authorAvatar} className="mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-baseline gap-2 text-xs">
                  <span className="font-semibold">{c.author}</span>
                  <span className="text-muted-foreground" title={when(c.created)}>
                    {ago(c.created)}
                  </span>
                </div>
                <JiraDoc doc={c.body} issueUrl={url} attachments={issue.attachments} />
                <button className="mt-1 inline-flex items-center gap-1 rounded px-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => reply(c)} data-testid="issue-comment-reply">
                  <Reply className="size-3.5" /> Reply
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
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
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: people = [], isLoading } = useQuery({
    queryKey: ["jira", "assignable", issue.site, issue.key, query],
    enabled: open,
    staleTime: 60_000,
    queryFn: () => searchUsers(issue, query, "assign"),
  });
  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);
  const assign = async (accountId: string | null) => {
    setOpen(false);
    setBusy(true);
    await run("Couldn't change the assignee", () => assignIssue(issue, accountId));
    setBusy(false);
  };
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button className={pickerButton} disabled={busy} data-testid="issue-assignee">
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            <Person name={issue.assignee} avatar={issue.assigneeAvatar} empty="Unassigned" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-64 p-1" data-testid="issue-assignee-picker">
          <div className="relative mb-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people" className="h-8 pl-7" aria-label="Search people" />
          </div>
          <ul className="max-h-64 overflow-y-auto text-sm">
            <PickItem onClick={() => void assign(null)} selected={!issue.assigneeId}>
              <span className="text-muted-foreground">Unassigned</span>
            </PickItem>
            {isLoading && <li className="px-2 py-1.5 text-muted-foreground">Searching…</li>}
            {people.map((p) => (
              <PickItem key={p.accountId} onClick={() => void assign(p.accountId)} selected={p.accountId === issue.assigneeId}>
                <Avatar name={p.displayName} src={p.avatar} size={20} /> <span className="truncate">{p.displayName}</span>
              </PickItem>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
      {me && issue.assigneeId !== me.accountId && (
        <button className="mt-1 text-xs text-primary hover:underline" onClick={() => void assign(me.accountId)} disabled={busy} data-testid="issue-assign-me">
          Assign to me
        </button>
      )}
    </>
  );
}

function PickItem({ children, selected, onClick }: { children: ReactNode; selected?: boolean; onClick: () => void }) {
  return (
    <li>
      <button className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-muted" onClick={onClick}>
        {children}
        {selected && <Check className="ml-auto size-3.5 shrink-0 text-muted-foreground" />}
      </button>
    </li>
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
