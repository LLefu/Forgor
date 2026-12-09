import { Globe } from "lucide-react";
import { NavItem } from "@/components/NavItem";
import type { Plugin } from "../types";
import { pluginIcon, pluginView } from "../host";
import { fallbackTitle, hostOf } from "./address";
import { BrowserPage } from "./BrowserPage";
import { BrowserSettings } from "./BrowserSettings";
import { PAGE, PLUGIN, newTab, startBrowser, tabToShow, useBrowser } from "./state";

/**
 * Browser (plugin id `browser`): web pages in Forgor's tabs. Every browser tab
 * is a Forgor tab with a webview of its own (src-tauri/src/browser_view.rs),
 * on the system's web engine (WebKit on macOS, WebView2 on Windows), with its
 * own logins: not Safari's or Chrome's.
 */
function BrowserNavItem() {
  // Without a tab named, the page's `defaultParam` picks the one used last (or a new one).
  return <NavItem icon={pluginIcon(PLUGIN)} label="Browser" target={pluginView(PLUGIN, PAGE)} testId="nav-browser" />;
}

export const browserPlugin: Plugin = {
  id: PLUGIN,
  name: "Browser",
  description: "Web pages in Forgor's tabs: an address bar that also searches, back and forward, find on the page, downloads, zoom per site, and tablet and phone widths. It has its own logins (not your other browser's), and works in split views and windows of their own like any tab.",
  version: "1.0.0",
  author: "Forgor",
  icon: Globe,
  builtIn: true,
  sidebar: () => <BrowserNavItem />,
  pages: {
    [PAGE]: {
      useTab: (param) => {
        const url = useBrowser((s) => (param ? s.tabs[param]?.url : undefined) ?? "");
        const title = useBrowser((s) => (param ? s.tabs[param]?.title : undefined) ?? "");
        const image = useBrowser((s) => s.icons[hostOf(url)]);
        return { label: title || fallbackTitle(url), icon: Globe, image: image || undefined };
      },
      component: BrowserPage,
      defaultParam: tabToShow,
      // The + right after the browser tab that's shown.
      newTab: { label: "New browser tab", run: () => void newTab() },
    },
  },
  settings: BrowserSettings,
  shortcuts: [{ id: "new-tab", label: "New browser tab", keys: ["Mod+T"], run: () => void newTab() }],
  start: startBrowser,
};
