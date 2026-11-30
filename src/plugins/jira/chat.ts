import { queryClient } from "@/app/queries";
import { adfText, paths, toIssue, type JiraIssue } from "@/lib/jira";
import { jira } from "@/platform/jira";
import type { PluginChatItem, PluginChatSource } from "../types";
import { folderForIssue, myOpenIssues } from "./items";
import { accountFor, accountId, commentsQuery, issueRef, openIssue } from "./state";

const line = (i: JiraIssue) =>
  [`${i.status}`, i.type, i.priority && `prioriteit ${i.priority}`, `project ${i.project.name}`, i.due && `deadline ${i.due}`, `bijgewerkt ${i.updated.slice(0, 10)}`].filter(Boolean).join(", ");

/** For the AI chat: my open tickets (the overview's cached query), in the folder their project's board is linked to. */
export const jiraChat: PluginChatSource = {
  kind: "Jira-ticket",
  async items(): Promise<PluginChatItem[]> {
    const found = await myOpenIssues();
    if (!found) return [];
    const { accounts, folders, issues } = found;
    return issues.map((i) => ({
      id: issueRef(i, accounts),
      title: `${i.key} ${i.summary}`,
      text: line(i),
      folderId: folderForIssue(folders, i, accounts)?.id ?? null,
      open: () => openIssue(i),
      // Attached: the description and the latest comments (the panel's own queries).
      detail: async () => {
        const account = accountFor(i.site, accounts);
        if (!account) return line(i);
        const [full, comments] = await Promise.all([
          queryClient.fetchQuery({
            queryKey: ["jira", accountId(account), "issue-detail", i.key],
            queryFn: async () => toIssue(await jira().get(account, paths.issue(i.key)), account.site),
            staleTime: 60_000,
          }),
          queryClient.fetchQuery({ ...commentsQuery(account, i.key), staleTime: 60_000 }),
        ]);
        const description = adfText(full.description).trim().slice(0, 1500);
        const latest = comments.slice(-5).map((c) => `- ${c.author} (${c.created.slice(0, 10)}): ${adfText(c.body).replace(/\s+/g, " ").trim().slice(0, 300)}`);
        return [line(full), description && `Beschrijving:\n${description}`, latest.length && `Laatste reacties:\n${latest.join("\n")}`].filter(Boolean).join("\n\n");
      },
    }));
  },
};
