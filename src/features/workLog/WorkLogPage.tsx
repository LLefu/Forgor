import { useMemo, useState, type ReactNode } from "react";
import { useFold } from "@/app/folds";
import { format } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import { AppWindow, ChevronDown, ChevronLeft, ChevronRight, FileText, Mic } from "lucide-react";
import { listWorkLog, IDLE_AFTER } from "@/app/workLog";
import { noteLinkProps } from "@/app/noteLink";
import { FolderLabel } from "@/features/folder/folderColors";
import { DatePicker } from "@/components/DateTimePickers";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { getPlugin } from "@/plugins/registry";
import { pluginIcon } from "@/plugins/host";
import { PAGE_TABS } from "@/app/TabBar";
import type { PageKind } from "@/app/store";
import { addDaysStr, todayStr } from "@/lib/dates";
import { formatMinutes, minutesPerFolder, totalsBySubject, type WorkTotal } from "@/lib/workLog";
import { cn } from "@/lib/utils";

/**
 * One day of the work log (app/workLog.ts), on the Overview (its "Work log"
 * switch; a page of its own until 2.0): time per folder, then one line per
 * thing worked on with its total for the day, and the same for what ran by
 * itself (agents, scripts). `folderIds`: only these folders (a client picked
 * on the Overview); null = everything. Read-only.
 */
export function WorkLogDay({ folderIds, running, after }: { folderIds: Set<string> | "none" | null; /** What runs right now (shown under the Now line). */ running?: ReactNode; /** Below the day (the week). */ after?: ReactNode }) {
  const [day, setDay] = useState(todayStr());
  const isToday = day === todayStr();
  const { data: all = [], isLoading } = useQuery({
    queryKey: ["work-log", day],
    queryFn: () => listWorkLog(day),
    refetchInterval: isToday ? 60_000 : false,
  });
  const entries = useMemo(() => (folderIds === "none" ? all.filter((e) => !e.folderId) : folderIds ? all.filter((e) => e.folderId && folderIds.has(e.folderId)) : all), [all, folderIds]);
  const perFolder = useMemo(() => minutesPerFolder(entries), [entries]);
  const worked = useMemo(() => totalsBySubject(entries, true), [entries]);
  const ran = useMemo(() => totalsBySubject(entries, false), [entries]);
  const total = perFolder.reduce((n, f) => n + f.minutes, 0);

  return (
    <div data-testid="worklog-page">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button size="icon-sm" variant="ghost" onClick={() => setDay(addDaysStr(day, -1))} aria-label="Previous day" data-testid="worklog-prev">
            <ChevronLeft />
          </Button>
          <DatePicker value={day} onChange={(d) => d && setDay(d)} allowClear={false} testId="worklog-day" format={(d) => format(new Date(`${d}T12:00:00`), "EEE d MMM")} />
          <Button size="icon-sm" variant="ghost" onClick={() => setDay(addDaysStr(day, 1))} disabled={isToday} aria-label="Next day" data-testid="worklog-next">
            <ChevronRight />
          </Button>
          {!isToday && (
            <Button size="sm" variant="outline" onClick={() => setDay(todayStr())}>
              Today
            </Button>
          )}
        </div>
        <p className="ml-auto text-xs text-muted-foreground">
          While you're at the computer (away after {IDLE_AFTER / 60} min without input). Only on this computer.
        </p>
      </div>
      {running}
      {!isLoading && !entries.length ? (
        <p className="px-2 py-6 text-sm text-muted-foreground" data-testid="worklog-empty">
          {folderIds ? "Nothing recorded for this client on this day." : "Nothing recorded on this day."}
        </p>
      ) : (
        <>
          {perFolder.length > 0 && (
            <WorkCard title={isToday ? "Today" : format(new Date(`${day}T12:00:00`), "EEEE d MMMM")} right={formatMinutes(total)}>
              <div data-testid="worklog-folders">
                {perFolder.map((f) => (
                  <div key={f.folderId ?? ""} className="flex items-center gap-3 px-2 py-1.5 text-sm">
                    <div className="w-44 min-w-0 shrink-0 truncate">
                      <FolderLabel folderId={f.folderId} fallback="No folder" />
                    </div>
                    <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary/70" style={{ width: `${total ? (f.minutes / total) * 100 : 0}%` }} />
                    </div>
                    <span className="w-16 shrink-0 text-right tabular-nums text-muted-foreground">{formatMinutes(f.minutes)}</span>
                  </div>
                ))}
              </div>
            </WorkCard>
          )}
          {worked.length > 0 && (
            <WorkCard title="Worked on" count={worked.length}>
              <TotalsList totals={worked} testId="worklog-subjects" />
            </WorkCard>
          )}
          {ran.length > 0 && (
            <WorkCard title="Ran by itself" count={ran.length} note="Agents and scripts that worked while you did something else. Not counted in your time." collapsible>
              <TotalsList totals={ran} showSource testId="worklog-background" />
            </WorkCard>
          )}
        </>
      )}
      {after}
    </div>
  );
}

