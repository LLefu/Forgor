import slackFavicon from "./favicon.png";
import { Hash } from "lucide-react";
import { NavItem } from "@/components/NavItem";
import { Tooltip } from "@/components/ui/tooltip";
import type { Plugin } from "../types";
import { pluginIcon, pluginView } from "../host";
import { SlackPage } from "./SlackPage";
import { SlackSettings } from "./SlackSettings";
import { FolderSlack, SlackTodoSection } from "./SlackTodos";
import { startSlackTodos } from "./todos";
import { startSlackThemeSync } from "./theme";
import { openSlackLink, reloadSlackView } from "@/platform/slackView";
import { registerLinkOpener } from "@/app/links";
import { useUI } from "@/app/store";
import { PLUGIN, parseNotificationParam, slackItems, startSlack, useSlackNav, useSlackState } from "./state";
import { slackAssign } from "./assign";

/**
 * Slack Forgor (plugin id `slack-forgor`): Slack's own web client inside
 * Forgor, in a child webview like T3 Code (src-tauri/src/slack_view.rs for
 * why that is safe). It stays loaded while the plugin is on, and the
 * notifications Slack's page shows become Forgor's (Slack's own notification
 * settings decide which). Not the store's `slack` plugin (an API integration).
 */
function SlackNavItem() {
  const count = useSlackState((s) => s.count);
  const needsYou = useSlackState((s) => s.needsYou || s.mentions > 0 || s.dms > 0);
  return (
    <NavItem
      icon={pluginIcon(PLUGIN)}
      label="Slack"
      target={pluginView(PLUGIN, "main")}
      testId="nav-slack-forgor"
      count={count || undefined}
      badge={
        needsYou && (
          <Tooltip content="A message or mention is waiting for you">
            <span className="flex size-4 items-center justify-center rounded-full bg-amber-500 text-[10px] font-semibold text-white" data-testid="slack-needs-you">
              !
            </span>
          </Tooltip>
        )
      }
    />
  );
}

export const slackForgorPlugin: Plugin = {
  id: PLUGIN,
  name: "Slack Forgor",
  description: "Slack itself in a tab: its notifications, an unread count in the sidebar, and huddles, in Forgor's colors. Conversations waiting for you are items other plugins can list. Optionally, saved messages and to-dos become todos. Sign in like in a browser.",
  version: "1.3.0",
  author: "Forgor",
  icon: Hash,
  favicon: slackFavicon,
  builtIn: true,
  sidebar: () => <SlackNavItem />,
  notifications: [{ kind: "message", label: "Slack notifications", hint: "What Slack would notify you about, following your notification settings in Slack." }],
  pages: {
    main: {
      useTab: () => ({ label: "Slack", icon: Hash }),
      component: () => <SlackPage />,
      // Opened from a notification ("<id> <path>"): the one Slack tab opens it.
      tabMenu: [{ label: "Reload Slack", run: reloadSlackView, reload: true }],
      routeParam: (param) => {
        const click = parseNotificationParam(param);
        if (click) useSlackNav.setState({ click });
      },
    },
  },
  settings: SlackSettings,
  todoSection: SlackTodoSection,
  folderSection: FolderSlack,
  start: () => {
    const stopSlack = startSlack();
    // Saved messages and to-dos as todos (off unless the user turns it on).
    const stopTodos = startSlackTodos();
    // Slack's page in Forgor's colors (theme.ts).
    const stopTheme = startSlackThemeSync();
    // Slack links (todos, notes, mails…) open in this tab.
    const stopLinks = registerLinkOpener(PLUGIN, {
      matches: (u) => u.hostname === "slack.com" || (u.hostname.endsWith(".slack.com") && u.hostname.split(".").length === 3),
      open: async (url) => {
        await openSlackLink(url);
        useUI.getState().setView({ kind: "plugin", plugin: PLUGIN, page: "main" });
      },
    });
    return () => {
      stopTodos();
      stopLinks();
      stopTheme();
      stopSlack();
    };
  },
  // Unread DMs and group DMs, channels that mention me, mentions in threads.
  items: { kind: "Slack conversation", items: slackItems },
  overviewAssign: slackAssign,
};
