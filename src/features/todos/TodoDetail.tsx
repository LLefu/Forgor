import { useEffect, useState } from "react";
import {
  X,
  Trash2,
  Calendar,
  Clock,
  Flag,
  CircleDot,
  Folder,
  Timer,
  FileText,
  Link2,
  Unlink,
  Plus,
  ArrowLeft,
  ListTree,
  PlayCircle,
} from "lucide-react";
import { useUI } from "@/app/store";
import { useNotesForTodo, useSubtasks, useTodo, useTodos } from "@/app/queries";
import * as todos from "@/data/todos";
import type { Priority, Todo, TodoStatus } from "@/data/types";
import { PRIORITY_LABELS, STATUS_LABELS } from "@/data/types";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { LinkTextarea } from "@/components/LinkText";
import { Select } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { NotePicker } from "@/components/Pickers";
import { DatePicker, TimePicker } from "@/components/DateTimePickers";
import { FolderSelect } from "@/features/folder/folderColors";
import { RecurrencePicker } from "./RecurrencePicker";
import { PRIORITY_COLOR } from "./TodoRow";
import { formatEstimate, friendlyDate, todayStr } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { confirmDialog } from "@/components/ConfirmDialog";
import { useResizableWidth } from "@/components/ResizeHandle";
import { noteLinkProps } from "@/app/noteLink";
import { PluginTodoSections, TodoSourceTag } from "@/plugins/views";
import { openLink } from "@/app/links";
import { OpenLinksButton } from "./OpenLinks";
import { moveTodo } from "./subtaskDrag";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command } from "cmdk";

export function TodoDetail() {
  const id = useUI((s) => s.selectedTodoId);
  const openTodo = useUI((s) => s.openTodo);
  const { data: todo, isFetched } = useTodo(id);

  useEffect(() => {
    if (isFetched && id && !todo) openTodo(null); // deleted elsewhere
  }, [isFetched, id, todo, openTodo]);

  const { width, handle } = useResizableWidth("panelWidth", { min: 300, max: 720, edge: "left" });
  if (!id || !todo) return null;
  return (
    <aside className="panel-card relative flex shrink-0 flex-col" style={{ width }} data-testid="todo-detail">
      {handle}
      <DetailBody key={todo.id} todo={todo} />
    </aside>
  );
}

