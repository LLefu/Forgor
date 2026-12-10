import { useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { refreshAll } from "@/app/refresh";
import { queryClient } from "@/app/queries";
import { segmentedItem, segmentedTrack } from "@/features/themes/Segmented";
import { useFolders, useTodos } from "@/app/queries";
import { useUI } from "@/app/store";
import { groupTasks, TASK_SORTS, type TaskSort } from "@/lib/taskSort";
import { isOpen, todayStr } from "@/lib/dates";
import { PageHeader, Section } from "./TodosPage";
import { TodoRow } from "./TodoRow";
import { InlineAdd } from "./InlineAdd";
import { FolderLabel } from "@/features/folder/folderColors";
import { cn } from "@/lib/utils";

/** Every todo in one place, with basic sorting (replaces the old Upcoming view). */
export function AllTasks() {
  const { data: todos = [] } = useTodos();
  const { data: folders = [] } = useFolders();
  const sort = useUI((s) => s.settings.allTasksSort);
  const showDone = useUI((s) => s.settings.allTasksShowDone);
  const update = useUI((s) => s.updateSetting);
  const today = todayStr();

  const visible = useMemo(() => todos.filter((t) => isOpen(t) || (showDone && t.status === "done")), [todos, showDone]);
  const groups = useMemo(() => groupTasks(visible, sort, folders, today), [visible, sort, folders, today]);
  const count = visible.filter((t) => !t.parentId).length;
  const [refreshing, setRefreshing] = useState(false);
  // Plugins that make todos (Slack's saved messages, Gmail's starred mail) check now instead of on their timer.
  const refresh = () => {
    setRefreshing(true);
    void refreshAll()
      .then(() => queryClient.invalidateQueries({ queryKey: ["todos"] }))
      .finally(() => setRefreshing(false));
  };

  return (
    <div className="mx-auto max-w-3xl pb-16">
      <PageHeader title="Todos" subtitle={`${count} ${count === 1 ? "todo" : "todos"}`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm" data-testid="all-tasks-controls">
          <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground">
            <input type="checkbox" checked={showDone} onChange={(e) => update("allTasksShowDone", e.target.checked)} />
            Show completed
          </label>
          <div className={cn(segmentedTrack, "flex-wrap")} role="radiogroup" aria-label="Sort by">
            {TASK_SORTS.map((s) => (
              <button
                key={s.value}
                role="radio"
                aria-checked={sort === s.value}
                onClick={() => update("allTasksSort", s.value as TaskSort)}
                className={segmentedItem(sort === s.value, "whitespace-nowrap")}
              >
                {s.label}
              </button>
            ))}
          </div>
          <Button size="icon" variant="ghost" onClick={refresh} disabled={refreshing} aria-label="Refresh" data-testid="todos-refresh" data-page-refresh>
            <RefreshCw className={refreshing ? "animate-spin" : undefined} />
          </Button>
        </div>
      </PageHeader>
      <div className="px-6">
        <InlineAdd defaults={{}} />
        {groups.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted-foreground">No todos. Enjoy the quiet.</p>}
        {groups.map((g) =>
          g.title === null ? (
            <div key={g.key} className="mt-2">
              {g.todos.map((t) => (
                <TodoRow key={t.id} todo={t} drag />
              ))}
            </div>
          ) : (
            <Section
              key={g.key}
              title={sort === "folder" && g.folderId !== undefined ? "" : g.title}
              heading={sort === "folder" ? <FolderLabel folderId={g.folderId ?? null} fallback={g.title} className="text-xs font-semibold" /> : undefined}
              count={g.todos.length}
              tone={g.tone}
              collapsible
            >
              {g.todos.map((t) => (
                <TodoRow key={t.id} todo={t} showFolder={sort !== "folder"} drag />
              ))}
            </Section>
          ),
        )}
      </div>
    </div>
  );
}
