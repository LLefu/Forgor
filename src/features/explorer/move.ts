import { useState } from "react";
import type { TreeApi } from "react-arborist";
import * as notes from "@/data/notes";
import { dirname, joinPath } from "@/lib/paths";
import { useUI } from "@/app/store";
import type { TreeItem } from "./Explorer";

/** Move explorer items (notes and folders) into `targetPath` ("" = top level). */
export async function moveTreeItems(items: TreeItem[], targetPath: string) {
  for (const item of items) {
    if (item.kind === "note") await notes.moveNote(item.refId, targetPath);
    else if (targetPath !== item.path && !targetPath.startsWith(item.path + "/")) {
      await notes.relocateFolder(item.refId, joinPath(targetPath, item.name));
    }
  }
}

/**
 * The siblings' order after dropping `dragIds` at `index` (an index among the
 * siblings as shown, dragged ones included, as react-arborist gives it).
 */
export function orderAfterDrop(siblings: string[], dragIds: string[], index: number): string[] {
  const dragged = new Set(dragIds);
  const before = siblings.slice(0, index).filter((id) => dragged.has(id)).length;
  const rest = siblings.filter((id) => !dragged.has(id));
  const at = Math.max(0, Math.min(index - before, rest.length));
  return [...rest.slice(0, at), ...dragIds, ...rest.slice(at)];
}

/**
 * A drop in the explorer tree: into `parent` (null = top level) at `index`
 * among `siblings` (as shown). Moving within a folder saves that folder's
 * order; into another folder keeps its order too when it has one (else it's
 * sorted by name, so the position doesn't matter).
 */
export async function reorderTreeItems(items: TreeItem[], parent: TreeItem | null, siblings: TreeItem[], index: number) {
  if (!items.length) return;
  const targetPath = parent?.path ?? "";
  const key = parent?.refId ?? "";
  const moving = items.filter((i) => dirname(i.path) !== targetPath);
  const ui = useUI.getState();
  const saved = ui.settings.explorerOrder;
  if (!moving.length || saved[key]) {
    const ids = orderAfterDrop(
      siblings.map((s) => s.id),
      items.map((i) => i.id),
      index,
    );
    // Saved first, so the moved items land in place when the tree reloads.
    await ui.updateSetting("explorerOrder", { ...saved, [key]: ids });
  }
  await moveTreeItems(moving, targetPath);
}

/**
 * A plain (non-react-dnd) drop zone that moves whatever is being dragged in the
 * explorer tree to the top level. Used for the "Notes" header and the empty
 * space under the tree, which must live outside the tree's react-dnd root.
 */
export function useRootDropZone(getTree: () => TreeApi<TreeItem> | null) {
  const [over, setOver] = useState(false);
  const dragging = () => (getTree()?.dragNodes.length ?? 0) > 0;
  return {
    over,
    props: {
      onDragOver: (e: React.DragEvent) => {
        if (!dragging()) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (!over) setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: React.DragEvent) => {
        const items = getTree()?.dragNodes.map((n) => n.data) ?? [];
        setOver(false);
        if (!items.length) return;
        e.preventDefault();
        void moveTreeItems(items, "");
      },
    },
  };
}
