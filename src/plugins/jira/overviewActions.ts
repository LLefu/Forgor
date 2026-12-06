import { useMemo } from "react";
import { useFolders } from "@/app/queries";
import { useUI } from "@/app/store";
import { basename } from "@/lib/paths";
import type { OverviewAction } from "../types";
import { boardView } from "./board";

/**
 * The Overview's button for a client: its board in the board page (a folder's first board unless picked
 * there). One per folder of the client with a linked board; named after the folder when there are several.
 */
export function useJiraOverviewActions({ folderIds }: { folderIds: string[] }): OverviewAction[] {
  const { data: folders = [] } = useFolders();
  return useMemo(() => {
    const linked = folders
      .filter((f) => folderIds.includes(f.id) && f.jiraBoards?.length)
      .sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
    return linked.map((f) => ({
      label: linked.length > 1 ? `Board · ${basename(f.path)}` : "Jira board",
      title: `Open ${(f.jiraBoards ?? []).map((b) => b.name).join(", ")} in Jira`,
      run: () => useUI.getState().setView(boardView(f.id)),
    }));
  }, [folders, folderIds]);
}
