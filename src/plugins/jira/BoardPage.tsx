import { createContext, useContext, useMemo, useState } from "react";
import { format } from "date-fns";
import { ChevronRight, ExternalLink, Loader2, RefreshCw, Search, SquareKanban, UserRound } from "lucide-react";
import { useUI } from "@/app/store";
import { useFolders } from "@/app/queries";
import { FolderGlyph } from "@/features/folder/folderColors";
import { Avatar } from "@/components/Compose";
import { TabBackButton } from "@/components/TabBack";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { openExternal } from "@/platform/os";
import { basename } from "@/lib/paths";
import { cn } from "@/lib/utils";
import { boardUrl, columnOf, type JiraBoardSprint, type JiraIssue, type StatusCategory } from "@/lib/jira";
import { accountFor, issueView, openIssue, overviewView, useJiraAccounts } from "./state";
import { boardColumns, boardIssues, boardView, useBoard, type BoardData } from "./board";
import { PriorityMark, StatusBadge } from "./IssueRow";
import { useStored } from "./JiraPages";

type BoardTab = "backlog" | "board";

/** My account id on the board's site: my tickets are highlighted. */
const MeContext = createContext<string | null>(null);
const useMine = (issue: JiraIssue) => {
  const me = useContext(MeContext);
  return !!me && issue.assigneeId === me;
};