function DetailBody({ todo }: { todo: Todo }) {
  const openTodo = useUI((s) => s.openTodo);
  const [title, setTitle] = useState(todo.title);
  const [description, setDescription] = useState(todo.description);
  useEffect(() => setTitle(todo.title), [todo.title]);
  useEffect(() => setDescription(todo.description), [todo.description]);

  const update = (patch: todos.TodoPatch) => todos.updateTodo(todo.id, patch);
  const done = todo.status === "done";

  return (
    <>
      <div className="flex h-11 items-center justify-between border-b px-3">
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          {todo.parentId ? (
            <button className="flex items-center gap-1 hover:text-foreground" onClick={() => openTodo(todo.parentId)}>
              <ArrowLeft className="size-3.5" /> Parent todo
            </button>
          ) : (
            <span>Todo</span>
          )}
        </div>
        <div className="flex items-center">
          <Tooltip content="Delete">
            <Button
              size="icon"
              variant="ghost"
              onClick={async () => {
                const ok = await confirmDialog({
                  title: "Delete todo?",
                  message: `"${todo.title}"${todo.subtaskCount ? " and its subtasks" : ""} will be moved to the trash. You can restore it from Trash.`,
                  confirmLabel: "Delete",
                  destructive: true,
                });
                if (!ok) return;
                await todos.deleteTodo(todo.id);
                openTodo(null);
              }}
              aria-label="Delete todo"
            >
              <Trash2 />
            </Button>
          </Tooltip>
          <Button size="icon" variant="ghost" onClick={() => openTodo(null)} aria-label="Close">
            <X />
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-8 pt-4">
        <div className="flex items-start gap-3">
          <Checkbox round checked={done} color={PRIORITY_COLOR[todo.priority]} onChange={(v) => todos.setDone(todo.id, v)} className="mt-1.5" label="Complete" />
          <textarea
            value={title}
            rows={1}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => title.trim() && title !== todo.title && update({ title: title.trim() })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
            className={cn("field-sizing-content w-full resize-none bg-transparent text-lg font-semibold leading-snug outline-none", done && "text-muted-foreground line-through")}
            aria-label="Title"
            data-testid="detail-title"
          />
        </div>

        <div className="mt-4 grid grid-cols-[110px_1fr] items-center gap-y-0.5 text-[13px]">
          <Prop icon={CircleDot} label="Status">
            <Select<TodoStatus>
              value={todo.status}
              onChange={(v) => update({ status: v })}
              options={(Object.keys(STATUS_LABELS) as TodoStatus[]).map((s) => ({ value: s, label: STATUS_LABELS[s] }))}
              className="h-7 border-transparent hover:border-input"
              aria-label="Status"
            />
          </Prop>
          <Prop icon={Flag} label="Priority">
            <Select<string>
              value={String(todo.priority)}
              onChange={(v) => update({ priority: Number(v) as Priority })}
              options={([1, 2, 3, 4] as Priority[]).map((p) => ({ value: String(p), label: PRIORITY_LABELS[p] }))}
              className="h-7 border-transparent hover:border-input"
              aria-label="Priority"
            />
          </Prop>
          <Prop icon={Calendar} label="Due">
            <DatePicker value={todo.dueDate} onChange={(v) => update({ dueDate: v })} testId="due-date" aria-label="Due date" />
            {todo.dueDate && <TimePicker value={todo.dueTime} onChange={(v) => update({ dueTime: v })} testId="due-time" />}
          </Prop>
          <Prop icon={PlayCircle} label="Start">
            <DatePicker value={todo.startDate} onChange={(v) => update({ startDate: v })} placeholder="No start date" testId="start-date" aria-label="Start date" />
          </Prop>
          <Prop icon={Clock} label="Repeat">
            <RecurrencePicker
              rrule={todo.rrule}
              fromCompletion={todo.recurFromCompletion}
              anchor={todo.dueDate}
              onChange={(rrule, fromCompletion) =>
                update({ rrule, recurFromCompletion: fromCompletion, ...(rrule && !todo.dueDate ? { dueDate: todayStr() } : {}) })
              }
            />
          </Prop>
          <Prop icon={Timer} label="Estimate">
            <Select<string>
              value={String(todo.estimateMin ?? "")}
              onChange={(v) => update({ estimateMin: v ? Number(v) : null })}
              options={[
                { value: "", label: "None" },
                ...[15, 30, 45, 60, 90, 120, 180, 240, 480].map((m) => ({ value: String(m), label: formatEstimate(m) })),
                ...(todo.estimateMin && ![15, 30, 45, 60, 90, 120, 180, 240, 480].includes(todo.estimateMin)
                  ? [{ value: String(todo.estimateMin), label: formatEstimate(todo.estimateMin) }]
                  : []),
              ]}
              className="h-7 border-transparent hover:border-input"
              aria-label="Estimate"
            />
          </Prop>
          <Prop icon={ListTree} label="Parent">
            <ParentControl todo={todo} />
          </Prop>
          <Prop icon={Folder} label="Folder">
            <FolderSelect value={todo.folderId} onChange={(id) => update({ folderId: id })} testId="detail-folder" />
          </Prop>
          {todo.source && (
            <Prop icon={Link2} label="From">
              <span className="flex min-w-0 items-center gap-2 px-2" data-testid="detail-source">
                <TodoSourceTag source={todo.source} />
                {todo.source.url && (
                  <button className="text-xs text-primary hover:underline" onClick={() => void openLink(todo.source!.url!)} data-testid="detail-source-open">
                    Open
                  </button>
                )}
              </span>
            </Prop>
          )}
        </div>

        <OpenLinksButton todo={{ title, description, source: todo.source }} label className="mb-2 h-7 px-2" />

        <LinkTextarea
          value={description}
          onChange={setDescription}
          onCommit={() => description !== todo.description && update({ description })}
          placeholder="Add a description…"
          className="field-sizing-content mt-4 min-h-20 w-full resize-none rounded border border-transparent bg-muted/40 px-3 py-2 text-sm outline-none placeholder:text-muted-foreground hover:bg-muted/70 focus-visible:border-ring focus-visible:bg-transparent focus-visible:ring-2 focus-visible:ring-ring/50"
          aria-label="Description"
          testId="detail-description"
        />

        <PluginTodoSections todo={todo} />
        {!todo.parentId && <Subtasks todo={todo} />}
        <LinkedNotes todo={todo} />

        <p className="mt-8 text-[11px] text-muted-foreground">
          Created {format(new Date(todo.createdAt), "d MMM yyyy HH:mm")}
          {todo.completedAt && ` · Completed ${format(new Date(todo.completedAt), "d MMM yyyy HH:mm")}`}
        </p>
      </div>
    </>
  );
}

