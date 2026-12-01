import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, CircleAlert, Loader2, Square } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { moveTask, useAITasks, type AITask } from "@/app/aiTasks";

/**
 * Sidebar, above Settings and the bell: shown while the local AI models are
 * busy. A spinner with what's running; clicking it lists everything running
 * and waiting (app/aiTasks.ts), to stop a task or move a waiting one up or
 * down. The language model does one thing at a time, first come first served.
 */
export function AIActivity() {
  const tasks = useAITasks((s) => s.tasks);
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);

  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [open]);

  useEffect(() => {
    if (!tasks.length) setOpen(false);
  }, [tasks.length]);

  if (!tasks.length) return null;
  const running = tasks.filter((t) => t.state === "running");
  const waiting = tasks.filter((t) => t.state === "waiting");
  const first = running[0] ?? waiting[0];
  // Something waiting for the user (an agent's question) comes first.
  const needsYou = tasks.find((t) => t.attention);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className={cn("mb-1 flex h-7 w-full items-center gap-2 rounded px-2 text-[13px] text-foreground/85 hover:bg-muted", open && "bg-muted")}
          data-testid="ai-activity"
          aria-label="AI activity"
        >
          {needsYou ? <CircleAlert className="size-4 shrink-0 text-amber-500" /> : <Loader2 className="size-4 shrink-0 animate-spin text-primary" />}
          <span className="min-w-0 flex-1 truncate text-left">{(needsYou ?? first).label}</span>
          {tasks.length > 1 && (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums" data-testid="ai-activity-more">
              +{tasks.length - 1}
            </span>
          )}
        </button>
      </PopoverTrigger>
      {/* As wide as the sidebar: wider, it would reach over the Code page's webview, which then has to hide (it draws on top). */}
      <PopoverContent side="top" align="start" className="w-[var(--radix-popover-trigger-width)] p-0" data-testid="ai-activity-menu">
        <div className="flex h-9 items-center border-b px-3">
          <span className="text-[13px] font-medium">AI activity</span>
          <span className="ml-auto text-xs text-muted-foreground">
            {running.length} running{waiting.length ? `, ${waiting.length} waiting` : ""}
          </span>
        </div>
        <ul className="max-h-80 overflow-y-auto py-1">
          {tasks.map((t) => (
            <TaskRow key={t.id} task={t} place={waiting.indexOf(t)} waitingCount={waiting.length} onOpen={t.open && (() => (setOpen(false), t.open?.()))} />
          ))}
        </ul>
        {tasks.some((t) => t.turn) && <p className="border-t px-3 py-2 text-[11px] text-muted-foreground">The language model does one thing at a time, in this order.</p>}
      </PopoverContent>
    </Popover>
  );
}

function TaskRow({ task, place, waitingCount, onOpen }: { task: AITask; place: number; waitingCount: number; onOpen?: () => void }) {
  const seconds = task.startedAt ? Math.max(0, Math.round((Date.now() - task.startedAt) / 1000)) : 0;
  const elapsed = seconds >= 3600 ? `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min` : seconds >= 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${seconds} s`;
  const status = task.attention ? "needs you" : task.state === "running" ? elapsed : `waiting, #${place + 1}`;
  const icon = task.attention ? (
    <CircleAlert className="size-3.5 shrink-0 text-amber-500" />
  ) : task.state === "running" ? (
    <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
  ) : (
    <span className="size-3.5 shrink-0" />
  );
  return (
    <li className={cn("group flex items-center gap-2 px-3 py-1.5", onOpen && "cursor-pointer hover:bg-muted")} data-testid="ai-task" data-state={task.state} onClick={onOpen}>
      {icon}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px]" title={task.label}>
          {task.label}
        </div>
        <div className="truncate text-[11px] text-muted-foreground">
          {task.source} · {status}
        </div>
      </div>
      {task.state === "waiting" && (
        <>
          <IconButton label="Move up" disabled={place === 0} onClick={() => moveTask(task.id, -1)} testId="ai-task-up">
            <ArrowUp className="size-3.5" />
          </IconButton>
          <IconButton label="Move down" disabled={place === waitingCount - 1} onClick={() => moveTask(task.id, 1)} testId="ai-task-down">
            <ArrowDown className="size-3.5" />
          </IconButton>
        </>
      )}
      {task.stop && (
        <IconButton label="Stop" onClick={task.stop} testId="ai-task-stop">
          <Square className="size-3 fill-current" />
        </IconButton>
      )}
    </li>
  );
}

function IconButton({ label, onClick, disabled, testId, children }: { label: string; onClick: () => void; disabled?: boolean; testId: string; children: React.ReactNode }) {
  return (
    <Tooltip content={label}>
      <button
        className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        data-testid={testId}
      >
        {children}
      </button>
    </Tooltip>
  );
}
