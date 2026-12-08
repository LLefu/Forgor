import { useMemo } from "react";
import { useFolders, useTodos } from "@/app/queries";
import { useUI } from "@/app/store";
import { todayStr } from "@/lib/dates";
import { setDone } from "@/data/todos";
import { useItems } from "@/plugins/items";
import { pluginName } from "@/plugins/host";
import { itemRows, todoRows } from "./work";

/** Every row of the Overview (todos + enabled plugins' items), for the page and the sidebar's count. */
export function useWorkRows() {
  const { data: folders = [] } = useFolders();
  const { data: todos = [], isLoading: todosLoading } = useTodos();
  const items = useItems();
  const today = todayStr();
  const rows = useMemo(() => {
    const actions = { open: (id: string) => useUI.getState().openTodo(id), complete: (id: string, done: boolean) => void setDone(id, done) };
    return [...todoRows(todos, folders, today, actions, pluginName), ...itemRows(items.items, folders, today, todos)];
  }, [todos, folders, items.items, today]);
  return { rows, folders, today, items, loading: todosLoading || items.isLoading };
}

/** How many things wait on the user (the sidebar's count). */
export function useWaitingCount() {
  const { rows } = useWorkRows();
  return useMemo(() => rows.filter((r) => r.needsMe && !r.parentUid).length, [rows]);
}
