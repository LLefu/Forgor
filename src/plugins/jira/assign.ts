import type { OverviewAssign, OverviewRow } from "@/plugins/types";
import { listFolders, setFolderJiraBoards } from "@/data/notes";
import { paths, type JiraBoardRef } from "@/lib/jira";
import { jira } from "@/platform/jira";
import { accountFor, jiraAccounts, parseIssueRef } from "./state";

/**
 * The Overview's "→ client" for a ticket without one (2.1.1): links its
 * project's board to the folder (as the folder panel's Jira section does), so
 * every ticket of that project goes there. The project's first board (scrum or
 * kanban); undo puts the folder's old list back.
 */
export function jiraAssign(row: OverviewRow): OverviewAssign | null {
  if (row.todo) return null;
  const { key, site } = parseIssueRef(row.id);
  const project = key.split("-")[0];
  if (!project || !/^[A-Z][A-Z0-9_]*$/.test(project)) return null;
  return {
    what: `${project} tickets (its board)`,
    hints: [],
    async assign(folderId) {
      const account = accountFor(site, jiraAccounts());
      if (!account) throw new Error("Jira isn't connected for this ticket's site.");
      const r = await jira().get<{ values?: { id: number; name?: string; location?: { projectKey?: string; projectName?: string } }[] }>(account, paths.projectAllBoards(project));
      const b = r.values?.[0];
      if (!b) throw new Error(`Jira has no board for ${project}: link one in the folder's panel.`);
      const board: JiraBoardRef = { id: b.id, site: account.site, name: b.name ?? `Board ${b.id}`, projectKey: b.location?.projectKey ?? project, projectName: b.location?.projectName ?? null };
      const before = (await listFolders()).find((f) => f.id === folderId)?.jiraBoards ?? [];
      await setFolderJiraBoards(folderId, [...before.filter((x) => !(x.id === board.id && (x.site ?? account.site) === board.site)), board]);
      return () => setFolderJiraBoards(folderId, before);
    },
  };
}
