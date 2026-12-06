import exactFavicon from "./favicon.png";
import { Clock, Loader2 } from "lucide-react";
import { NavItem } from "@/components/NavItem";
import { exactStatus } from "@/platform/exact";
import type { Plugin } from "../types";
import { pluginIcon, pluginView } from "../host";
import { ExactPage } from "./ExactPage";
import { ExactSettings } from "./ExactSettings";
import { PLUGIN, useExact } from "./state";

/**
 * Exact (plugin id `exact`): hours for Exact Online, for Bikkelhart. Claude
 * Code runs the user's hours skill headless (src-tauri/src/exact.rs) with
 * their claude.ai connectors (Exact through the company's Finance Power
 * connector, Calendar, Slack, Gmail, Jira); Forgor adds what it knows
 * (context.ts) and shows the proposals, questions and booking. Writing to
 * Exact only happens in runs started by "Save as draft" and "Submit".
 */
function ExactNavItem() {
  const busy = useExact((s) => s.busy);
  return (
    <NavItem
      icon={pluginIcon(PLUGIN)}
      label="Exact"
      target={pluginView(PLUGIN, "main")}
      testId="nav-exact"
      badge={busy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label="Claude is working" />}
    />
  );
}

export const exactPlugin: Plugin = {
  id: PLUGIN,
  name: "Exact",
  description:
    "Hours for Exact (Bikkelhart): Claude Code runs your hours skill to make day and week proposals from your calendar, Slack, mail and Jira, plus what Forgor knows (recordings, todos, T3 Code). You check them here, save the week as draft lines in Exact and submit it. On claude.ai (Customize → Connectors), connect Bikkelhart Finance Power (not Staging), Google Calendar, Slack, Gmail, Google Drive and Atlassian.",
  version: "1.1.0",
  author: "Forgor",
  icon: Clock,
  favicon: exactFavicon,
  builtIn: true,
  sidebar: () => <ExactNavItem />,
  settings: ExactSettings,
  pages: { main: { useTab: () => ({ label: "Exact", icon: Clock }), component: () => <ExactPage /> } },
  apps: [
    {
      name: "Claude Code",
      for: "running your hours skill (signed in with your company's Claude account)",
      url: "https://claude.com/claude-code",
      check: async () => (await exactStatus()).claude,
    },
  ],
};
