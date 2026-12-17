import { queryClient, REMOTE_FRESH } from "@/app/queries";
import { listFolders } from "@/data/notes";
import { issueUrl, priorityRank, type JiraIssue } from "@/lib/jira";
import type { JiraAccount } from "@/platform/jira";
import type { Folder } from "@/data/types";
import type { PluginItem, PluginItemSource } from "../types";
import { boardHasIssue, issueRef, jiraAccounts, myDoneIssuesQuery, myIssuesQuery, openIssue } from "./state";

/**
 * My open tickets on every account (the overview's cached queries), or null
 * while Jira isn't connected. An account that fails is left out (a warning),
 * unless they all fail.
 */
export async function myOpenIssues(): Promise<{ accounts: JiraAccount[]; folders: Folder[]; issues: JiraIssue[] } | null> {
  const accounts = jiraAccounts();
  if (!accounts.length) return null;
  const [lists, folders] = await Promise.all([
    Promise.allSettled(accounts.map((a) => queryClient.fetchQuery({ ...myIssuesQuery(a, false), staleTime: REMOTE_FRESH }))),
    listFolders(),
  ]);
  const failed = lists.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed.length === lists.length) throw failed[0].reason;
  for (const f of failed) console.warn("Jira: an account's tickets couldn't be loaded:", f.reason);
  return { accounts, folders, issues: lists.flatMap((r) => (r.status === "fulfilled" ? r.value : [])) };
}

/** The folder a ticket's board is linked to. */
export const folderForIssue = (folders: Folder[], i: JiraIssue, accounts = jiraAccounts()) => folders.find((f) => f.jiraBoards?.some((b) => boardHasIssue(b, i, accounts))) ?? null;

/** My tickets resolved in the last week; a failure here leaves them out instead of failing the whole list. */
async function recentlyDone(account: JiraAccount): Promise<JiraIssue[]> {
  return queryClient.fetchQuery({ ...myDoneIssuesQuery(account), staleTime: REMOTE_FRESH }).catch((e) => {
    console.warn("Jira: finished tickets couldn't be loaded:", e);
    return [];
  });
}

/**
 * For other plugins (an overview): my open tickets (assigned to me, so they
 * wait for me) and the ones resolved in the last 7 days (`done`), so a ticket
 * that's finished can be told from one that was reassigned or deleted. Ids are
 * the key (`KEY@site` on other accounts than the first).
 */
/** Jira's priority names on Forgor's scale (Highest/Blocker → 1 … Low/Lowest → 4). */
const forgorPriority = (name: string | null): 1 | 2 | 3 | 4 | null => {
  const rank = priorityRank(name);
  return rank >= 5 ? 1 : rank === 4 ? 2 : rank === 3 ? 3 : rank > 0 ? 4 : null;
};

export const jiraItems: PluginItemSource = {
  kind: "Jira ticket",
  async items(): Promise<PluginItem[]> {
    const found = await myOpenIssues();
    if (!found) return [];
    const { accounts, folders, issues } = found;
    const done = (await Promise.all(accounts.map(recentlyDone))).flat().filter((d) => !issues.some((i) => i.key === d.key && i.site === d.site));
    return [...issues, ...done].map((i) => {
      const finished = i.statusCategory === "done";
      return {
        id: issueRef(i, accounts),
        title: i.summary,
        key: i.key,
        status: i.status,
        done: finished,
        doneAt: finished ? (i.resolved ?? i.updated) : null,
        role: "assignee",
        needsMe: !finished,
        createdAt: i.created,
        updatedAt: i.updated,
        dueDate: i.due,
        estimateMin: i.estimateMin,
        priority: forgorPriority(i.priority),
        priorityLabel: i.priority,
        folderId: folderForIssue(folders, i, accounts)?.id ?? null,
        url: issueUrl(i.site, i.key),
        open: () => openIssue(i),
      };
    });
  },
};
