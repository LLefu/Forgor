import { Globe, VenetianMask } from "lucide-react";
import { NavItem } from "@/components/NavItem";
import type { Plugin } from "../types";
import { pluginIcon, pluginView } from "../host";
import { fallbackTitle, hostOf } from "./address";
import { BrowserPage } from "./BrowserPage";
import { BrowserSettings } from "./BrowserSettings";
import { FavouritesDialog, LibraryPage, SECTIONS, sectionIcon, sectionOf } from "./LibraryPage";
import { startDownloads } from "./downloads";
import { FolderDialog } from "./FolderDialog";
import { ClearDataDialog } from "./ClearDataDialog";
import { LIBRARY, PAGE, PLUGIN, SITE_NOTIFICATION, duplicateTab, frontTab, newPrivateTab, newTab, setTabMuted, openClearData, openLibrary, openStar, searchBrowser, startBrowser, tabToShow, toggleFavouritesBar, useBrowser, useBrowserWorkSubject } from "./state";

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
  description: "Web pages in Forgor's tabs: an address bar that also searches and suggests, favourites with a bar and folders, history, import from Chrome, Safari and Zen, most visited sites on the new tab page, back and forward with their page lists, find on the page, downloads, zoom per site, tablet, phone and responsive widths, the Web Inspector, private tabs, page dialogs and sign-in prompts, camera, microphone, location and notifications asked per site, a pop-up blocker, an ad blocker, error pages, and clearing browsing data. It has its own logins (not your other browser's), and works in split views and windows of their own like any tab.",
  version: "1.1.0",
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
        const priv = useBrowser((s) => !!(param && s.tabs[param]?.private));
        const playing = useBrowser((s) => !!(param && s.tabs[param]?.audible));
        const muted = useBrowser((s) => !!(param && s.tabs[param]?.muted));
        // The speaker shows while the page plays sound or is muted (Zen's way): a click mutes or unmutes it.
        const sound = param ? { playing, muted, toggle: () => setTabMuted(param, !muted) } : undefined;
        // A private tab shows the mask, never the site's icon.
        if (priv) return { label: title || (url ? fallbackTitle(url) : "Private tab"), icon: VenetianMask, sound };
        return { label: title || fallbackTitle(url), icon: Globe, image: image || undefined, sound };
      },
      component: BrowserPage,
      // Time in a tab is logged per site; a private tab's isn't logged.
      useWorkSubject: useBrowserWorkSubject,
      defaultParam: tabToShow,
      // The + right after the browser tab that's shown.
      newTab: { label: "New browser tab", run: () => void newTab() },
      tabMenu: (param) => {
        const tab = param ? useBrowser.getState().tabs[param] : undefined;
        if (!param || !tab) return [];
        return [
          { label: "Duplicate tab", run: () => duplicateTab(param) },
          { label: tab.muted ? "Unmute tab" : "Mute tab", run: () => setTabMuted(param, !tab.muted) },
        ];
      },
    },
    [LIBRARY]: {
      useTab: (param) => {
        const section = sectionOf(param);
        return { label: SECTIONS.find((s) => s.value === section)!.label, icon: sectionIcon(section) };
      },
      component: LibraryPage,
    },
  },
  // History refreshes itself (historyChanged): a note's autosave mustn't read it again.
  remoteQueries: ["browser-history"],
  searchResults: { title: "Browser", find: searchBrowser },
  hosts: [FavouritesDialog, FolderDialog, ClearDataDialog],
  settings: BrowserSettings,
  notifications: [{ kind: SITE_NOTIFICATION, label: "Site notifications", hint: "What sites you allowed want to tell you, while their tab is open. Allow or block a site with the lock in its address bar." }],
  shortcuts: [
    { id: "new-tab", label: "New browser tab", keys: ["Mod+T"], run: () => void newTab() },
    {
      id: "star",
      label: "Add the page to favourites",
      keys: ["Mod+D"],
      run: () => {
        const tab = frontTab();
        if (tab) openStar(tab);
      },
    },
    { id: "favourites-bar", label: "Show or hide the favourites bar", keys: ["Mod+Shift+B"], run: toggleFavouritesBar },
    { id: "history", label: "Browser history", keys: ["Mod+Y"], run: () => openLibrary("history") },
    { id: "downloads", label: "Downloads", keys: ["Mod+Alt+L"], run: () => openLibrary("downloads") },
    { id: "private-tab", label: "New private browser tab", keys: ["Mod+Shift+P"], run: () => void newPrivateTab() },
    { id: "clear-data", label: "Clear browsing data", keys: ["Mod+Shift+Backspace"], run: openClearData },
  ],
  start: () => {
    const stopBrowser = startBrowser();
    const stopDownloads = startDownloads();
    return () => {
      stopBrowser();
      stopDownloads();
    };
  },
};
