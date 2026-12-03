import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { format } from "date-fns";
import { Check, ChevronRight, ExternalLink, Loader2, Plus, RefreshCw, Search, SquareKanban, UserRound } from "lucide-react";
import { useUI } from "@/app/store";
import { queryClient, useFolders } from "@/app/queries";
import { FolderGlyph } from "@/features/folder/folderColors";
import { Avatar } from "@/components/Compose";
import { TabBackButton } from "@/components/TabBack";
import { showError } from "@/components/Toasts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from "@/components/ui/menu";
import { openExternal } from "@/platform/os";
import type { JiraAccount } from "@/platform/jira";
import { basename } from "@/lib/paths";
import { cn } from "@/lib/utils";
import { boardUrl, columnOf, issueUrl, type JiraBoardColumn, type JiraBoardSprint, type JiraIssue, type JiraUser, type StatusCategory } from "@/lib/jira";
import { accountFor, assignIssue, issueView, meAsUser, openIssue, overviewView, useJiraAccounts } from "./state";
import { blockedFrom, boardColumns, boardIssues, boardView, createIssue, issueTypesQuery, listOf, moveIssues, useBoard, useIssueTypes, type BoardData, type DropTarget } from "./board";
import { PriorityMark, StatusBadge } from "./IssueRow";
import { useStored } from "./JiraPages";
import { AssignPopover } from "./AssignPopover";

type BoardTab = "backlog" | "board";

/**
 * What the board's rows and cards need: the account and board to change
 * things with, the data, me (my tickets are highlighted) and the selection
 * (⌘/Ctrl-click toggles, Shift-click selects a range; a drag or the
 * right-click menu then works on all of them).
 */
interface BoardCtx {
  account: JiraAccount;
  boardId: number;
  data: BoardData;
  me: string | null;
  selected: string[];
  setSelected: (keys: string[]) => void;
  anchor: React.MutableRefObject<string | null>;
}
const BoardContext = createContext<BoardCtx | null>(null);
const useBoardCtx = () => useContext(BoardContext)!;
const useMine = (issue: JiraIssue) => {
  const { me } = useBoardCtx();
  return !!me && issue.assigneeId === me;
};

/** The tickets being dragged, and the columns they can't go to (known shortly after the drag starts). */
const useDrag = create<{ keys: string[] | null; blocked: Set<string> }>(() => ({ keys: null, blocked: new Set() }));
const DRAG_TYPE = "application/x-forgor-jira";

