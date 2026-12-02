import { FolderGit2, GitPullRequest } from "lucide-react";
import { useFolders } from "@/app/queries";
import { NavItem } from "@/components/NavItem";
import { basename } from "@/lib/paths";
import type { Plugin } from "../types";
import { pluginView } from "../host";
import { PullRequestsFolderPage, PullRequestsOverview } from "./PullRequestPages";
import { PullRequestPage, usePullRequestTab } from "./PullRequestPage";
import { FolderBitbucket } from "./FolderBitbucket";
import { BitbucketTodayCards, BitbucketTodaySection } from "./Today";
import { BitbucketSettings } from "./BitbucketSettings";
import { approvedByMe } from "@/lib/bitbucket";
import { useLinkedRepos, usePullRequests } from "./state";
import { BITBUCKET_NOTIFICATIONS, startBitbucketNotifications } from "./notify";
import { bitbucketChat } from "./chat";
import { bitbucketItems } from "./items";

/** Sidebar: Pull requests, with how many open ones the overview lists (mine and review requests), like Jira's count. Same queries as the overview. */
function PullRequestsNav() {
  const { data } = usePullRequests(useLinkedRepos(), true);
  const open = data?.filter((p) => !approvedByMe(p)).length;
  return <NavItem icon={GitPullRequest} label="Pull requests" count={open} target={pluginView("bitbucket", "overview")} testId="nav-pull-requests" />;
}

/** Bitbucket Cloud: my open pull requests and the ones waiting for my review, per folder (linked repositories) and together; reviewing, comments, reviewers and merging on a PR's page. */
export const bitbucketPlugin: Plugin = {
  id: "bitbucket",
  name: "Bitbucket",
  description:
    "See your open pull requests and the ones waiting for your review: per folder (link repositories in the folder's panel) and all together. On a pull request's page: read the diff, approve or request changes, comment (also on a line), manage reviewers, merge or decline.",
  version: "1.4.0",
  author: "Forgor",
  icon: GitPullRequest,
  builtIn: true,
  settings: BitbucketSettings,
  sidebar: PullRequestsNav,
  pages: {
    overview: { useTab: () => ({ label: "Pull requests", icon: GitPullRequest }), component: () => <PullRequestsOverview /> },
    folder: {
      useTab: (folderId) => {
        const { data: folders = [] } = useFolders();
        const folder = folders.find((f) => f.id === folderId);
        return { label: `Pull requests · ${folder ? basename(folder.path) : "folder"}`, icon: FolderGit2 };
      },
      component: ({ param }) => (param ? <PullRequestsFolderPage key={param} folderId={param} /> : null),
    },
    // One pull request (param: workspace/slug/id). A panel up to 1.4; now a tab.
    pr: { useTab: usePullRequestTab, component: ({ param }) => (param ? <PullRequestPage param={param} /> : null) },
  },
  folderSection: FolderBitbucket,
  today: { cards: BitbucketTodayCards, section: BitbucketTodaySection },
  remoteQueries: ["bitbucket"],
  notifications: BITBUCKET_NOTIFICATIONS,
  start: startBitbucketNotifications,
  chat: bitbucketChat,
  items: bitbucketItems,
};
