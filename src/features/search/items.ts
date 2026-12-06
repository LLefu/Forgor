import type { Folder } from "@/data/types";
import type { Item } from "@/plugins/items";

export interface ItemFilters {
  /** Folder path, subfolders included; "" = everywhere. */
  folderPath: string;
  /** Only these plugins' items; empty = every plugin. */
  sources: string[];
  /** Leave finished ones out. */
  openOnly: boolean;
}

/**
 * The plugins' items (Jira tickets, pull requests, mail, Slack…) that match
 * the search popup's text and filters: every word in the title, key, status or
 * source. Without text, a folder filter lists that folder's items. Open ones
 * first, then by how well the title or key matches.
 */
export function matchItems(items: Item[], text: string, f: ItemFilters, folders: Folder[], limit = 20): Item[] {
  const q = text.trim().toLowerCase();
  if (!q && !f.folderPath) return [];
  const words = q ? q.split(/\s+/) : [];
  const pathOf = new Map(folders.map((x) => [x.id, x.path]));
  const inFolder = (id: string | null | undefined) => {
    if (!f.folderPath) return true;
    const path = id ? pathOf.get(id) : undefined;
    return !!path && (path === f.folderPath || path.startsWith(`${f.folderPath}/`));
  };
  const score = (i: Item) => {
    const title = (i.title ?? "").toLowerCase();
    const key = (i.key ?? "").toLowerCase();
    if (q && key === q) return 0;
    if (q && (title.startsWith(q) || key.startsWith(q))) return 1;
    return q && title.includes(q) ? 2 : 3;
  };
  return items
    .filter((i) => {
      if (f.sources.length && !f.sources.includes(i.source)) return false;
      if (f.openOnly && i.done) return false;
      const hay = [i.title, i.key, i.status, i.sourceName, i.kind].filter(Boolean).join(" ").toLowerCase();
      return words.every((w) => hay.includes(w)) && inFolder(i.folderId);
    })
    .sort((a, b) => Number(!!a.done) - Number(!!b.done) || score(a) - score(b))
    .slice(0, limit);
}
