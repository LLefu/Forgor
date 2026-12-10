import { useMemo, useState } from "react";
import { Loader2, RefreshCw, Search, Settings, SquareKanban } from "lucide-react";
import { useUI } from "@/app/store";
import type { Folder } from "@/data/types";
import { effectiveFolderColor } from "@/lib/folderColors";
import { ProjectRail } from "@/components/ProjectRail";
import { LoadError } from "@/components/LoadError";
import { boardView } from "./board";
import { boardHasIssue, useBoardsIssues, useJiraAccounts, useMyIssues, type IssuesResult } from "./state";
import { openPluginSettings, pluginIcon } from "../host";

const JiraIcon = pluginIcon("jira");
import { FolderGlyph } from "@/features/folder/folderColors";
import { basename } from "@/lib/paths";
import { useFolders } from "@/app/queries";
import { filterIssues, sortIssues, SORT_LABELS, type IssueSort, type JiraIssue, type StatusCategory } from "@/lib/jira";
import { PageHeader } from "@/features/todos/TodosPage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { IssueRow } from "./IssueRow";

type StatusFilter = "open" | "new" | "indeterminate" | "done" | "all";

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "new", label: "To do" },
  { value: "indeterminate", label: "In progress" },
  { value: "done", label: "Done (last 30 days)" },
  { value: "all", label: "All (incl. done)" },
];

const CATEGORIES: Record<StatusFilter, StatusCategory[]> = {
  open: ["new", "indeterminate"],
  new: ["new"],
  indeterminate: ["indeterminate"],
  done: ["done"],
  all: [],
};

/** Remembered per device (like the open tabs). */
export function useStored<T extends string>(key: string, fallback: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      return (localStorage.getItem(key) as T | null) ?? fallback;
    } catch {
      return fallback;
    }
  });
  return [
    value,
    (v) => {
      setValue(v);
      try {
        localStorage.setItem(key, v);
      } catch {
        // ignore
      }
    },
  ];
}

/** Main menu → Jira: every ticket assigned to me, with filters and sorting. */
export function JiraOverview() {
  const [status, setStatus] = useStored<StatusFilter>("forgor.jira.status", "open");
  const query = useMyIssues(status === "done" || status === "all");
  const { data: folders = [] } = useFolders();
  // Every folder with a linked board: its board can be opened without a ticket of mine on it.
  const railFolders = useMemo(() => folders.filter((f) => f.jiraBoards?.length).sort((a, b) => basename(a.path).localeCompare(basename(b.path))), [folders]);
  return (
    <IssueListPage
      title="Jira"
      icon={<JiraIcon className="size-5 text-muted-foreground" />}
      query={query}
      status={status}
      setStatus={setStatus}
      storageKey="forgor.jira"
      showProjects
      railFolders={railFolders}
    />
  );
}

/** A folder's board → "View all": my tickets on that board. */
export function JiraFolderPage({ folderId }: { folderId: string }) {
  const { data: folders = [] } = useFolders();
  const folder = folders.find((f) => f.id === folderId);
  const boards = folder?.jiraBoards ?? [];
  const [status, setStatus] = useStored<StatusFilter>("forgor.jira.board.status", "open");
  const query = useBoardsIssues(boards, status === "done" || status === "all");
  return (
    <IssueListPage
      title={folder ? basename(folder.path) : "Jira"}
      subtitle={boards.map((b) => b.name).join(" · ")}
      icon={folder ? <FolderGlyph icon={folder.icon} color={null} className="size-5 text-muted-foreground" /> : <SquareKanban className="size-5 text-muted-foreground" />}
      query={query}
      status={status}
      setStatus={setStatus}
      storageKey="forgor.jira.board"
      showProjects={new Set(boards.map((b) => b.projectKey)).size > 1}
    />
  );
}

