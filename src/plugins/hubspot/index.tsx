import { Boxes } from "lucide-react";
import hubspotFavicon from "./favicon.png";
import { NavItem } from "@/components/NavItem";
import { runShortcutById } from "@/app/shortcuts";
import type { Plugin } from "../types";
import { pluginIcon, pluginView } from "../host";
import { onHubspotViewEvent, startHubspotView, stopHubspotView, hubspotViewGo } from "@/platform/hubspot";
import { HubspotPage } from "./HubspotPage";
import { HubspotSettings } from "./HubspotSettings";
import { FolderHubspot } from "./FolderHubspot";
import { useHubspotOverviewActions } from "./overviewActions";
import { PLUGIN, startHubspot, useHubspot, useHubspotWorkSubject } from "./state";

/**
 * Hubspot (plugin id `hubspot`): a hub for HubSpot CMS development. Your
 * projects (CMS React and HubL themes, found in folders you pick), their npm
 * scripts in real terminals (src-tauri/src/hubspot.rs), and HubSpot's app and
 * the sites in a browser tab (src-tauri/src/hubspot_view.rs) with a bar to go
 * between the live page, the local dev server and the editor.
 */
function HubspotNavItem() {
  const running = useHubspot((s) => s.sessions.filter((x) => x.running).length);
  return <NavItem icon={pluginIcon(PLUGIN)} label="Hubspot" target={pluginView(PLUGIN, "main")} testId="nav-hubspot" count={running || undefined} />;
}

export const hubspotPlugin: Plugin = {
  id: PLUGIN,
  name: "Hubspot",
  description: "HubSpot CMS development: link your projects to folders, then run their scripts (dev server, watch, upload, deploy) in terminals you can type in, and HubSpot in a tab with one click between the live page, your local dev server and the editor.",
  version: "1.3.0",
  author: "Forgor",
  icon: Boxes,
  favicon: hubspotFavicon,
  builtIn: true,
  sidebar: () => <HubspotNavItem />,
  pages: {
    main: {
      useTab: () => ({ label: "Hubspot", icon: Boxes }),
      component: () => <HubspotPage />,
      useWorkSubject: useHubspotWorkSubject,
      tabMenu: [{ label: "Reload page", run: () => hubspotViewGo("reload"), reload: true }],
    },
  },
  settings: HubspotSettings,
  folderSection: FolderHubspot,
  useOverviewActions: useHubspotOverviewActions,
  start: () => {
    let stopped = false;
    let unlisten: (() => void) | null = null;
    // ⌘W and Forgor's other tab keys, pressed inside HubSpot's app.
    void onHubspotViewEvent((e) => {
      if (e.kind === "shortcut") void runShortcutById(e.id);
    }).then((un) => (stopped ? un() : (unlisten = un)));
    void startHubspotView().catch((err) => console.warn("Hubspot: couldn't start the HubSpot tab", err));
    const stop = startHubspot();
    return () => {
      stopped = true;
      unlisten?.();
      stop();
      void stopHubspotView().catch(() => {});
    };
  },
};
