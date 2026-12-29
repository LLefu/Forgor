import bitbucketFavicon from "./favicon.png";
import { FolderGit2, GitPullRequest } from "lucide-react";
import { queryClient, useFolders } from "@/app/queries";
import { onRefresh } from "@/app/refresh";
import { NavItem } from "@/components/NavItem";
import { basename } from "@/lib/paths";
import type { Plugin } from "../types";
import { pluginIcon, pluginView } from "../host";
import { PullRequestsFolderPage, PullRequestsOverview } from "./PullRequestPages";
import { PullRequestPage, usePullRequestTab, usePullRequestWorkSubject } from "./PullRequestPage";
import { FolderBitbucket } from "./FolderBitbucket";
import { BitbucketSettings } from "./BitbucketSettings";
import { approvedByMe } from "@/lib/bitbucket";
import { useLinkedRepos, usePullRequests } from "./state";
import { BITBUCKET_NOTIFICATIONS, startBitbucketNotifications } from "./notify";
import { bitbucketChat } from "./chat";
import { bitbucketItems } from "./items";
import { bitbucketAssign } from "./assign";

/** Sidebar: Pull requests, with how many open ones the overview lists (mine and review requests), like Jira's count. Same queries as the overview. */
function PullRequestsNav() {
  const { data } = usePullRequests(useLinkedRepos(), true);
  const open = data?.filter((p) => !approvedByMe(p)).length;
  return <NavItem icon={pluginIcon("bitbucket")} label="Bitbucket" count={open} target={pluginView("bitbucket", "overview")} testId="nav-pull-requests" />;
}

/** Bitbucket Cloud: my open pull requests and the ones waiting for my review, per folder (linked repositories) and together; reviewing, comments, reviewers and merging on a PR's page. */
export const bitbucketPlugin: Plugin = {
  id: "bitbucket",
  name: "Bitbucket",
  description:
    "See your open pull requests and the ones from colleagues (you're a reviewer): per folder (link repositories in the folder's panel) and all together. On a pull request's page: read the diff, approve or request changes, comment (also on a line), manage reviewers, merge or decline.",
  version: "1.10.0",
  author: "Forgor",
  icon: GitPullRequest,
  favicon: bitbucketFavicon,
  builtIn: true,
  settings: BitbucketSettings,
  sidebar: PullRequestsNav,
  pages: {
    overview: { useTab: () => ({ label: "Bitbucket", icon: GitPullRequest }), component: () => <PullRequestsOverview /> },
    folder: {
      useTab: (folderId) => {
        const { data: folders = [] } = useFolders();
        const folder = folders.find((f) => f.id === folderId);
        return { label: `Bitbucket · ${folder ? basename(folder.path) : "folder"}`, icon: FolderGit2 };
      },
      component: ({ param }) => (param ? <PullRequestsFolderPage key={param} folderId={param} /> : null),
      useWorkSubject: (folderId) => (folderId ? { folderId } : null),
    },
    // One pull request (param: workspace/slug/id). A panel up to 1.4; now a tab.
    pr: { useTab: usePullRequestTab, component: ({ param }) => (param ? <PullRequestPage param={param} /> : null), useWorkSubject: usePullRequestWorkSubject },
  },
  folderSection: FolderBitbucket,
  remoteQueries: ["bitbucket"],
  notifications: BITBUCKET_NOTIFICATIONS,
  start: () => {
    const stopNotifications = startBitbucketNotifications();
    // The Overview's refresh: its lists are up to 5 minutes old otherwise.
    const stopRefresh = onRefresh("bitbucket", () => queryClient.invalidateQueries({ queryKey: ["bitbucket"] }));
    return () => {
      stopRefresh();
      stopNotifications();
    };
  },
  chat: bitbucketChat,
  items: bitbucketItems,
  overviewAssign: bitbucketAssign,
};
