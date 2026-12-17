import jiraFavicon from "./favicon.png";
import { SquareKanban, Ticket } from "lucide-react";
import { queryClient, useFolders } from "@/app/queries";
import { onRefresh } from "@/app/refresh";
import { NavItem } from "@/components/NavItem";
import { basename } from "@/lib/paths";
import type { Plugin } from "../types";
import { pluginIcon, pluginView } from "../host";
import { JiraFolderPage, JiraOverview } from "./JiraPages";
import { IssuePage, useIssueTab, useIssueWorkSubject } from "./IssuePage";
import { JiraBoardPage, useBoardTab } from "./BoardPage";
import { FolderJira } from "./FolderJira";
import { JiraSettings } from "./JiraSettings";
import { useMyIssues } from "./state";
import { JIRA_NOTIFICATIONS, startJiraNotifications } from "./notify";
import { startJiraLinks } from "./links";
import { jiraChat } from "./chat";
import { jiraItems } from "./items";
import { jiraAssign } from "./assign";
import { useJiraOverviewActions } from "./overviewActions";

/** Sidebar: Jira, with how many open tickets are assigned to me (the overview's own query, so no extra request). */
function JiraNav() {
  const { data } = useMyIssues(false);
  return <NavItem icon={pluginIcon("jira")} label="Jira" count={data?.length} target={pluginView("jira", "overview")} testId="nav-jira" />;
}

/** Jira Cloud: my tickets per folder (linked boards) and all together; a ticket's page changes its fields, status, assignee and sprint and adds comments. */
/** A page about one folder (param = its id): its time goes to that folder. */
const folderSubject = (folderId: string | undefined) => (folderId ? { folderId } : null);

export const jiraPlugin: Plugin = {
  id: "jira",
  name: "Jira",
  description: "See the Jira tickets assigned to you: per folder (link boards in the folder's panel) and all together, with a project rail to filter by folder and open its board (backlog and active sprint). On a ticket's page: edit the title and description, change the status, assignee, priority and sprint, and comment with @mentions.",
  version: "1.10.0",
  author: "Forgor",
  icon: Ticket,
  favicon: jiraFavicon,
  builtIn: true,
  settings: JiraSettings,
  sidebar: JiraNav,
  pages: {
    overview: { useTab: () => ({ label: "Jira", icon: Ticket }), component: () => <JiraOverview /> },
    folder: {
      useTab: (folderId) => {
        const { data: folders = [] } = useFolders();
        const folder = folders.find((f) => f.id === folderId);
        return { label: `Jira · ${folder ? basename(folder.path) : "folder"}`, icon: SquareKanban };
      },
      component: ({ param }) => (param ? <JiraFolderPage key={param} folderId={param} /> : null),
      useWorkSubject: folderSubject,
    },
    // A folder's board (param: the folder id): backlog and active sprint, everyone's tickets. Opened from the overview's project rail, in the same tab.
    board: { useTab: useBoardTab, component: ({ param }) => (param ? <JiraBoardPage key={param} folderId={param} /> : null), useWorkSubject: folderSubject },
    // One ticket (param: its ref, see issueRef). A panel up to 1.4; now a tab, so several can be open and split.
    issue: { useTab: useIssueTab, component: ({ param }) => (param ? <IssuePage param={param} /> : null), useWorkSubject: useIssueWorkSubject },
  },
  folderSection: FolderJira,
  useOverviewActions: useJiraOverviewActions,
  remoteQueries: ["jira"],
  notifications: JIRA_NOTIFICATIONS,
  start: () => {
    const stopNotifications = startJiraNotifications();
    // Jira links open the ticket's page here.
    const stopLinks = startJiraLinks();
    // The Overview's refresh: its lists are up to 5 minutes old otherwise.
    const stopRefresh = onRefresh("jira", () => queryClient.invalidateQueries({ queryKey: ["jira"] }));
    return () => {
      stopRefresh();
      stopLinks();
      stopNotifications();
    };
  },
  chat: jiraChat,
  items: jiraItems,
  overviewAssign: jiraAssign,
};
