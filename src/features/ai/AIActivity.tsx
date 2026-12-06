import { useEffect, useState } from "react";
import { useNavCompact } from "@/components/NavItem";
import { ArrowDown, ArrowUp, CircleAlert, Loader2, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useResizableWidth } from "@/components/ResizeHandle";
import { cn } from "@/lib/utils";
import { useUI } from "@/app/store";
import { moveTask, useAITasks, type AITask } from "@/app/aiTasks";

/**
 * Sidebar, above Settings and the bell: shown while the local AI models are
 * busy (or an agent needs you). A spinner with what's running; a click shows
 * the whole list in the right-hand panel (ActivityPanel).
 */
export function AIActivity() {
  const tasks = useAITasks((s) => s.tasks);
  const open = useUI((s) => s.listPanel === "activity");
  const compact = useNavCompact();
  if (!tasks.length) return null;
  const first = tasks.find((t) => t.state === "running") ?? tasks[0];
  // Something waiting for the user (an agent's question) comes first.
  const needsYou = tasks.find((t) => t.attention);
  const icon = needsYou ? <CircleAlert className="size-4 shrink-0 text-amber-500" /> : <Loader2 className="size-4 shrink-0 animate-spin text-primary" />;

  if (compact) {
    return (
      <Tooltip content={`${(needsYou ?? first).label}${tasks.length > 1 ? ` (+${tasks.length - 1})` : ""}`} side="right">
        <button
          onClick={() => useUI.getState().toggleListPanel("activity")}
          className={cn("flex size-9 items-center justify-center rounded-md hover:bg-foreground/[0.04]", open && "bg-foreground/[0.07]")}
          aria-pressed={open}
          data-testid="ai-activity"
          aria-label="AI activity"
        >
          {icon}
        </button>
      </Tooltip>
    );
  }

  return (
    <button
      onClick={() => useUI.getState().toggleListPanel("activity")}
      className={cn("mb-1 flex h-7 w-full items-center gap-2 rounded-md px-2 text-[13px] font-medium text-foreground/80 hover:bg-foreground/[0.04]", open && "bg-foreground/[0.07] text-foreground")}
      aria-pressed={open}
      data-testid="ai-activity"
      aria-label="AI activity"
    >
      {icon}
      <span className="min-w-0 flex-1 truncate text-left">{(needsYou ?? first).label}</span>
      {tasks.length > 1 && (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums" data-testid="ai-activity-more">
          +{tasks.length - 1}
        </span>
      )}
    </button>
  );
}

/**
 * The right-hand panel's list of everything running and waiting
 * (app/aiTasks.ts): stop a task, move a waiting one up or down, click one that
 * can be opened (a T3 agent's thread). The language model does one thing at a
 * time, first come first served. Stays open when the list empties.
 */
export function ActivityPanel() {
  const { width, handle } = useResizableWidth("panelWidth", { min: 300, max: 720, edge: "left" });
  const tasks = useAITasks((s) => s.tasks);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const running = tasks.filter((t) => t.state === "running");
  const waiting = tasks.filter((t) => t.state === "waiting");
  // Agents waiting for an answer first.
  const ordered = [...tasks.filter((t) => t.attention), ...tasks.filter((t) => !t.attention)];

  return (
    <aside className="panel-card relative flex shrink-0 flex-col" style={{ width }} data-testid="ai-activity-panel">
      {handle}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b pl-4 pr-2">
        <span className="text-sm font-medium">AI activity</span>
        {tasks.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {running.length} running{waiting.length ? `, ${waiting.length} waiting` : ""}
          </span>
        )}
        <Button className="ml-auto" size="icon" variant="ghost" onClick={() => useUI.getState().closePanel()} aria-label="Close">
          <X />
        </Button>
      </div>
      <div className="flex-1 overflow-y-auto">
        {tasks.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">Nothing running.</p>
        ) : (
          <ul className="py-1">
            {ordered.map((t) => (
              <TaskRow key={t.id} task={t} place={waiting.indexOf(t)} waitingCount={waiting.length} onOpen={t.open} />
            ))}
          </ul>
        )}
        {tasks.some((t) => t.turn) && <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">The language model does one thing at a time, in this order.</p>}
      </div>
    </aside>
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
    <li className={cn("group flex items-center gap-2 px-4 py-2", onOpen && "cursor-pointer hover:bg-muted")} data-testid="ai-task" data-state={task.state} onClick={onOpen}>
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