/** Runs a change from the board; a failure is a toast and the board goes back to how it was. */
const attempt = (what: string, fn: () => Promise<unknown>) => void fn().catch((e) => showError(e, what));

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
  const [selected, setSelected] = useState<string[]>([]);
  const anchor = useRef<string | null>(null);
  const query = useBoard(board);
  const data = query.data;
  const account = board ? accountFor(board.site, accounts) : null;
  const view = boardView(folderId);

  const match = useMemo(() => {
    const q = text.trim().toLowerCase();
    return (i: JiraIssue) => !q || i.key.toLowerCase().includes(q) || i.summary.toLowerCase().includes(q) || (i.assignee ?? "").toLowerCase().includes(q);
  }, [text]);

  // Esc clears the selection; so does another tab or board.
  useEffect(() => setSelected([]), [tab, board?.id]);
  useEffect(() => {
    if (!selected.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target as HTMLElement | null)?.closest("input, textarea, [role=menu], [role=dialog]")) setSelected([]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected.length]);
  // A drag that ends anywhere (dropped outside, Esc) ends here too.
  useEffect(() => {
    const end = () => useDrag.setState({ keys: null, blocked: new Set() });
    window.addEventListener("dragend", end, true);
    window.addEventListener("drop", end);
    return () => {
      window.removeEventListener("dragend", end, true);
      window.removeEventListener("drop", end);
    };
  }, []);

  const kanban = data?.kind === "kanban";
  const tabs: { value: BoardTab; label: string }[] = [
    { value: "backlog", label: kanban ? "List" : "Backlog" },
    { value: "board", label: kanban ? "Board" : "Active sprint" },
  ];
  const ready = folder && board && account && data;

  return (
    // The board fills the page and its columns scroll on their own; the backlog scrolls with the page.
    <div className={cn("flex flex-col px-8 pt-5", tab === "board" && ready ? "h-full pb-4" : "min-h-full pb-10")} data-testid="jira-board-page" data-kind={data?.kind}>
      <header className="mb-3 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2">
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

      <div className="mb-4 flex shrink-0 flex-wrap items-center gap-3">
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
        {selected.length > 1 && (
          <span className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="board-selection">
            {selected.length} selected
            <button className="text-primary hover:underline" onClick={() => setSelected([])}>
              Clear
            </button>
          </span>
        )}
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
        <BoardContext.Provider value={{ account, boardId: board.id, data, me: account.accountId || null, selected, setSelected, anchor }}>
          {tab === "backlog" ? <Backlog data={data} match={match} /> : <Columns data={data} match={match} />}
        </BoardContext.Provider>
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

/**
 * A row's or card's mouse, keyboard and drag behaviour. A click opens the
 * ticket in this tab (a middle click: a tab of its own); ⌘/Ctrl-click and
 * Shift-click select (`list`: the keys shown around it, for a range). A drag
 * takes the selection when the ticket is in it, else only this ticket.
 */
function useIssueProps(issue: JiraIssue, list: string[]) {
  const { selected, setSelected, anchor, account, data } = useBoardCtx();
  const isSelected = selected.includes(issue.key);
  const dragging = useDrag((s) => !!s.keys?.includes(issue.key));
  const props = {
    role: "button",
    tabIndex: 0,
    draggable: true,
    "data-key": issue.key,
    "data-drop-item": issue.key,
    "data-selected": isSelected || undefined,
    onClick: (e: React.MouseEvent) => {
      if (e.metaKey || e.ctrlKey) {
        anchor.current = issue.key;
        return setSelected(isSelected ? selected.filter((k) => k !== issue.key) : [...selected, issue.key]);
      }
      if (e.shiftKey && anchor.current && list.includes(anchor.current)) {
        const [a, b] = [list.indexOf(anchor.current), list.indexOf(issue.key)].sort((x, y) => x - y);
        return setSelected([...new Set([...selected, ...list.slice(a, b + 1)])]);
      }
      setSelected([]);
      openHere(issue);
    },
    onMouseDown: (e: React.MouseEvent) => (e.button === 1 || e.shiftKey) && e.preventDefault(),
    onAuxClick: (e: React.MouseEvent) => e.button === 1 && openIssue(issue, { preview: false }),
    onKeyDown: (e: React.KeyboardEvent) => e.key === "Enter" && e.target === e.currentTarget && openHere(issue),
    onDragStart: (e: React.DragEvent) => {
      const all = [...data.sprints.flatMap((s) => s.issues), ...data.backlog].map((i) => i.key);
      const keys = isSelected ? all.filter((k) => selected.includes(k)) : [issue.key];
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData(DRAG_TYPE, keys.join(" "));
      if (keys.length > 1) dragImage(e, `${keys.length} work items`);
      useDrag.setState({ keys, blocked: new Set() });
      // Which columns these can't go to (their workflow): greyed out as soon as it's known.
      const issues = keys.map((k) => findIssue(data, k)).filter((i): i is JiraIssue => !!i);
      data.columns.forEach((column, n) => {
        void Promise.all(issues.map((i) => blockedFrom(account, i, column).catch(() => null))).then((why) => {
          if (why.some(Boolean) && useDrag.getState().keys === keys) useDrag.setState((s) => ({ blocked: new Set([...s.blocked, String(n)]) }));
        });
      });
    },
  };
  return { props, isSelected, dragging };
}

const findIssue = (data: BoardData, key: string) => [...data.sprints.flatMap((s) => s.issues), ...data.backlog].find((i) => i.key === key);

/** "3 work items" under the pointer instead of the one row's picture. */
function dragImage(e: React.DragEvent, label: string) {
  const ghost = document.createElement("div");
  ghost.textContent = label;
  ghost.style.cssText = "position:fixed;top:-100px;left:0;padding:6px 10px;border-radius:6px;font:600 12px system-ui;background:var(--color-primary);color:var(--color-primary-foreground)";
  document.body.appendChild(ghost);
  e.dataTransfer.setDragImage(ghost, 10, 10);
  setTimeout(() => ghost.remove(), 0);
}

/**
 * A list tickets can be dropped into (a sprint, the backlog, a column): a
 * line shows where they'll go, between the tickets shown. `target` turns that
 * place (the tickets just before and after it) into where they go; `blocked`
 * refuses the drop (a column their workflow can't reach).
 */
function DropList({
  items,
  render,
  target,
  blocked = false,
  className,
  listClassName,
  head,
  foot,
  children,
  testId,
}: {
  items: JiraIssue[];
  render: (issue: JiraIssue, keys: string[]) => ReactNode;
  target: (before: string | null, after: string | null) => DropTarget;
  blocked?: boolean;
  className?: string;
  /** The tickets' own box (a column scrolls there, below `head` and above `foot`, which take drops too). */
  listClassName?: string;
  head?: ReactNode;
  foot?: ReactNode;
  children?: ReactNode;
  testId?: string;
}) {
  const { account, boardId, data, setSelected } = useBoardCtx();
  const dragged = useDrag((s) => s.keys);
  const [at, setAt] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!dragged) setAt(null);
  }, [dragged]);
  const keys = items.map((i) => i.key);
  const place = (y: number) => {
    const rows = [...(ref.current?.querySelectorAll<HTMLElement>("[data-drop-item]") ?? [])];
    const n = rows.findIndex((r) => {
      const b = r.getBoundingClientRect();
      return y < b.top + b.height / 2;
    });
    return n < 0 ? rows.length : n;
  };
  const neighbours = (n: number) => {
    const moving = new Set(dragged ?? []);
    const after = [...keys.slice(0, n)].reverse().find((k) => !moving.has(k)) ?? null;
    const before = keys.slice(n).find((k) => !moving.has(k)) ?? null;
    return { before, after };
  };
  return (
    <div
      className={cn(className, dragged && blocked && "opacity-40")}
      data-testid={testId}
      data-blocked={(dragged && blocked) || undefined}
      onDragOver={(e) => {
        if (!dragged || blocked) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const n = place(e.clientY);
        if (n !== at) setAt(n);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAt(null);
      }}
      onDrop={(e) => {
        if (!dragged || blocked) return;
        e.preventDefault();
        const { before, after } = neighbours(place(e.clientY));
        const moving = dragged;
        useDrag.setState({ keys: null, blocked: new Set() });
        setAt(null);
        setSelected([]);
        attempt(`Couldn't move ${moving.length === 1 ? moving[0] : `${moving.length} work items`}`, () => moveIssues(account, boardId, data, moving, target(before, after)));
      }}
    >
      {head}
      <div ref={ref} className={listClassName} data-testid={testId && `${testId}-list`}>
        {items.map((i, n) => (
          <div key={i.key} className="relative">
            {at === n && <DropLine />}
            {render(i, keys)}
          </div>
        ))}
        {at !== null && at >= items.length && <DropLine end />}
        {children}
      </div>
      {foot}
    </div>
  );
}

