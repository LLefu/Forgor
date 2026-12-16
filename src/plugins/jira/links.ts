import { registerLinkOpener } from "@/app/links";
import { issueRef, jiraAccounts, openIssue } from "./state";

const KEY = /^[A-Z][A-Z0-9_]+-\d+$/;

/**
 * The ticket a Jira address shows, on one of the connected sites (a site no account
 * is connected to stays a web page): `/browse/KEY` (also behind `/jira/`), Jira's
 * project pages `/jira/<product>/…/issues/KEY` and any page with `?selectedIssue=KEY`
 * (a board or list with the ticket open beside it). Pure, for the tests.
 */
export function issueOfUrl(url: URL, sites: string[]): { key: string; site: string } | null {
  if (url.protocol !== "https:") return null;
  const site = sites.find((s) => {
    try {
      return new URL(s).host === url.host;
    } catch {
      return false;
    }
  });
  if (!site) return null;
  const selected = url.searchParams.get("selectedIssue")?.toUpperCase();
  if (selected && KEY.test(selected)) return { key: selected, site };
  const parts = url.pathname.split("/").filter(Boolean);
  const at = parts[0] === "jira" ? 1 : 0;
  if (parts[at] === "browse" && parts.length === at + 2 && KEY.test(parts[at + 1].toUpperCase())) return { key: parts[at + 1].toUpperCase(), site };
  if (at === 1 && parts.length >= 4 && parts[parts.length - 2] === "issues" && KEY.test(parts[parts.length - 1].toUpperCase()))
    return { key: parts[parts.length - 1].toUpperCase(), site };
  return null;
}

/** Jira links (mails, Slack, notes…) open the ticket's page in Forgor while the plugin is on. */
export function startJiraLinks(): () => void {
  const find = (url: URL) => issueOfUrl(url, jiraAccounts().map((a) => a.site));
  return registerLinkOpener("jira", {
    matches: (url) => !!find(url),
    open: async (href, how) => {
      const issue = find(new URL(href));
      if (issue) openIssue(issueRef(issue), { preview: !how?.newTab });
    },
  });
}
