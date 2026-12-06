import { useMemo, useState } from "react";
import { format } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Clock } from "lucide-react";
import { useWorkNow, listWorkLog, IDLE_AFTER } from "@/app/workLog";
import { noteLinkProps } from "@/app/noteLink";
import { PageHeader, Section } from "@/features/todos/TodosPage";
import { FolderLabel } from "@/features/folder/folderColors";
import { DatePicker } from "@/components/DateTimePickers";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { getPlugin } from "@/plugins/registry";
import { addDaysStr, todayStr } from "@/lib/dates";
import { formatMinutes, minutesOf, minutesPerFolder, workBlocks, type WorkEntry } from "@/lib/workLog";
import { cn } from "@/lib/utils";

/**
 * One day of the work log (app/workLog.ts): time per folder, the day as
 * blocks per folder with what was worked on, and work that ran by itself
 * (agents, scripts). Read-only for now.
 */
export function WorkLogPage() {
  const [day, setDay] = useState(todayStr());
  const isToday = day === todayStr();
  const { data: entries = [], isLoading } = useQuery({
    queryKey: ["work-log", day],
    queryFn: () => listWorkLog(day),
    refetchInterval: isToday ? 60_000 : false,
  });
  const blocks = useMemo(() => workBlocks(entries), [entries]);
  const perFolder = useMemo(() => minutesPerFolder(entries), [entries]);
  const background = entries.filter((e) => !e.attended);
  const total = perFolder.reduce((n, f) => n + f.minutes, 0);

  return (
    <div className="mx-auto max-w-3xl pb-16" data-testid="worklog-page">
      <PageHeader
        title="Work log"
        icon={<Clock className="size-5 text-muted-foreground" />}
        subtitle={`What you worked on in Forgor while you were at the computer (away after ${IDLE_AFTER / 60} min without input). Only on this computer.`}
      >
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
      </PageHeader>
      <div className="px-6">
        {isToday && <NowLine />}
        {!isLoading && !entries.length ? (
          <p className="px-2 py-6 text-sm text-muted-foreground" data-testid="worklog-empty">
            Nothing recorded on this day.
          </p>
        ) : (
          <>
            {perFolder.length > 0 && (
              <Section title={`Total ${formatMinutes(total)}`}>
                <div className="space-y-1 px-2 py-1" data-testid="worklog-folders">
                  {perFolder.map((f) => (
                    <div key={f.folderId ?? ""} className="flex items-center gap-3 text-sm">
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
              </Section>
            )}
            {blocks.length > 0 && (
              <Section title="Timeline" count={blocks.length}>
                <ol className="space-y-2 px-2 py-1" data-testid="worklog-blocks">
                  {blocks.map((b) => (
                    <li key={b.start} className="rounded border px-3 py-2" data-testid="worklog-block">
                      <div className="flex items-center gap-3 text-sm">
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {hm(b.start)}–{hm(b.end)}
                        </span>
                        <div className="min-w-0 flex-1 truncate font-medium">
                          <FolderLabel folderId={b.folderId} fallback="No folder" />
                        </div>
                        <span className="shrink-0 tabular-nums">{formatMinutes(b.minutes)}</span>
                      </div>
                      <ul className="mt-1 space-y-0.5">
                        {b.subjects.map((s) => (
                          <li key={s.key} className="flex items-center gap-3 text-xs text-muted-foreground">
                            <SubjectTitle title={s.title} kind={s.kind} ref_={s.ref} />
                            <span className="shrink-0 tabular-nums">{formatMinutes(s.minutes)}</span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ol>
              </Section>
            )}
            {background.length > 0 && (
              <Section title="Ran by itself" count={background.length} collapsible>
                <p className="px-2 pb-1 text-xs text-muted-foreground">Agents and scripts that worked while you did something else. Not counted in the total.</p>
                <ul className="space-y-0.5 px-2 py-1" data-testid="worklog-background">
                  {background.map((e) => (
                    <li key={e.id} className="flex items-center gap-3 text-sm">
                      <span className="w-24 shrink-0 tabular-nums text-muted-foreground">
                        {hm(e.start)}–{hm(e.end)}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{e.title}</span>
                      <span className="hidden w-32 shrink-0 truncate text-xs text-muted-foreground sm:block">{sourceName(e)}</span>
                      <span className="w-14 shrink-0 text-right tabular-nums text-muted-foreground">{formatMinutes(minutesOf(e))}</span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** What's being logged right now. */
function NowLine() {
  const { subject, since } = useWorkNow();
  return (
    <div className="mb-4 flex items-center gap-2 rounded border bg-muted/40 px-3 py-2 text-sm" data-testid="worklog-now">
      <span className={cn("size-2 shrink-0 rounded-full", subject ? "bg-emerald-500" : "bg-muted-foreground/40")} />
      {subject ? (
        <>
          <span className="shrink-0 text-muted-foreground">Now:</span>
          <span className="min-w-0 flex-1 truncate">{subject.title}</span>
          {since && <span className="shrink-0 tabular-nums text-muted-foreground">since {hm(new Date(since).toISOString())}</span>}
        </>
      ) : (
        <span className="text-muted-foreground">Not recording: you're away, in another app, or looking at this page (that doesn't count as work).</span>
      )}
    </div>
  );
}

function SubjectTitle({ title, kind, ref_ }: { title: string; kind: string; ref_: string | null }) {
  const label = kind === "meeting" ? `Meeting · ${title}` : title;
  if (ref_?.startsWith("note:"))
    return (
      <a {...noteLinkProps(ref_.slice(5))} className="min-w-0 flex-1 cursor-pointer truncate hover:text-foreground hover:underline">
        {label}
      </a>
    );
  return (
    <Tooltip content={label}>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </Tooltip>
  );
}

const hm = (iso: string) => format(new Date(iso), "HH:mm");

const sourceName = (e: WorkEntry) => (e.source === "forgor" ? "Forgor" : (getPlugin(e.source)?.name ?? e.source));