/** A folder's board (double-click in the overview's rail): Backlog and Active sprint (kanban: List and Board). */
export function JiraBoardPage({ folderId }: { folderId: string }) {
  const { data: folders = [] } = useFolders();
  const accounts = useJiraAccounts();
  const folder = folders.find((f) => f.id === folderId);
  const boards = folder?.jiraBoards ?? [];
  const [boardPick, setBoardPick] = useStored<string>(`forgor.jira.board-page.${folderId}`, "");
  const board = boards.find((b) => String(b.id) === boardPick) ?? boards[0] ?? null;
  const [tab, setTab] = useStored<BoardTab>("forgor.jira.board-page.view", "board");
  const [text, setText] = useState("");
  const query = useBoard(board);
  const data = query.data;
  const account = board ? accountFor(board.site, accounts) : null;
  const view = boardView(folderId);

  const match = useMemo(() => {
    const q = text.trim().toLowerCase();
    return (i: JiraIssue) => !q || i.key.toLowerCase().includes(q) || i.summary.toLowerCase().includes(q) || (i.assignee ?? "").toLowerCase().includes(q);
  }, [text]);

  const kanban = data?.kind === "kanban";
  const tabs: { value: BoardTab; label: string }[] = [
    { value: "backlog", label: kanban ? "List" : "Backlog" },
    { value: "board", label: kanban ? "Board" : "Active sprint" },
  ];

  return (
    <div className="flex min-h-full flex-col px-8 pb-10 pt-5" data-testid="jira-board-page" data-kind={data?.kind}>
      <header className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <TabBackButton view={view} fallback={overviewView} label="Back to Jira" />
        <h1 className="flex min-w-0 items-center gap-2 text-xl font-semibold tracking-tight">
          {folder ? <FolderGlyph icon={folder.icon} color={null} className="size-5 text-muted-foreground" /> : <SquareKanban className="size-5 text-muted-foreground" />}
          <span className="truncate">{folder ? basename(folder.path) : "Board"}</span>
        </h1>
        {boards.length > 1 ? (
          <Select<string> aria-label="Board" value={String(board?.id ?? "")} onChange={setBoardPick} options={boards.map((b) => ({ value: String(b.id), label: b.name }))} />
        ) : (
          board && <span className="truncate text-xs text-muted-foreground">{board.name}</span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Tooltip content="Refresh">
            <Button size="icon" variant="ghost" onClick={() => void query.refetch()} disabled={query.isFetching} aria-label="Refresh">
              <RefreshCw className={query.isFetching ? "animate-spin" : undefined} />
            </Button>
          </Tooltip>
          {board && account && (
            <Button size="sm" variant="ghost" onClick={() => void openExternal(boardUrl(account.site, board.id))}>
              <ExternalLink /> Open in Jira
            </Button>
          )}
        </div>
      </header>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="View" className="flex gap-1 border-b">
          {tabs.map((t) => (
            <button
              key={t.value}
              role="tab"
              aria-selected={tab === t.value}
              onClick={() => setTab(t.value)}
              className={cn(
                "-mb-px border-b-2 px-2.5 pb-1.5 pt-1 text-sm outline-none transition-colors focus-visible:text-foreground",
                tab === t.value ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
              data-testid={`board-tab-${t.value}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="relative w-56">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search key, title or person" className="pl-7" aria-label="Search the board" />
        </div>
      </div>

      {!folder ? (
        <p className="py-10 text-sm text-muted-foreground">This folder is gone.</p>
      ) : !board ? (
        <p className="py-10 text-sm text-muted-foreground">No board is linked to this folder: link one in the folder's panel.</p>
      ) : !account ? (
        <p className="py-10 text-sm text-muted-foreground">Not connected to the Jira site of this board: connect it in the Jira plugin's settings.</p>
      ) : query.isLoading ? (
        <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading the board…
        </p>
      ) : query.error || !data ? (
        <p className="py-10 text-sm text-destructive">{String((query.error as Error)?.message ?? query.error ?? "Couldn't load the board")}</p>
      ) : (
        <MeContext.Provider value={account.accountId || null}>{tab === "backlog" ? <Backlog data={data} match={match} /> : <Columns data={data} match={match} />}</MeContext.Provider>
      )}
    </div>
  );
}

/** "Acme · board": the board page's tab. */
export function useBoardTab(folderId: string | undefined) {
  const { data: folders = [] } = useFolders();
  const folder = folders.find((f) => f.id === folderId);
  return { label: folder ? `${basename(folder.path)} board` : "Board", icon: SquareKanban };
}

const openHere = (issue: JiraIssue) => useUI.getState().openInTab(issueView(issue));

/** Opens in this tab; a middle click opens a tab of its own. */
function issueClickProps(issue: JiraIssue) {
  return {
    role: "button",
    tabIndex: 0,
    onClick: () => openHere(issue),
    onMouseDown: (e: React.MouseEvent) => e.button === 1 && e.preventDefault(),
    onAuxClick: (e: React.MouseEvent) => e.button === 1 && openIssue(issue, { preview: false }),
    onKeyDown: (e: React.KeyboardEvent) => e.key === "Enter" && openHere(issue),
    "data-key": issue.key,
  } as const;
}

/** The assignee's picture; on my tickets with a ring in the highlight color. */
function Assignee({ name, avatar, mine = false }: { name: string | null; avatar?: string | null; mine?: boolean }) {
  return (
    <Tooltip content={name ? `Assignee: ${name}${mine ? " (you)" : ""}` : "Unassigned"}>
      {name ? (
        <span className={cn("flex shrink-0 rounded-full", mine && "ring-2 ring-primary ring-offset-2 ring-offset-background")} data-testid={mine ? "mine-avatar" : undefined}>
          <Avatar name={name} src={avatar} size={22} />
        </span>
      ) : (
        <span className="flex size-[22px] shrink-0 items-center justify-center rounded-full border border-dashed text-muted-foreground">
          <UserRound className="size-3" />
        </span>
      )}
    </Tooltip>
  );
}

// ---------------------------------------------------------------- backlog

const COUNT_CLS: Record<StatusCategory, string> = {
  new: "bg-muted text-muted-foreground",
  indeterminate: "bg-primary/12 text-primary",
  done: "bg-success/15 text-success",
};

function sprintDates(s: JiraBoardSprint) {
  if (!s.start || !s.end) return null;
  return `${format(new Date(s.start), "d MMM")} – ${format(new Date(s.end), "d MMM")}`;
}

function Backlog({ data, match }: { data: BoardData; match: (i: JiraIssue) => boolean }) {
  // Like Jira's backlog: sub-tasks go with their parent, not as rows of their own.
  const rows = (issues: JiraIssue[]) => issues.filter((i) => !i.subtask && match(i));
  if (data.kind === "kanban") {
    return (
      <div>
        <IssueGroup id="kanban-all" title="All work items" issues={rows(data.backlog)} total={data.backlog.filter((i) => !i.subtask).length} />
      </div>
    );
  }
  return (
    <div>
      {data.sprints.map(({ sprint, issues }) => (
        <IssueGroup
          key={sprint.id}
          id={`sprint-${sprint.id}`}
          title={sprint.name}
          meta={[sprintDates(sprint), sprint.state === "active" ? "Active" : null].filter(Boolean).join(" · ")}
          issues={rows(issues)}
          total={issues.filter((i) => !i.subtask).length}
          empty="No work items in this sprint."
        />
      ))}
      <IssueGroup id="backlog" title="Backlog" issues={rows(data.backlog)} total={data.backlog.filter((i) => !i.subtask).length} empty="The backlog is empty." />
    </div>
  );
}

function IssueGroup({ id, title, meta, issues, total, empty = "No work items." }: { id: string; title: string; meta?: string; issues: JiraIssue[]; total: number; empty?: string }) {
  const [open, setOpen] = useState(true);
  const counts = (["new", "indeterminate", "done"] as StatusCategory[]).map((c) => [c, issues.filter((i) => i.statusCategory === c).length] as const);
  return (
    <section className="mb-4 rounded-lg border bg-muted/20" data-testid="board-group" data-id={id}>
      <button className="flex w-full items-center gap-2 px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setOpen(!open)} aria-expanded={open}>
        <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <span className="font-semibold">{title}</span>
        {meta && <span className="truncate text-xs text-muted-foreground">{meta}</span>}
        <span className="text-xs text-muted-foreground">
          ({issues.length === total ? total : `${issues.length} of ${total}`} work {total === 1 ? "item" : "items"})
        </span>
        <span className="ml-auto flex gap-1">
          {counts.map(([c, n]) => (
            <span key={c} className={cn("min-w-5 rounded px-1 text-center text-[11px] font-semibold tabular-nums", COUNT_CLS[c])}>
              {n}
            </span>
          ))}
        </span>
      </button>
      {open &&
        (issues.length ? (
          <div className="border-t bg-background/40">
            {issues.map((i) => (
              <BacklogRow key={i.key} issue={i} />
            ))}
          </div>
        ) : (
          <p className="border-t px-9 py-2.5 text-sm text-muted-foreground">{empty}</p>
        ))}
    </section>
  );
}

function BacklogRow({ issue }: { issue: JiraIssue }) {
  const done = issue.statusCategory === "done";
  const mine = useMine(issue);
  return (
    <div
      {...issueClickProps(issue)}
      className={cn(
        "flex cursor-pointer items-center gap-3 border-b px-3 py-1.5 outline-none last:border-b-0",
        mine ? "bg-primary/5 hover:bg-primary/10 focus-visible:bg-primary/10" : "hover:bg-muted/60 focus-visible:bg-muted/60",
      )}
      data-testid="backlog-row"
      data-mine={mine || undefined}
    >
      <PriorityMark priority={issue.priority} />
      <span className="w-20 shrink-0 font-mono text-xs text-muted-foreground">{issue.key}</span>
      <span className={cn("min-w-0 flex-1 truncate text-[13.5px]", done && "text-muted-foreground line-through")}>{issue.summary}</span>
      {issue.type && <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{issue.type}</span>}
      <StatusBadge issue={issue} className="w-28 truncate text-center" />
      <Assignee name={issue.assignee} avatar={issue.assigneeAvatar} mine={mine} />
    </div>
  );
}

// ---------------------------------------------------------------- board

function Columns({ data, match }: { data: BoardData; match: (i: JiraIssue) => boolean }) {
  const columns = boardColumns(data);
  const active = data.sprints.filter((s) => s.sprint.state === "active");
  if (data.kind === "scrum" && !active.length) return <p className="py-10 text-sm text-muted-foreground">There's no active sprint on this board.</p>;
  const issues = boardIssues(data).filter(match);
  const byColumn = columns.map(() => [] as JiraIssue[]);
  for (const i of issues) {
    const c = columnOf(i, columns);
    if (c >= 0) byColumn[c].push(i);
  }
  return (
    <>
      {data.kind === "scrum" && (
        <p className="-mt-2 mb-3 text-xs text-muted-foreground">
          {active.map((s) => [s.sprint.name, sprintDates(s.sprint)].filter(Boolean).join(" · ")).join(", ")}
          {active.some((s) => s.sprint.goal) && <span> · {active.map((s) => s.sprint.goal).filter(Boolean).join(" · ")}</span>}
        </p>
      )}
      <div className="-mx-8 flex flex-1 items-start gap-3 overflow-x-auto px-8 pb-2" data-testid="board-columns">
        {columns.map((col, n) => (
          <section key={`${n} ${col.name}`} className="flex min-w-60 max-w-80 flex-1 shrink-0 basis-0 flex-col rounded-lg bg-muted/40 p-2" data-testid="board-column" data-name={col.name}>
            <h3 className="mb-2 flex items-center gap-2 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <span className="truncate">{col.name}</span>
              <span className="tabular-nums">{byColumn[n].length}</span>
            </h3>
            <div className="flex flex-col gap-2">
              {byColumn[n].map((i) => (
                <Card key={i.key} issue={i} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

function Card({ issue }: { issue: JiraIssue }) {
  const mine = useMine(issue);
  return (
    <div
      {...issueClickProps(issue)}
      className={cn(
        "cursor-pointer rounded-md border p-2.5 shadow-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
        mine ? "border-primary/40 bg-[color-mix(in_srgb,var(--color-primary)_5%,var(--color-background))] hover:border-primary/70" : "bg-background hover:border-ring/50",
      )}
      data-testid="board-card"
      data-mine={mine || undefined}
    >
      <div className="mb-2 line-clamp-3 text-[13.5px] leading-snug">{issue.summary}</div>
      <div className="flex items-center gap-2">
        <span className="font-mono text-xs text-muted-foreground">{issue.key}</span>
        {issue.subtask && <span className="text-[10.5px] text-muted-foreground">Sub-task</span>}
        <span className="ml-auto flex items-center gap-2">
          <PriorityMark priority={issue.priority} />
          <Assignee name={issue.assignee} avatar={issue.assigneeAvatar} mine={mine} />
        </span>
      </div>
    </div>
  );
}
