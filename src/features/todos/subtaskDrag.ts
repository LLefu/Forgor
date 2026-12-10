import { create } from "zustand";
import type React from "react";
import { restoreTodoParent, setTodoParent, subtaskRefusal } from "@/data/todos";
import { showError, showNotice } from "@/components/Toasts";

/**
 * Turning a todo into a subtask and back by dragging (the Todos page and the
 * Overview): a todo dropped on the middle of another todo's row goes under it;
 * a subtask dropped anywhere else in the list (between rows, a group, empty
 * space) becomes a standalone todo. Only todos drag, never plugins' items.
 * HTML5 drag with its own type, never text/plain (an editor would type it).
 */
export const TODO_DRAG = "application/x-forgor-todo";

/** What a todo row knows about its todo, for dragging. */
export interface DragTodo {
  id: string;
  title: string;
  parentId: string | null;
  subtaskCount: number;
}

type Hover = { kind: "into"; target: string } | { kind: "refused"; target: string; why: string } | { kind: "standalone" } | null;

/** The todo being dragged (dataTransfer can't be read during dragover) and where it would land. */
export const useTodoDrag = create<{ dragged: DragTodo | null; hover: Hover }>(() => ({ dragged: null, hover: null }));

const setHover = (hover: Hover) => {
  const cur = useTodoDrag.getState().hover;
  if (JSON.stringify(cur) !== JSON.stringify(hover)) useTodoDrag.setState({ hover });
};

const end = () => useTodoDrag.setState({ dragged: null, hover: null });

const isTodoDrag = (e: React.DragEvent) => !!useTodoDrag.getState().dragged && e.dataTransfer.types.includes(TODO_DRAG);

/** Moves it under `parentId` (null = standalone), with an Undo in the notice. */
export async function moveTodo(todo: DragTodo, parentId: string | null, parentTitle?: string) {
  try {
    const before = await setTodoParent(todo.id, parentId);
    if (!before || before.parentId === parentId) return;
    showNotice(parentId ? `Subtask of “${parentTitle ?? "todo"}”` : "Standalone todo", parentId ? `“${todo.title}” is a subtask now.` : `“${todo.title}” is a todo of its own again.`, {
      action: { label: "Undo", run: () => void restoreTodoParent(todo.id, before).catch(showError) },
      duration: 8000,
    });
  } catch (e) {
    showError(e, "Couldn't move the todo");
  }
}

/** A todo row's drag handlers (the row itself drags). */
export function todoDragSource(todo: DragTodo) {
  return {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(TODO_DRAG, todo.id);
      e.dataTransfer.effectAllowed = "move";
      useTodoDrag.setState({ dragged: todo, hover: null });
    },
    onDragEnd: end,
  };
}

/** The middle half of a row takes the todo in; its top and bottom quarters are "between rows". */
function overMiddle(e: React.DragEvent) {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const y = e.clientY - r.top;
  return y > r.height / 4 && y < (r.height * 3) / 4;
}

/** A todo row as a drop target: its middle makes the dragged todo its subtask. */
export function todoDropTarget(target: DragTodo & { deletedAt?: string | null }) {
  const onDragOver = (e: React.DragEvent) => {
    if (!isTodoDrag(e) || !overMiddle(e)) return; // the list decides (standalone, or nothing)
    const dragged = useTodoDrag.getState().dragged!;
    e.stopPropagation();
    if (dragged.id === target.id || dragged.parentId === target.id) return setHover(null);
    const why = subtaskRefusal(dragged, { id: target.id, parentId: target.parentId, deletedAt: target.deletedAt ?? null });
    if (why) {
      e.dataTransfer.dropEffect = "none";
      return setHover({ kind: "refused", target: target.id, why });
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setHover({ kind: "into", target: target.id });
  };
  const onDrop = (e: React.DragEvent) => {
    const dragged = useTodoDrag.getState().dragged;
    if (!dragged || !isTodoDrag(e) || !overMiddle(e)) return;
    e.preventDefault();
    e.stopPropagation();
    end();
    if (dragged.id !== target.id && dragged.parentId !== target.id) void moveTodo(dragged, target.id, target.title);
  };
  return { onDragOver, onDrop };
}

/** The list around the rows: a subtask dropped there (not on a row's middle) becomes standalone. */
export function todoListDropZone() {
  return {
    onDragOver: (e: React.DragEvent) => {
      if (!isTodoDrag(e)) return;
      const dragged = useTodoDrag.getState().dragged!;
      if (!dragged.parentId) return setHover(null);
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setHover({ kind: "standalone" });
    },
    onDragLeave: (e: React.DragEvent) => {
      const next = e.relatedTarget as Node | null;
      if (!next || !(e.currentTarget as HTMLElement).contains(next)) setHover(null);
    },
    onDrop: (e: React.DragEvent) => {
      const dragged = useTodoDrag.getState().dragged;
      if (!dragged || !isTodoDrag(e)) return;
      e.preventDefault();
      end();
      if (dragged.parentId) void moveTodo(dragged, null);
    },
  };
}

/** How a row looks while something is dragged over it: null, "into" or the reason it's refused. */
export function useRowDropState(id: string | null): { into: boolean; refused: string | null } {
  return useTodoDrag((s) => {
    const h = s.hover;
    if (!id || !h || h.kind === "standalone" || h.target !== id) return NONE;
    return h.kind === "into" ? INTO : refusedState(h.why);
  });
}

const NONE = { into: false, refused: null };
const INTO = { into: true, refused: null };
const refusedCache = new Map<string, { into: boolean; refused: string }>();
const refusedState = (why: string) => {
  if (!refusedCache.has(why)) refusedCache.set(why, { into: false, refused: why });
  return refusedCache.get(why)!;
};

/** Whether the list shows "drop to make it standalone". */
export const useStandaloneHover = () => useTodoDrag((s) => s.hover?.kind === "standalone");

/** Classes for a row being dropped on. */
export const dropRowClass = (state: { into: boolean; refused: string | null }) =>
  state.into ? "bg-primary/10 ring-2 ring-inset ring-primary" : state.refused ? "ring-2 ring-inset ring-destructive/50" : "";