/** A block of the work log: a card with a heading, so the parts read apart. */
export function WorkCard({
  title,
  count,
  right,
  note,
  collapsible,
  foldId,
  children,
}: {
  title: ReactNode;
  count?: number;
  /** On the right of the heading (a total). */
  right?: ReactNode;
  /** A line under the heading. */
  note?: string;
  collapsible?: boolean;
  /** Where its folding is kept (2.1.1, app/folds.ts); defaults to the title when that's text. */
  foldId?: string;
  children: ReactNode;
}) {
  const [folded, setFolded] = useFold("work-card", foldId ?? (typeof title === "string" ? title : ""));
  const open = !collapsible || !folded;
  const setOpen = (o: boolean) => setFolded(!o);
  return (
    <section className="mb-4 overflow-hidden rounded-lg border bg-muted/20">
      <button
        type="button"
        disabled={!collapsible}
        onClick={() => setOpen(!open)}
        className={cn("flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm font-semibold", collapsible && "hover:bg-muted/40")}
      >
        {collapsible && <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", !open && "-rotate-90")} />}
        {title}
        {count !== undefined && <span className="font-normal text-muted-foreground tabular-nums">{count}</span>}
        {right !== undefined && <span className="ml-auto font-medium tabular-nums">{right}</span>}
      </button>
      {open && (
        <div className="border-t px-2 py-2">
          {note && <p className="px-2 pb-1.5 text-xs text-muted-foreground">{note}</p>}
          {children}
        </div>
      )}
    </section>
  );
}

/** One line per thing: what it was, its folder (or where it came from), how often, and its total. */
function TotalsList({ totals, showSource, testId }: { totals: WorkTotal[]; showSource?: boolean; testId: string }) {
  return (
    <ul data-testid={testId}>
      {totals.map((t) => (
        <li key={t.key} className="flex items-center gap-3 rounded px-2 py-1.5 text-sm hover:bg-muted/50" data-testid="worklog-total">
          <SubjectIcon source={t.source} kind={t.kind} ref_={t.ref} />
          <SubjectTitle title={t.title} kind={t.kind} ref_={t.ref} />
          <span className="hidden w-40 shrink-0 truncate text-xs text-muted-foreground sm:block">
            {t.folderId ? <FolderLabel folderId={t.folderId} /> : showSource ? sourceName(t.source) : "No folder"}
          </span>
          <span className="w-14 shrink-0 text-right text-xs tabular-nums text-muted-foreground" title={showSource ? "Runs" : "Times you came back to it"}>
            {t.count > 1 ? `${t.count}×` : ""}
          </span>
          <span className="w-14 shrink-0 text-right tabular-nums">{formatMinutes(t.minutes)}</span>
        </li>
      ))}
    </ul>
  );
}

/** What a line is, at a glance: the plugin's icon, a note, or the app page's own icon. */
function SubjectIcon({ source, kind, ref_ }: { source: string; kind: string; ref_: string | null }) {
  let Icon: React.ComponentType<{ className?: string }>;
  if (source === "forgor") Icon = kind === "note" ? FileText : kind === "meeting" ? Mic : (ref_?.startsWith("page:") && PAGE_TABS[ref_.slice(5) as PageKind]?.icon) || AppWindow;
  else Icon = pluginIcon(source);
  return <Icon className="size-4 shrink-0 text-muted-foreground" />;
}

function SubjectTitle({ title, kind, ref_ }: { title: string; kind: string; ref_: string | null }) {
  const label = kind === "meeting" ? `Meeting · ${title}` : title;
  if (ref_?.startsWith("note:"))
    return (
      <a {...noteLinkProps(ref_.slice(5))} className="min-w-0 flex-1 cursor-pointer truncate hover:underline">
        {label}
      </a>
    );
  return (
    <Tooltip content={label}>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </Tooltip>
  );
}

const sourceName = (source: string) => (source === "forgor" ? "Forgor" : (getPlugin(source)?.name ?? source));
