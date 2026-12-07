import gmailFavicon from "./favicon.png";
import { Mail } from "lucide-react";
import { NavItem } from "@/components/NavItem";
import { runShortcutById } from "@/app/shortcuts";
import { showError, showNotice } from "@/components/Toasts";
import type { Plugin } from "../types";
import { pluginIcon, pluginView } from "../host";
import { GmailPage } from "./GmailPage";
import { GmailSettings } from "./GmailSettings";
import { startGmailThemeSync } from "./theme";
import { onGmailEvent, reloadGmailView, startGmailView, stopGmailView } from "@/platform/gmail";
import { PLUGIN, gmailItems, parseThreadParam, startGmailSync, useGmail, useGmailNav } from "./state";

/**
 * Gmail Forgor (plugin id `gmail-forgor`): Gmail's own web app in a child
 * webview (src-tauri/src/gmail_view.rs), like Slack Forgor, with Forgor's
 * own notifications and items for new mail in the Primary inbox, read from
 * the Gmail API (src-tauri/src/gmail.rs, state.ts): archived or deleted in
 * Gmail, they're gone in Forgor too.
 */
function GmailNavItem() {
  const count = useGmail((s) => s.threads.length);
  return <NavItem icon={pluginIcon(PLUGIN)} label="Gmail" target={pluginView(PLUGIN, "main")} testId="nav-gmail-forgor" count={count || undefined} />;
}

export const gmailForgorPlugin: Plugin = {
  id: PLUGIN,
  name: "Gmail Forgor",
  description: "Gmail itself in a tab, in Forgor's colors. New mail in your Primary inbox notifies you and becomes an item; archive or delete it and both are gone. Several Google accounts.",
  version: "1.0.2",
  author: "Forgor",
  icon: Mail,
  favicon: gmailFavicon,
  builtIn: true,
  sidebar: () => <GmailNavItem />,
  notifications: [{ kind: "mail", label: "New email", hint: "New mail in your Primary inbox. It leaves the list once archived or deleted." }],
  pages: {
    main: {
      useTab: () => ({ label: "Gmail", icon: Mail }),
      component: () => <GmailPage />,
      tabMenu: [{ label: "Reload Gmail", run: reloadGmailView }],
      // Opened from a notification or item ("<email> <thread>"): the one Gmail tab shows it.
      routeParam: (param) => {
        const open = parseThreadParam(param);
        if (open) useGmailNav.setState({ open });
      },
    },
  },
  settings: GmailSettings,
  start: () => {
    let stopped = false;
    let unlisten: (() => void) | null = null;
    void onGmailEvent((e) => {
      // ⌘W and Forgor's other tab keys, pressed inside Gmail's page.
      if (e.kind === "shortcut") void runShortcutById(e.id);
      if (e.kind === "download") {
        if (e.failed) showError(new Error(e.name ? `“${e.name}” didn't download.` : "A file didn't download."), "Gmail");
        else showNotice("Gmail", e.name ? `Saving “${e.name}” to Downloads.` : "Saving the file to Downloads.");
      }
    }).then((un) => (stopped ? un() : (unlisten = un)));
    void startGmailView().catch((err) => console.warn("Gmail Forgor: couldn't start Gmail", err));
    const stopSync = startGmailSync();
    const stopTheme = startGmailThemeSync();
    return () => {
      stopped = true;
      unlisten?.();
      stopSync();
      stopTheme();
      void stopGmailView().catch(() => {});
    };
  },
  items: { kind: "Email", items: gmailItems },
};