/** A subtask: its parent and "Make standalone todo"; a todo: "Make subtask of…" (open top-level todos). */
function ParentControl({ todo }: { todo: Todo }) {
  const openTodo = useUI((s) => s.openTodo);
  const { data: all = [] } = useTodos();
  const [open, setOpen] = useState(false);
  const parent = todo.parentId ? all.find((t) => t.id === todo.parentId) : null;
  if (todo.parentId) {
    return (
      <span className="flex min-w-0 items-center gap-2 px-2">
        <button className="min-w-0 truncate text-left hover:underline" onClick={() => openTodo(todo.parentId)} data-testid="detail-parent">
          {parent?.title ?? "Parent todo"}
        </button>
        <button className="shrink-0 text-xs text-primary hover:underline" onClick={() => void moveTodo(todo, null)} data-testid="make-standalone">
          Make standalone todo
        </button>
      </span>
    );
  }
  const trigger = (
    <button
      className="px-2 text-xs text-primary hover:underline disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline"
      disabled={todo.subtaskCount > 0}
      data-testid="make-subtask"
    >
      Make subtask of…
    </button>
  );
  if (todo.subtaskCount > 0) {
    return (
      <Tooltip content="It has subtasks of its own: subtasks are one level deep.">
        <span>{trigger}</span>
      </Tooltip>
    );
  }
  const options = all.filter((t) => t.id !== todo.id && !t.parentId && !t.deletedAt && t.status !== "done");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent className="w-80 p-0" data-testid="parent-picker">
        <Command>
          <Command.Input autoFocus placeholder="Search todos…" className="h-9 w-full border-b bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground" />
          <Command.List className="max-h-72 overflow-y-auto p-1">
            <Command.Empty className="px-2 py-3 text-center text-xs text-muted-foreground">No open todos found</Command.Empty>
            {options.map((t) => (
              <Command.Item
                key={t.id}
                value={`${t.title} ${t.id}`}
                onSelect={() => {
                  setOpen(false);
                  void moveTodo(todo, t.id, t.title);
                }}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] data-[selected=true]:bg-muted"
                data-testid="parent-option"
              >
                <span className="truncate">{t.title}</span>
                {t.subtaskCount > 0 && (
                  <span className="ml-auto flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                    <ListTree className="size-3" /> {t.subtaskCount}
                  </span>
                )}
              </Command.Item>
            ))}
          </Command.List>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function Prop({ icon: Icon, label, children }: { icon: React.ComponentType<{ className?: string }>; label: string; children: React.ReactNode }) {
  return (
    <>
      <div className="flex h-8 items-center gap-2 text-muted-foreground">
        <Icon className="size-3.5" /> {label}
      </div>
      <div className="flex min-w-0 items-center">{children}</div>
    </>
  );
}