function DropLine({ end = false }: { end?: boolean }) {
  return <div className={cn("pointer-events-none z-10 h-0.5 rounded-full bg-primary", end ? "my-1" : "absolute inset-x-0 -top-[3px]")} data-testid="drop-line" />;
}

/** The assignee's picture (a click picks someone else); on my tickets with a ring in the highlight color. */
function Assignee({ issue, mine = false }: { issue: JiraIssue; mine?: boolean }) {
  const name = issue.assignee;
  return (
    <AssignPopover issue={issue} onAssign={(who) => attempt("Couldn't change the assignee", () => assignIssue(issue, who))}>
      <button
        className="flex shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        draggable={false}
        aria-label={name ? `Assignee: ${name}` : "Unassigned"}
        data-testid="board-assignee"
      >
        <Tooltip content={name ? `Assignee: ${name}${mine ? " (you)" : ""}` : "Unassigned"}>
          {name ? (
            <span className={cn("flex rounded-full", mine && "ring-2 ring-primary ring-offset-2 ring-offset-background")} data-testid={mine ? "mine-avatar" : undefined}>
              <Avatar name={name} src={issue.assigneeAvatar} size={22} />
            </span>
          ) : (
            <span className="flex size-[22px] items-center justify-center rounded-full border border-dashed text-muted-foreground hover:border-solid">
              <UserRound className="size-3" />
            </span>
          )}
        </Tooltip>
      </button>
    </AssignPopover>
  );
}