function IssueListPage({
  title,
  subtitle,
  icon,
  query,
  status,
  setStatus,
  storageKey,
  showProjects = false,
  railFolders,
}: {
  title: string;
  icon: React.ReactNode;
  query: IssuesResult;
  /** Under the title (e.g. the folder's boards). */
  subtitle?: string;
  status: StatusFilter;
  setStatus: (s: StatusFilter) => void;
  storageKey: string;
  showProjects?: boolean;
  /** The overview: folders with a linked board, on the left (click: only their tickets; double-click: the board). */
  railFolders?: Folder[];
}) {
  const accounts = useJiraAccounts();
  const [sort, setSort] = useStored<IssueSort>(`${storageKey}.sort`, "updated");
  const [project, setProject] = useState("");
  const [priority, setPriority] = useState("");
  const [text, setText] = useState("");
  const issues = useMemo(() => query.data ?? [], [query.data]);
  const { data: folders = [] } = useFolders();
  // Some tickets show their folder's icon: keep room on every row so the titles line up.
  const iconSlot = useMemo(
    () => showProjects && issues.some((i) => folders.some((f) => f.icon && f.jiraBoards?.some((b) => boardHasIssue(b, i, accounts)))),
    [showProjects, issues, folders, accounts],
  );

  const [railPick, setRailPick] = useStored<string>(`${storageKey}.rail`, "");
  const railFolder = railFolders?.find((f) => f.id === railPick) ?? null;
  const inFolder = (f: Folder, i: JiraIssue) => !!f.jiraBoards?.some((b) => boardHasIssue(b, i, accounts));
  const railItems = useMemo(
    () =>
      (railFolders ?? []).map((f) => ({
        id: f.id,
        name: basename(f.path),
        icon: f.icon,
        color: effectiveFolderColor(f.id, folders),
        count: filterIssues(issues, { text: "", projects: [], categories: CATEGORIES[status], priorities: [] }).filter((i) => f.jiraBoards?.some((b) => boardHasIssue(b, i, accounts))).length,
      })),
    [railFolders, folders, issues, status, accounts],
  );

  const projects = useMemo(() => [...new Map(issues.map((i) => [i.project.key, i.project.name || i.project.key])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [issues]);
  const priorities = useMemo(() => [...new Set(issues.map((i) => i.priority).filter((p): p is string => !!p))], [issues]);
  const shown = useMemo(
    () =>
      sortIssues(
        filterIssues(railFolder ? issues.filter((i) => inFolder(railFolder, i)) : issues, {
          text,
          projects: project && !railItems.length ? [project] : [],
          categories: CATEGORIES[status],
          priorities: priority ? [priority] : [],
        }),
        sort,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- inFolder only reads `accounts`
    [issues, text, project, priority, status, sort, railFolder, railItems.length, accounts],
  );

  if (!accounts.length) return <NotConnected />;

  const page = (
    <div className="mx-auto max-w-3xl pb-16" data-testid="jira-page">
      <PageHeader
        title={railFolder ? basename(railFolder.path) : title}
        icon={railFolder ? <FolderGlyph icon={railFolder.icon} color={null} className="size-5 text-muted-foreground" /> : icon}
        subtitle={[subtitle, query.isSuccess ? `${shown.length} ${shown.length === 1 ? "ticket" : "tickets"} assigned to you` : null].filter(Boolean).join(" · ") || undefined}
      >
        <div className="flex items-center gap-1">
          {railFolder && (
            <Button size="sm" variant="outline" onClick={() => useUI.getState().openInTab(boardView(railFolder.id))} data-testid="open-board">
              <SquareKanban /> Board
            </Button>
          )}
          <Tooltip content="Refresh">
            <Button size="icon" variant="ghost" onClick={() => void query.refetch()} disabled={query.isFetching} aria-label="Refresh" data-page-refresh>
              <RefreshCw className={query.isFetching ? "animate-spin" : undefined} />
            </Button>
          </Tooltip>
        </div>
      </PageHeader>
      <div className="px-8">
        <div className="mb-4 flex flex-wrap items-center gap-2" data-testid="jira-filters">
          <div className="relative min-w-40 flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search key or title" className="pl-7" aria-label="Search tickets" />
          </div>
          <Select<StatusFilter> aria-label="Status" value={status} onChange={setStatus} options={STATUS_FILTERS} />
          {showProjects && !railItems.length && projects.length > 1 && (
            <Select<string> aria-label="Project" value={project} onChange={setProject} options={[{ value: "", label: "All projects" }, ...projects.map(([key, name]) => ({ value: key, label: name }))]} />
          )}
          {priorities.length > 1 && (
            <Select<string> aria-label="Priority" value={priority} onChange={setPriority} options={[{ value: "", label: "Any priority" }, ...priorities.map((p) => ({ value: p, label: p }))]} />
          )}
          <Select<IssueSort>
            aria-label="Sort by"
            value={sort}
            onChange={setSort}
            options={(Object.keys(SORT_LABELS) as IssueSort[]).map((s) => ({ value: s, label: `Sort: ${SORT_LABELS[s]}` }))}
          />
        </div>

        {query.isLoading ? (
          <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading tickets…
          </p>
        ) : query.error ? (
          <LoadError error={query.error} onRetry={query.refetch} className="py-10" testId="jira-list-error" />
        ) : shown.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">{issues.length ? "No tickets match these filters." : "No tickets assigned to you."}</p>
        ) : (
          <div data-testid="jira-list">
            {shown.map((i) => (
              <IssueRow key={`${i.site} ${i.key}`} issue={i} showProject={showProjects && !railFolder} iconSlot={iconSlot && !railFolder} inTab />
            ))}
          </div>
        )}
      </div>
    </div>
  );
  if (!railItems.length) return page;
  return (
    <div className="flex min-h-full">
      <ProjectRail
        items={railItems}
        selected={railFolder?.id ?? null}
        onSelect={(id) => setRailPick(id ?? "")}
        onOpen={(id) => useUI.getState().openInTab(boardView(id))}
        openHint="Double-click: open the board"
        actions={(id) => [
          { label: "Open board", run: () => useUI.getState().openInTab(boardView(id)), testId: "rail-menu-open" },
          { label: "Open board in new tab", run: () => useUI.getState().setView(boardView(id)), testId: "rail-menu-new-tab" },
          { label: "Show folder", run: () => useUI.getState().openFolder(id), testId: "rail-menu-folder" },
        ]}
        testId="jira-rail"
      />
      <div className="min-w-0 flex-1">{page}</div>
    </div>
  );
}

function NotConnected() {
  return (
    <div className="mx-auto max-w-3xl pb-16">
      <PageHeader title="Jira" icon={<JiraIcon className="size-5 text-muted-foreground" />} />
      <div className="mx-8 flex items-center gap-3 rounded border bg-muted/40 p-3 text-sm" data-testid="jira-not-connected">
        <Settings className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex-1">Connect your Jira account to see your tickets.</span>
        <Button size="sm" variant="outline" onClick={() => openPluginSettings("jira")}>
          Connect
        </Button>
      </div>
    </div>
  );
}