function SubHeader({ icon: Icon, title, extra }: { icon: React.ComponentType<{ className?: string }>; title: string; extra?: React.ReactNode }) {
  return (
    <div className="mb-1 mt-6 flex items-center gap-2 text-xs font-semibold text-foreground/80">
      <Icon className="size-3.5 text-muted-foreground" /> {title}
      <span className="ml-auto font-normal">{extra}</span>
    </div>
  );
}

function AddLine({ placeholder, onAdd, testId }: { placeholder: string; onAdd: (text: string) => Promise<unknown>; testId?: string }) {
  const [text, setText] = useState("");
  return (
    <div className="flex items-center gap-2 px-1 py-1">
      <Plus className="size-3.5 text-muted-foreground" />
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={async (e) => {
          if (e.key === "Enter" && text.trim()) {
            await onAdd(text.trim());
            setText("");
          }
        }}
        placeholder={placeholder}
        className="h-6 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
        data-testid={testId}
      />
    </div>
  );
}

function Subtasks({ todo }: { todo: Todo }) {
  const { data: subtasks = [] } = useSubtasks(todo.id);
  const openTodo = useUI((s) => s.openTodo);
  return (
    <div>
      <SubHeader icon={ListTree} title="Subtasks" extra={subtasks.length ? `${subtasks.filter((s) => s.status === "done").length}/${subtasks.length}` : null} />
      {subtasks.map((s) => (
        <div key={s.id} className="group flex items-start gap-2 rounded px-1 py-1 hover:bg-muted/70">
          <Checkbox round checked={s.status === "done"} color={PRIORITY_COLOR[s.priority]} onChange={(v) => todos.setDone(s.id, v)} className="mt-0.5" />
          <button className={cn("min-w-0 flex-1 whitespace-normal break-words text-left text-[13px] leading-5", s.status === "done" && "text-muted-foreground line-through")} onClick={() => openTodo(s.id)}>
            {s.title}
          </button>
          {s.dueDate && <span className="shrink-0 pt-0.5 text-xs text-muted-foreground">{friendlyDate(s.dueDate)}</span>}
        </div>
      ))}
      <AddLine placeholder="Add subtask" onAdd={(t) => todos.createTodo({ title: t, parentId: todo.id, folderId: todo.folderId })} testId="add-subtask" />
    </div>
  );
}

function LinkedNotes({ todo }: { todo: Todo }) {
  const { data: linked = [] } = useNotesForTodo(todo.id);
  return (
    <div>
      <SubHeader
        icon={FileText}
        title="Linked notes"
        extra={
          <NotePicker
            exclude={linked.map((n) => n.id)}
            onPick={(noteId) => todos.linkNote(todo.id, noteId)}
            trigger={
              <button className="flex items-center gap-1 text-muted-foreground hover:text-primary" data-testid="link-note">
                <Link2 className="size-3.5" /> Link note
              </button>
            }
          />
        }
      />
      {linked.length === 0 && <p className="px-1 py-1 text-xs text-muted-foreground">No notes linked yet.</p>}
      {linked.map((n) => (
        <div key={n.id} className="group flex items-center gap-2 rounded px-1 py-1 hover:bg-muted/70">
          <FileText className="size-3.5 text-muted-foreground" />
          <button className="flex-1 truncate text-left text-[13px] hover:underline" {...noteLinkProps(n.id)}>
            {n.title}
            {todo.sourceNoteId === n.id && <span className="ml-2 text-[11px] text-muted-foreground">(created from this note)</span>}
          </button>
          <Tooltip content="Unlink">
            <button onClick={() => todos.unlinkNote(todo.id, n.id)} className="p-0.5 text-muted-foreground opacity-0 group-hover:opacity-100" aria-label="Unlink note">
              <Unlink className="size-3.5" />
            </button>
          </Tooltip>
        </div>
      ))}
    </div>
  );
}
