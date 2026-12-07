import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, CheckSquare, ChevronDown, X, Folder as FolderIcon, FolderOpen, LayoutDashboard, Layers, List, Loader2, RefreshCw, Search } from "lucide-react";
import { useNotes, useTodos } from "@/app/queries";
import { useUI } from "@/app/store";
import { listWorkLog } from "@/app/workLog";
import { noteLinkProps } from "@/app/noteLink";
import { PageHeader, Section } from "@/features/todos/TodosPage";
import { FolderGlyph, FolderLabel } from "@/features/folder/folderColors";
import { ProjectRail, type RailItem } from "@/components/ProjectRail";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { Segmented } from "@/features/themes/Segmented";
import { Checkbox } from "@/components/ui/checkbox";
import { Tooltip } from "@/components/ui/tooltip";
import { effectiveFolderColor } from "@/lib/folderColors";
import { addDaysStr, friendlyDate } from "@/lib/dates";
import { basename } from "@/lib/paths";
import { formatMinutes, minutesOf } from "@/lib/workLog";
import { cn } from "@/lib/utils";
import type { Folder } from "@/data/types";
import { pluginIcon } from "@/plugins/host";
import { useOverviewView, type OverviewView } from "./viewStore";
import { WorkCard, WorkLogDay } from "@/features/workLog/WorkLogPage";
import { useWorkRows } from "./useWork";
import { refreshAll } from "@/app/refresh";
import { PluginOverviewActions, PluginOverviewTop, PluginRankProbes, TodoSourceTag, usePluginRanks, usePriorityProviders } from "@/plugins/views";
import type { OverviewRow } from "@/plugins/types";
import {
  filterRows,
  groupRows,
  GROUPS,
  inClient,
  minutesPerClient,
  runningNow,
  sortRows,
  topSubjects,
  TODOS,
  withSubtasks,
  type Group,
  type PluginRank,
  type WorkRow,
} from "./work";

/**
 * Overview: all open work in one place (Forgor's todos and every plugin's
 * items: Jira tickets, pull requests, Slack, Gmail…), what waits on you
 * first, with a client rail on the left. "All" shows everything; a client
 * shows its own cockpit: hours from the work log, what's running for it,
 * its open work, what you worked on this week and its recent notes.
 */

type View = OverviewView;

/** Monday of the week `date` is in. */
const mondayOf = (date: string) => addDaysStr(date, -((new Date(`${date}T12:00:00`).getDay() + 6) % 7));

