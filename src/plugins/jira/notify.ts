import { queryClient } from "@/app/queries";
import { notifyNew, pollForNotifications } from "@/app/notifications";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { adfText, mentions, paths, toComment } from "@/lib/jira";
import { jira } from "@/platform/jira";
import { accountId, issueRef, jiraAccounts, myIssuesQuery } from "./state";
import { CommentsOption, getCommentsFilter } from "./CommentsOption";
import type { PluginNotificationKind } from "../types";

export const JIRA_NOTIFICATIONS: PluginNotificationKind[] = [
  { kind: "assigned", label: "Tickets assigned to you", hint: "When a ticket is newly assigned to you (or reopened)." },
  {
    kind: "comment",
    label: "New comments on your tickets",
    hint: "When someone else comments on an open ticket assigned to you: every comment, or only the ones that mention you.",
    settings: CommentsOption,
  },
];

const short = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const time = (iso: string) => Date.parse(iso) || 0;
/** In the history: the ticket's page (a panel up to 1.4; openNotification still reads those). */
const ticket = (ref: string) => ({ page: "issue", pageParam: ref });

/**
 * Every few minutes (the plugin's `start`, main window): my open tickets, and
 * the comments on the ones that changed since the last check. The list query
 * is the overview's own (cached), so this rarely costs an extra request.
 */
export function startJiraNotifications(): () => void {
  return pollForNotifications(async () => {
    const accounts = jiraAccounts();
    if (!accounts.length) return;
    // Every account's tickets; one that fails is skipped this time (its page shows the error).
    const lists = await Promise.allSettled(accounts.map((a) => queryClient.fetchQuery({ ...myIssuesQuery(a, false), staleTime: 60_000 })));
    if (lists.every((l) => l.status === "rejected")) throw (lists[0] as PromiseRejectedResult).reason;
    const all = accounts.flatMap((account, n) => {
      const l = lists[n];
      return l.status === "fulfilled" ? l.value.map((issue) => ({ account, issue, ref: issueRef(issue, accounts) })) : [];
    });

    // A failing account mustn't make its tickets look unassigned: only take stock when all lists came back.
    // An account connected since the last check: its tickets are taken stock of, not announced.
    if (lists.every((l) => l.status === "fulfilled")) {
      const known = await getPluginValue<string[] | null>("jira", "notifications.accounts", null);
      const isNew = (a: (typeof accounts)[number]) => !!known && !known.includes(accountId(a));
      const quietRefs = new Set(all.filter(({ account }) => isNew(account)).map(({ ref }) => ref));
      await notifyNew(
        "jira",
        "assigned",
        all.map(({ issue: i, ref }) => ({ id: ref, title: `Assigned to you: ${i.key}`, body: i.summary, open: ticket(ref) })),
        { summary: (n) => ({ title: `${n} tickets assigned to you`, body: "Open Forgor to see them." }), quiet: (item) => quietRefs.has(item.id) },
      );
      await setPluginValue("jira", "notifications.accounts", accounts.map(accountId));
    }

    // Comments: only on tickets updated since the last check, and only comments written after it.
    const since = await getPluginValue<string | null>("jira", "notifications.commentsSince", null);
    const now = new Date().toISOString();
    if (since) {
      const onlyMentions = (await getCommentsFilter()) === "mentions";
      const changed = all.filter(({ issue }) => time(issue.updated) > time(since)).slice(0, 20);
      const items = [];
      for (const { account, issue, ref } of changed) {
        const r = await jira().get<{ comments: { id: string; author?: unknown; created?: string; body?: unknown }[] }>(account, paths.comments(issue.key));
        for (const c of r.comments.map(toComment)) {
          if (c.authorId === account.accountId || time(c.created) <= time(since)) continue;
          const mentioned = mentions(c.body, account.accountId);
          if (onlyMentions && !mentioned) continue;
          const title = mentioned ? `${c.author} mentioned you on ${issue.key}` : `${c.author} commented on ${issue.key}`;
          items.push({ id: `${ref}#${c.id}`, title, body: short(adfText(c.body).replace(/\s+/g, " ").trim()) || issue.summary, open: ticket(ref) });
        }
      }
      await notifyNew("jira", "comment", items, { baseline: false, summary: (n) => ({ title: onlyMentions ? `${n} new mentions on your tickets` : `${n} new comments on your tickets`, body: "Open Forgor to see them." }) });
    }
    await setPluginValue("jira", "notifications.commentsSince", now);
  });
}