// ---------------------------------------------------------------- right-click menu

/** Right-click on a row or card: on the selection when the ticket is in it, else on the ticket. */
function IssueMenu({ issue, list, children }: { issue: JiraIssue; list: string[]; children: ReactNode }) {
  const { account, boardId, data, selected, setSelected, me } = useBoardCtx();
  const keys = selected.includes(issue.key) ? selected : [issue.key];
  const issues = keys.map((k) => findIssue(data, k)).filter((i): i is JiraIssue => !!i);
  const label = keys.length === 1 ? keys[0] : `${keys.length} work items`;
  const move = (target: DropTarget) => {
    setSelected([]);
    attempt(`Couldn't move ${label}`, () => moveIssues(account, boardId, data, keys, target));
  };
  const here = listOf(data, issue.key) ?? null;
  const others = list.filter((k) => !keys.includes(k));
  const current = issues.length === 1 ? columnOf(issues[0], data.columns) : -1;
  const assign = (who: JiraUser | null) => attempt("Couldn't change the assignee", () =>
    Promise.all(issues.filter((i) => i.assigneeId !== (who?.accountId ?? null)).map((i) => assignIssue(i, who))),
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent data-testid="issue-menu">
        {keys.length === 1 && (
          <>
            <ContextMenuItem onSelect={() => openHere(issue)}>Open</ContextMenuItem>
            <ContextMenuItem onSelect={() => openIssue(issue, { preview: false })}>Open in a new tab</ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        <ContextMenuSub>
          <ContextMenuSubTrigger data-testid="issue-menu-status">Status</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {data.columns.map((c, n) => (
              <ContextMenuItem key={`${n} ${c.name}`} disabled={!c.statusIds.length} onSelect={() => move({ kind: "column", column: c, before: null, after: null })} data-testid="issue-menu-column">
                {c.name}
                {n === current && <Check className="ml-auto" />}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
        {data.kind === "scrum" && (
          <ContextMenuSub>
            <ContextMenuSubTrigger data-testid="issue-menu-move">Move to</ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {data.sprints.map(({ sprint }) => (
                <ContextMenuItem key={sprint.id} disabled={keys.every((k) => listOf(data, k) === sprint.id)} onSelect={() => move({ kind: "list", sprintId: sprint.id, before: null, after: null })} data-testid="issue-menu-sprint">
                  {sprint.name}
                </ContextMenuItem>
              ))}
              <ContextMenuItem disabled={keys.every((k) => listOf(data, k) === null)} onSelect={() => move({ kind: "list", sprintId: null, before: null, after: null })} data-testid="issue-menu-backlog">
                Backlog
              </ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}
        <ContextMenuItem disabled={!others.length} onSelect={() => move({ kind: "list", sprintId: here, before: others[0] ?? null, after: null })} data-testid="issue-menu-top">
          Move to top
        </ContextMenuItem>
        <ContextMenuItem disabled={!others.length} onSelect={() => move({ kind: "list", sprintId: here, before: null, after: others.at(-1) ?? null })} data-testid="issue-menu-bottom">
          Move to bottom
        </ContextMenuItem>
        <ContextMenuSeparator />
        {me && issues.some((i) => i.assigneeId !== me) && <ContextMenuItem onSelect={() => assign(meAsUser(account))} data-testid="issue-menu-assign-me">Assign to me</ContextMenuItem>}
        {issues.some((i) => i.assigneeId) && <ContextMenuItem onSelect={() => assign(null)}>Unassign</ContextMenuItem>}
        {keys.length === 1 && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => void openExternal(issueUrl(issue.site, issue.key))}>
              <ExternalLink /> Open in Jira
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

// ---------------------------------------------------------------- create

/** "+ Create" at the bottom of a sprint, the backlog or a column: a title, a type, Enter. Stays open for the next one; Esc closes. */
function CreateRow({ sprintId, column, compact = false, testId }: { sprintId: number | null; column?: JiraBoardColumn; compact?: boolean; testId?: string }) {
  const { account, data } = useBoardCtx();
  const [open, setOpen] = useState(false);
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: types = [] } = useIssueTypes(open ? account : null, data.projectKey);
  const [typeId, setTypeId] = useState("");
  const type = types.find((t) => t.id === typeId) ?? types[0];
  const close = useCallback(() => {
    setOpen(false);
    setSummary("");
  }, []);
  if (!data.projectKey) return null;
  const submit = async () => {
    const title = summary.trim();
    if (!title || busy) return;
    setBusy(true);
    try {
      // Enter before the types came in: wait for them.
      const t = type ?? (await queryClient.fetchQuery(issueTypesQuery(account, data.projectKey!)))[0];
      if (!t) throw new Error("This project has no ticket type to create.");
      await createIssue(account, data, { summary: title, typeId: t.id }, sprintId, column);
      setSummary("");
    } catch (e) {
      showError(e, "Couldn't create the work item");
    } finally {
      setBusy(false);
    }
  };
  if (!open)
    return (
      <button
        className={cn("flex w-full items-center justify-center gap-1.5 rounded-md text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", compact ? "h-8" : "justify-start px-3 py-1.5")}
        onClick={() => setOpen(true)}
        aria-label="Create a work item"
        data-testid={testId ?? "board-create"}
      >
        <Plus className="size-4" /> {!compact && "Create"}
      </button>
    );
  return (
    <div className={cn("flex flex-col gap-1.5 rounded-md border bg-background p-2", !compact && "m-1.5")} data-testid="board-create-form">
      <Input
        autoFocus
        value={summary}
        onChange={(e) => setSummary(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void submit();
          if (e.key === "Escape") close();
        }}
        onBlur={() => !summary.trim() && !busy && close()}
        placeholder="What needs to be done?"
        aria-label="New work item"
        disabled={busy}
        data-testid="board-create-input"
      />
      <div className="flex items-center gap-2">
        {types.length > 1 && <Select<string> aria-label="Type" value={type?.id ?? ""} onChange={setTypeId} options={types.map((t) => ({ value: t.id, label: t.name }))} className="h-7 text-xs" />}
        <span className="ml-auto text-[11px] text-muted-foreground">{busy ? <Loader2 className="size-3.5 animate-spin" /> : "Enter to create"}</span>
      </div>
    </div>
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
        <IssueGroup id="kanban-all" title="All work items" sprintId={null} issues={rows(data.backlog)} total={data.backlog.filter((i) => !i.subtask).length} />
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
          sprintId={sprint.id}
          meta={[sprintDates(sprint), sprint.state === "active" ? "Active" : null].filter(Boolean).join(" · ")}
          issues={rows(issues)}
          total={issues.filter((i) => !i.subtask).length}
          empty="No work items in this sprint. Drag some here."
        />
      ))}
      <IssueGroup id="backlog" title="Backlog" sprintId={null} issues={rows(data.backlog)} total={data.backlog.filter((i) => !i.subtask).length} empty="The backlog is empty." />
    </div>
  );
}

function IssueGroup({ id, title, meta, sprintId, issues, total, empty = "No work items." }: { id: string; title: string; meta?: string; sprintId: number | null; issues: JiraIssue[]; total: number; empty?: string }) {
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
      <DropList
        className="border-t bg-background/40"
        items={open ? issues : []}
        target={(before, after) => ({ kind: "list", sprintId, before, after })}
        render={(i, keys) => <BacklogRow issue={i} list={keys} />}
        testId="board-drop"
      >
        {open && !issues.length && <p className="px-9 py-2.5 text-sm text-muted-foreground">{empty}</p>}
        {open && <CreateRow sprintId={sprintId} />}
      </DropList>
    </section>
  );
}

function BacklogRow({ issue, list }: { issue: JiraIssue; list: string[] }) {
  const done = issue.statusCategory === "done";
  const mine = useMine(issue);
  const { props, isSelected, dragging } = useIssueProps(issue, list);
  return (
    <IssueMenu issue={issue} list={list}>
      <div
        {...props}
        className={cn(
          "flex cursor-pointer items-center gap-3 border-b px-3 py-1.5 outline-none",
          isSelected ? "bg-primary/15 hover:bg-primary/20" : mine ? "bg-primary/5 hover:bg-primary/10 focus-visible:bg-primary/10" : "hover:bg-muted/60 focus-visible:bg-muted/60",
          dragging && "opacity-40",
        )}
        data-testid="backlog-row"
        data-mine={mine || undefined}
      >
        <PriorityMark priority={issue.priority} />
        <span className="w-20 shrink-0 font-mono text-xs text-muted-foreground">{issue.key}</span>
        <span className={cn("min-w-0 flex-1 truncate text-[13.5px]", done && "text-muted-foreground line-through")}>{issue.summary}</span>
        {issue.type && <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{issue.type}</span>}
        <StatusBadge issue={issue} className="w-28 truncate text-center" />
        <Assignee issue={issue} mine={mine} />
      </div>
    </IssueMenu>
  );
}

// ---------------------------------------------------------------- board

function Columns({ data, match }: { data: BoardData; match: (i: JiraIssue) => boolean }) {
  const columns = boardColumns(data);
  const active = data.sprints.filter((s) => s.sprint.state === "active");
  const blocked = useDrag((s) => s.blocked);
  if (data.kind === "scrum" && !active.length) return <p className="py-10 text-sm text-muted-foreground">There's no active sprint on this board.</p>;
  const issues = boardIssues(data).filter(match);
  const byColumn = columns.map(() => [] as JiraIssue[]);
  for (const i of issues) {
    const c = columnOf(i, columns);
    if (c >= 0) byColumn[c].push(i);
  }
  // New tickets on a scrum board go into the (first) active sprint.
  const sprintId = data.kind === "scrum" ? active[0].sprint.id : null;
  return (
    <>
      {data.kind === "scrum" && (
        <p className="-mt-2 mb-3 shrink-0 text-xs text-muted-foreground">
          {active.map((s) => [s.sprint.name, sprintDates(s.sprint)].filter(Boolean).join(" · ")).join(", ")}
          {active.some((s) => s.sprint.goal) && <span> · {active.map((s) => s.sprint.goal).filter(Boolean).join(" · ")}</span>}
        </p>
      )}
      <div className="-mx-8 flex min-h-0 flex-1 gap-3 overflow-x-auto px-8" data-testid="board-columns">
        {columns.map((col, n) => (
          <section key={`${n} ${col.name}`} className="flex min-h-0 min-w-60 max-w-80 flex-1 shrink-0 basis-0 flex-col rounded-lg bg-muted/40" data-testid="board-column" data-name={col.name}>
            {/* The whole column takes drops (its header and "+" too); only the cards scroll, each column on its own. */}
            <DropList
              className="flex min-h-0 flex-1 flex-col"
              listClassName="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2 pt-1"
              items={byColumn[n]}
              blocked={blocked.has(String(data.columns.indexOf(col))) || !col.statusIds.length}
              target={(before, after) => ({ kind: "column", column: col, before, after })}
              render={(i, keys) => <Card issue={i} list={keys} />}
              testId="column-drop"
              head={
                <h3 className="flex shrink-0 items-center gap-2 px-3 pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <span className="truncate">{col.name}</span>
                  <span className="tabular-nums">{byColumn[n].length}</span>
                </h3>
              }
              foot={
                col.statusIds.length > 0 && (
                  <div className="shrink-0 px-2 pb-2">
                    <CreateRow sprintId={sprintId} column={n === 0 ? undefined : col} compact testId="column-create" />
                  </div>
                )
              }
            />
          </section>
        ))}
      </div>
    </>
  );
}

function Card({ issue, list }: { issue: JiraIssue; list: string[] }) {
  const mine = useMine(issue);
  const { props, isSelected, dragging } = useIssueProps(issue, list);
  return (
    <IssueMenu issue={issue} list={list}>
      <div
        {...props}
        className={cn(
          "cursor-pointer rounded-md border p-2.5 shadow-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
          isSelected
            ? "border-primary bg-[color-mix(in_srgb,var(--color-primary)_12%,var(--color-background))]"
            : mine
            ? "border-primary/40 bg-[color-mix(in_srgb,var(--color-primary)_5%,var(--color-background))] hover:border-primary/70"
            : "bg-background hover:border-ring/50",
          dragging && "opacity-40",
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
            <Assignee issue={issue} mine={mine} />
          </span>
        </div>
      </div>
    </IssueMenu>
  );
}