export function OverviewPage() {
  const view = useOverviewView((s) => s.view);
  const setView = useOverviewView((s) => s.set);
  const [text, setText] = useState("");
  const { rows, folders, today, items, loading } = useWorkRows();
  const { data: todos = [] } = useTodos();
  // Plugins' own priority (overviewPriority): a sort choice and labels on rows, only while such a plugin is on.
  const providers = usePriorityProviders();
  const allRanks = usePluginRanks((s) => s.ranks);
  const sortPlugin = view.sort.startsWith("plugin:") && providers.some((p) => `plugin:${p.id}` === view.sort) ? view.sort.slice(7) : null;
  const ranks: Record<string, PluginRank> | null = allRanks[sortPlugin ?? providers[0]?.id ?? ""] ?? null;
  const rankRows: OverviewRow[] = useMemo(() => {
    if (!providers.length) return [];
    const byId = new Map(todos.map((t) => [t.id, t]));
    return rows
      .filter((r) => !r.parentUid)
      .map((r) => {
        const id = r.uid.slice(r.source.length + 1);
        return { uid: r.uid, source: r.source, id, todo: r.source === TODOS ? (byId.get(id) ?? null) : null, title: r.title, key: r.key, needsMe: r.needsMe, done: r.done, dueDate: r.dueDate, priority: r.priority, folderId: r.folderId };
      });
  }, [rows, todos, providers.length]);
  const week = useQuery({
    queryKey: ["work-log", "overview", mondayOf(today), today],
    queryFn: () => listWorkLog(mondayOf(today), today),
    refetchInterval: 60_000,
  });
  const entries = useMemo(() => week.data ?? [], [week.data]);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const clients = useMemo(() => folders.filter((f) => !f.path.includes("/")), [folders]);
  const clientName = (id: string) => basename(folders.find((f) => f.id === id)?.path ?? "") || "?";
  const weekMinutes = useMemo(() => minutesPerClient(entries, folders), [entries, folders]);
  const todayMinutes = useMemo(() => {
    const midnight = new Date(`${today}T00:00:00`).getTime();
    return minutesPerClient(entries.filter((e) => Date.parse(e.start) >= midnight), folders);
  }, [entries, folders, today]);

  // Clients with something open or worked on this week, plus the one picked.
  const railItems: RailItem[] = useMemo(() => {
    const active = new Set<string>();
    for (const r of rows) if (!r.done && r.clientId && !r.parentUid) active.add(r.clientId);
    for (const [c, m] of weekMinutes) if (c && m >= 1) active.add(c);
    if (view.client) active.add(view.client);
    return clients
      .filter((f) => active.has(f.id))
      .sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: "base" }))
      .map((f) => ({
        id: f.id,
        name: basename(f.path),
        icon: f.icon,
        color: effectiveFolderColor(f.id, folders),
        count: rows.filter((r) => r.clientId === f.id && r.needsMe && !r.parentUid).length,
        live: runningNow(entries, now).some((e) => e.folderId && inClient(folders, f.id).has(e.folderId)),
      }));
  }, [clients, rows, weekMinutes, view.client, folders, entries, now]);

  const client = view.client ? (folders.find((f) => f.id === view.client) ?? null) : null;
  // A picked client that's gone (deleted folder): back to all.
  useEffect(() => {
    if (view.client && folders.length && !client) setView({ client: null });
  }, [view.client, folders.length, client, setView]);

  const clientFolders = useMemo(() => (client ? inClient(folders, client.id) : null), [client, folders]);
  const clientFolderList = useMemo(() => [...(clientFolders ?? [])], [clientFolders]);
  const inView = <T extends { folderId: string | null }>(x: T) => !clientFolders || (!!x.folderId && clientFolders.has(x.folderId));

  const waiting = view.mode === "waiting";
  const worklog = view.mode === "worklog";
  const filters = { client: client?.id ?? null, sources: view.sources, text };
  const waitingCount = filterRows(rows, { ...filters, showDone: false }).filter((r) => r.needsMe).length;
  const running = runningNow(entries, now).filter(inView);
  const allShown = filterRows(rows, { ...filters, showDone: view.showDone });
  const shown = sortRows(waiting ? allShown.filter((r) => r.needsMe) : allShown, "due", sortPlugin ? ranks : null);
  const sourceNames = useMemo(() => new Map(rows.map((r) => [r.source, r.sourceName])), [rows]);
  // The sources in the picker, each with what it would show (everything else filtered as now).
  const sources = useMemo(() => {
    const out = new Map<string, { id: string; name: string; count: number }>();
    for (const r of filterRows(rows, { ...filters, sources: [], showDone: view.showDone })) {
      if (waiting && !r.needsMe) continue;
      const s = out.get(r.source) ?? { id: r.source, name: r.sourceName, count: 0 };
      s.count++;
      out.set(r.source, s);
    }
    return [...out.values()].sort((a, b) => Number(b.id === TODOS) - Number(a.id === TODOS) || a.name.localeCompare(b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filters is rebuilt every render from these
  }, [rows, client?.id, text, view.showDone, waiting]);
  const allCount = allShown.filter((r) => !r.done).length;
  const doneCount = filterRows(rows, { ...filters, showDone: true }).filter((r) => r.done).length;
  // Columns only some rows fill drop out when none of the shown rows does, so the status ends at the right edge.
  const cols: Cols = {
    client: !client && view.group !== "client" && shown.some((r) => r.clientId),
    status: shown.some((r) => r.role || r.status),
    rank: !!ranks && shown.some((r) => ranks[r.uid]?.label),
    estimate: shown.some((r) => r.estimateMin),
    due: shown.some((r) => r.dueDate),
  };
  const groups = groupRows(shown, client && view.group === "client" ? "source" : view.group, clientName);

  // Plugins that sync on their own timer (Gmail, Slack's saved list) sync now too, then the items are read again.
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => {
    setRefreshing(true);
    void refreshAll()
      .then(() => items.refresh())
      .finally(() => setRefreshing(false));
  };

  const weekTotal = client ? (weekMinutes.get(client.id) ?? 0) : [...weekMinutes.values()].reduce((a, b) => a + b, 0);
  const hours =
    weekTotal < 1
      ? "Nothing in the work log this week yet"
      : client
        ? `Today ${formatMinutes(todayMinutes.get(client.id) ?? 0)} · this week ${formatMinutes(weekTotal)}`
        : `Worked this week ${formatMinutes(weekTotal)}`;

  const page = (
    <div className="mx-auto max-w-4xl pb-16" data-testid="overview-page">
      <PageHeader
        title={client ? basename(client.path) : "Overview"}
        icon={client ? <FolderGlyph icon={client.icon} color={effectiveFolderColor(client.id, folders)} className="size-5" /> : <LayoutDashboard className="size-5 text-muted-foreground" />}
        subtitle={hours}
      >
        <div className="flex items-center gap-1">
          {client && (
            <Button size="sm" variant="outline" onClick={() => useUI.getState().openFolder(client.id)} data-testid="overview-show-folder">
              <FolderOpen /> Folder
            </Button>
          )}
          <Tooltip content="Refresh tickets, pull requests, mail and messages, and sync todos from Slack and Gmail">
            <Button size="icon" variant="ghost" onClick={refresh} aria-label="Refresh" data-testid="overview-refresh">
              <RefreshCw className={items.isLoading || refreshing ? "animate-spin" : undefined} />
            </Button>
          </Tooltip>
        </div>
      </PageHeader>

      <div className="px-8">
        {items.errors.length > 0 && (
          <p className="mb-3 rounded border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-800 dark:text-amber-300" data-testid="overview-errors">
            Couldn't load {items.errors.map((e) => e.sourceName).join(", ")}: {items.errors[0].message}
          </p>
        )}

        {providers.length > 0 && <PluginRankProbes rows={rankRows} />}
        {!worklog && <PluginOverviewTop client={client} folderIds={client ? clientFolderList : null} />}

        <div className="mb-6">
          <div className="mb-3 flex min-h-8 flex-wrap items-center gap-2">
            <Segmented<View["mode"]>
              label="Show"
              value={view.mode}
              onChange={(mode) => setView({ mode })}
              testId="overview-mode"
              itemClassName="min-w-32 justify-center tabular-nums"
              options={[
                { value: "all", label: `${client ? "Open work" : "All work"} · ${allCount}` },
                { value: "waiting", label: `Waiting on you · ${waitingCount}` },
                { value: "worklog", label: "Work log" },
              ]}
            />
            {client && clientFolders && (
              <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5" data-testid="overview-actions">
                <PluginOverviewActions folder={client} folderIds={clientFolderList} />
              </div>
            )}
          </div>
          {worklog ? (
            <WorkLogDay
              folderIds={clientFolders}
              running={running.length > 0 && (
                <WorkCard title="Running now" count={running.length}>
                  <ul data-testid="overview-running">
                    {running.map((e) => (
                      <li key={e.id} className="flex items-center gap-3 rounded px-2 py-1.5 text-sm">
                        <span className="size-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
                        <span className="min-w-0 flex-1 truncate">{e.title}</span>
                        {typeof e.detail?.project === "string" && <span className="hidden shrink-0 truncate text-xs text-muted-foreground sm:block">{e.detail.project}</span>}
                        <span className="w-14 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{formatMinutes(minutesOf(e))}</span>
                      </li>
                    ))}
                  </ul>
                </WorkCard>
              )}
              after={client ? <ClientWeek entries={entries.filter(inView)} folder={client} /> : <WeekPerClient minutes={weekMinutes} onPick={(id) => setView({ client: id })} clients={clients} />}
            />
          ) : (
          <>
          <div className="mb-2 flex flex-wrap items-center gap-2" data-testid="overview-filters">
            <div className="relative min-w-40 flex-1">
              <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search title or key" className="h-8 pl-7" aria-label="Search work" />
            </div>
            <SourcePicker value={view.sources} sources={sources} onChange={(sources) => setView({ sources })} />
            <div className="ml-auto flex items-center gap-2">
              {providers.length > 0 && (
                <Segmented<string>
                  label="Sort"
                  value={sortPlugin ? `plugin:${sortPlugin}` : "due"}
                  onChange={(sort) => setView({ sort })}
                  testId="overview-sort"
                  options={[{ value: "due", label: "Due", title: "Waiting on you first, then by due date" }, ...providers.map((p) => ({ value: `plugin:${p.id}`, label: p.label, title: `${p.label}'s priority` }))]}
                />
              )}
              <Segmented<Group>
                label="Group by"
                value={client && view.group === "client" ? "source" : view.group}
                onChange={(group) => setView({ group })}
                testId="overview-group"
                options={GROUPS.map((g) => ({ value: g.value, label: "", title: g.label, icon: <GroupIcon group={g.value} />, disabled: !!client && g.value === "client" }))}
              />
              <button
                type="button"
                aria-hidden={waiting || undefined}
                tabIndex={waiting ? -1 : undefined}
                aria-pressed={view.showDone}
                onClick={() => setView({ showDone: !view.showDone })}
                title="Also show what you finished in the last 7 days"
                data-testid="overview-show-done"
                className={cn(
                  "flex h-7 w-24 shrink-0 items-center justify-center gap-1 rounded-full border text-xs tabular-nums transition-colors [&_svg]:size-3.5",
                  waiting && "invisible",
                  view.showDone ? "border-primary/50 bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Check /> Done{doneCount ? ` · ${doneCount}` : ""}
              </button>
            </div>
          </div>
          {view.sources.length > 0 && (
            <div className="-mt-1 mb-2 flex flex-wrap items-center gap-1.5" data-testid="overview-source-chips">
              {view.sources.map((id) => {
                const Icon = sourceIcon(id);
                const name = sourceNames.get(id) ?? id;
                return (
                  <span key={id} className="flex h-6 items-center gap-1 rounded-full border border-primary/40 bg-primary/10 pl-2 pr-0.5 text-xs text-primary" data-testid="overview-source-chip">
                    <Icon className="size-3.5" />
                    {name}
                    <button
                      type="button"
                      onClick={() => setView({ sources: view.sources.filter((x) => x !== id) })}
                      aria-label={`Remove ${name}`}
                      className="flex size-5 items-center justify-center rounded-full hover:bg-primary/20"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                );
              })}
              {view.sources.length > 1 && (
                <button type="button" onClick={() => setView({ sources: [] })} className="px-1 text-xs text-muted-foreground hover:text-foreground" data-testid="overview-source-clear">
                  Clear
                </button>
              )}
            </div>
          )}
          {loading && !rows.length ? (
            <p className="flex items-center gap-2 px-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading your work…
            </p>
          ) : !shown.length ? (
            <p className="px-2 py-6 text-sm text-muted-foreground" data-testid="overview-empty">
              {waiting && !text && !view.sources.length ? "Nothing waits on you right now." : rows.length ? "Nothing matches these filters." : "Nothing open. Todos, and tickets, pull requests and messages from enabled plugins, show up here."}
            </p>
          ) : (
            // One grid for the whole list, so keys, titles, statuses and dates line up across rows and groups
            // (each row and group is a subgrid). Columns: source, priority, waiting dot, key, title, client, status, estimate, due.
            <div className="grid gap-x-2" style={{ gridTemplateColumns: gridColumns(cols) }} data-testid="overview-list">
              {groups.map((g) => (
                <div key={g.key} className="col-span-full mb-3 grid grid-cols-subgrid">
                  {g.label && (
                    <div className="col-span-full mb-0.5 flex items-center gap-2 px-2 pt-1 text-xs font-medium text-muted-foreground">
                      {view.group === "client" && !client && g.key ? <FolderLabel folderId={g.key} /> : g.label}
                      <span className="tabular-nums">{g.rows.length}</span>
                    </div>
                  )}
                  {withSubtasks(g.rows, rows).map(({ row: r, depth }) => (
                    <WorkRowView key={r.uid} row={r} depth={depth} rank={ranks?.[r.uid] ?? null} cols={cols} today={today} />
                  ))}
                </div>
              ))}
            </div>
          )}
          </>
          )}
        </div>

        {!worklog && client && <RecentNotes folderIds={clientFolders!} />}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-full">
      <ProjectRail
        items={railItems}
        selected={view.client}
        onSelect={(id) => setView({ client: id })}
        actions={(id) => [{ label: "Show folder", run: () => useUI.getState().openFolder(id), testId: "rail-menu-folder" }]}
        testId="overview-rail"
      />
      <div className="min-w-0 flex-1">{page}</div>
    </div>
  );
}

const sourceIcon = (source: string) => (source === TODOS ? CheckSquare : pluginIcon(source));

/** All sources, or the ones ticked: a menu with each source's icon and how many rows it has; it stays open while ticking. */
function SourcePicker({ value, sources, onChange }: { value: string[]; sources: { id: string; name: string; count: number }[]; onChange: (sources: string[]) => void }) {
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const one = value.length === 1 ? (sources.find((s) => s.id === value[0]) ?? null) : null;
  const Icon = one ? sourceIcon(one.id) : Layers;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Sources"
          data-testid="overview-source"
          className={cn("flex h-8 w-44 shrink-0 items-center gap-2 rounded-md border px-2.5 text-sm hover:bg-muted [&_svg]:size-4 [&_svg]:shrink-0", value.length ? "border-primary/50 bg-primary/10 text-primary" : "text-foreground")}
        >
          <Icon className={value.length ? undefined : "text-muted-foreground"} />
          <span className="min-w-0 flex-1 truncate text-left">{!value.length ? "All sources" : one ? one.name : `${value.length} sources`}</span>
          <ChevronDown className="!size-3.5 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56" data-testid="overview-source-menu">
        <DropdownMenuItem onSelect={() => onChange([])}>
          <Layers /> <span className="flex-1">All sources</span>
          <Check className={cn("!text-primary", value.length && "invisible")} />
        </DropdownMenuItem>
        {sources.length > 0 && <DropdownMenuSeparator />}
        {sources.map((s) => {
          const SIcon = sourceIcon(s.id);
          const on = value.includes(s.id);
          return (
            <DropdownMenuItem
              key={s.id}
              role="menuitemcheckbox"
              aria-checked={on}
              onSelect={(e) => {
                e.preventDefault();
                toggle(s.id);
              }}
              data-testid="overview-source-item"
            >
              <span className={cn("flex size-4 shrink-0 items-center justify-center rounded-sm border", on ? "border-primary bg-primary [&_svg]:!text-primary-foreground" : "border-input")}>
                {on && <Check className="!size-3" />}
              </span>
              <SIcon /> <span className="flex-1">{s.name}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{s.count}</span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function GroupIcon({ group }: { group: Group }) {
  return group === "client" ? <FolderIcon /> : group === "source" ? <Layers /> : <List />;
}

const ROLE: Record<string, string> = { assignee: "Assigned", reviewer: "Review", author: "Mine" };

/** A pull request's "repo#50" as "#50" (the repository is in the tooltip); other keys as they are. */
const shortKey = (key: string | null) => key?.match(/^.+(#\d+)$/)?.[1] ?? key;

/** 30 → "30m", 60 → "1h", 90 → "1h 30m". */
const shortDuration = (min: number) => {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
};

/** A coloured bar like Forgor's and Jira's rows: urgent red, high yellow, medium blue; nothing for none. Keeps its place either way. */
function PriorityBar({ priority, label }: { priority: WorkRow["priority"]; label: string | null }) {
  if (!priority || priority === 4) return <span className="w-[3px]" aria-hidden />;
  return <span className="h-3.5 w-[3px] rounded-full" style={{ background: `var(--p${priority})` }} title={`Priority: ${label ?? priority}`} aria-label={`Priority: ${label ?? priority}`} data-testid="overview-priority" />;
}

/** The optional columns of the list (see `gridColumns`). */
interface Cols {
  client: boolean;
  /** A plugin's priority label (overviewPriority). */
  rank: boolean;
  status: boolean;
  estimate: boolean;
  due: boolean;
}

/** Source, priority, waiting dot, key, title, then the optional ones. */
const gridColumns = (c: Cols) => ["auto", "auto", "auto", "auto", "minmax(0,1fr)", c.rank && "auto", c.client && "auto", c.status && "auto", c.estimate && "auto", c.due && "auto"].filter(Boolean).join(" ");

function WorkRowView({ row, depth, rank, cols, today }: { row: WorkRow; depth: number; rank: PluginRank | null; cols: Cols; today: string }) {
  const Icon = sourceIcon(row.source);
  const overdue = !row.done && !!row.dueDate && row.dueDate < today;
  // "Review · Review requested" says it twice: the role only when the status doesn't already.
  const role = row.role ? ROLE[row.role] : null;
  const status = [role && !(row.status ?? "").toLowerCase().includes(role.toLowerCase()) ? role : null, row.status].filter(Boolean).join(" · ");
  // Every column the list has gets a cell in every row (empty when there's nothing), so the rows line up.
  return (
    // A div, not a button: a todo's checkbox (a button) sits inside it.
    <div
      role="button"
      tabIndex={0}
      onClick={row.open}
      onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && row.open()}
      className="col-span-full grid h-8 cursor-pointer grid-cols-subgrid items-center rounded px-2 text-left text-[13px] hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
      data-testid={depth ? "overview-subtask" : "overview-row"}
      title={row.title}
    >
      {row.complete ? (
        <span className="flex items-center justify-center">
          <Checkbox round checked={row.done} onChange={row.complete} label={`Complete ${row.title}`} />
        </span>
      ) : (
        <Tooltip content={row.sourceName}>
          <span className="flex items-center">
            <Icon className="size-4 text-muted-foreground" />
          </span>
        </Tooltip>
      )}
      <PriorityBar priority={row.priority} label={row.priorityLabel} />
      <span className={cn("size-1.5 rounded-full", row.needsMe ? "bg-primary" : "bg-transparent")}>{row.needsMe && <span className="sr-only">Waiting on you:</span>}</span>
      <span className="truncate text-xs tabular-nums text-muted-foreground" title={row.key ?? undefined}>
        {shortKey(row.key)}
      </span>
      <span className={cn("flex min-w-0 items-center gap-1.5", depth > 0 && "pl-5 text-muted-foreground")}>
        <span className={cn("min-w-0 truncate", row.done && "text-muted-foreground line-through")}>{row.title}</span>
        {row.todoSource && <TodoSourceTag source={row.todoSource} iconOnly />}
      </span>
      {cols.rank && (
        <span className="text-right text-xs">
          {rank?.label && (
            <Tooltip content={rank.tooltip ?? rank.label}>
              <span className="rounded bg-foreground/[0.06] px-1.5 py-0.5 tabular-nums text-muted-foreground" data-testid="overview-rank">
                {rank.label}
              </span>
            </Tooltip>
          )}
        </span>
      )}
      {cols.client && <span className="max-w-36 truncate text-xs">{row.clientId ? <FolderLabel folderId={row.clientId} /> : null}</span>}
      {cols.status && <span className="max-w-44 truncate text-right text-xs text-muted-foreground">{status}</span>}
      {cols.estimate && (
        <span className="text-right text-xs tabular-nums text-muted-foreground" title={row.estimateMin ? "Estimate" : undefined}>
          {row.estimateMin ? `~${shortDuration(row.estimateMin)}` : null}
        </span>
      )}
      {cols.due && <span className={cn("min-w-14 text-right text-xs tabular-nums", overdue ? "text-destructive" : "text-muted-foreground")}>{row.dueDate ? friendlyDate(row.dueDate, today) : null}</span>}
    </div>
  );
}

/** Hours per client this week (the work log), on the All view. */
function WeekPerClient({ minutes, clients, onPick }: { minutes: Map<string | null, number>; clients: Folder[]; onPick: (id: string) => void }) {
  const list = [...minutes].filter(([, m]) => m >= 1).sort((a, b) => b[1] - a[1]);
  if (!list.length) return null;
  const total = list.reduce((n, [, m]) => n + m, 0);
  return (
    <WorkCard title="This week" right={formatMinutes(total)} collapsible>
      <div data-testid="overview-week">
        {list.map(([id, m]) => (
          <button key={id ?? ""} type="button" disabled={!id || !clients.some((c) => c.id === id)} onClick={() => id && onPick(id)} className="flex w-full items-center gap-3 rounded px-2 py-1.5 text-left text-sm enabled:hover:bg-muted/50">
            <span className="w-44 min-w-0 shrink-0 truncate">
              <FolderLabel folderId={id} fallback="No folder" />
            </span>
            <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
              <span className="block h-full rounded-full bg-primary/70" style={{ width: `${(m / total) * 100}%` }} />
            </span>
            <span className="w-16 shrink-0 text-right tabular-nums text-muted-foreground">{formatMinutes(m)}</span>
          </button>
        ))}
      </div>
    </WorkCard>
  );
}

/** What you worked on for this client this week (the work log), most time first. */
function ClientWeek({ entries, folder }: { entries: Parameters<typeof topSubjects>[0]; folder: Folder }) {
  const subjects = topSubjects(entries);
  if (!subjects.length) return null;
  return (
    <WorkCard title="Worked on this week" count={subjects.length} collapsible>
      <ul data-testid="overview-worked" aria-label={`Worked on for ${basename(folder.path)}`}>
        {subjects.map((s) => (
          <li key={s.key} className="flex items-center gap-3 rounded px-2 py-1.5 text-sm hover:bg-muted/50">
            {s.ref?.startsWith("note:") ? (
              <a {...noteLinkProps(s.ref.slice(5))} className="min-w-0 flex-1 cursor-pointer truncate hover:underline">
                {s.title}
              </a>
            ) : (
              <span className="min-w-0 flex-1 truncate">{s.title}</span>
            )}
            <span className="w-16 shrink-0 text-right tabular-nums text-muted-foreground">{formatMinutes(s.minutes)}</span>
          </li>
        ))}
      </ul>
    </WorkCard>
  );
}

/** The client's notes, last edited first. */
function RecentNotes({ folderIds }: { folderIds: Set<string> }) {
  const { data: notes = [] } = useNotes();
  const recent = notes
    .filter((n) => n.folderId && folderIds.has(n.folderId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 8);
  if (!recent.length) return null;
  return (
    <Section title="Recent notes" count={recent.length} collapsible>
      <ul className="space-y-0.5 px-2 py-1" data-testid="overview-notes">
        {recent.map((n) => (
          <li key={n.id} className="flex items-center gap-3 text-sm">
            <a {...noteLinkProps(n.id)} className="min-w-0 flex-1 cursor-pointer truncate hover:underline">
              {n.title}
            </a>
            <span className="shrink-0 text-xs text-muted-foreground">{friendlyDate(n.updatedAt.slice(0, 10))}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
