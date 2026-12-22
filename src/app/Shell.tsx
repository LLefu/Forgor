import { useEffect } from "react";
import { MAIN_WINDOW, useUI } from "./store";
import { AppWindows, useHostWindow } from "./windows";
import { onAllWindows } from "./allWindows";
import { useMiddleClickLinks } from "./middleClick";
import { useIncomingLinks } from "./incomingLinks";
import { useNotificationClicks } from "@/features/notifications/open";
import { useAppLinks } from "./appLinks";
import { useCleanCopy } from "./cleanCopy";
import { Sidebar, SidebarRail } from "./Sidebar";
import { installPluginErrorListeners } from "@/plugins/listeners";
import { useShortcuts } from "@/features/shortcuts/all";
import { ShortcutsHelp } from "@/features/shortcuts/ShortcutsHelp";
import { TodoDetail } from "@/features/todos/TodoDetail";
import { NotificationsPanel } from "@/features/notifications/NotificationsPanel";
import { ActivityPanel } from "@/features/ai/AIActivity";
import { QuickAddDialog } from "@/features/todos/QuickAdd";
import { FolderPanel } from "@/features/folder/FolderPanel";
import { SearchOverlay } from "@/features/search/SearchOverlay";
import { AddColorDialogHost } from "@/components/ColorPicker";
import { AttachmentPickerHost } from "@/components/AttachmentPicker";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Platform } from "@/platform/types";
import { openLink } from "./links";
import { startUpdateChecks } from "./updates";
import { ConfirmDialogHost } from "@/components/ConfirmDialog";
import { FolderIconFromWebsiteHost } from "@/features/folder/FolderIconFromWebsite";
import { ToastHost } from "@/components/Toasts";
import { ZoomIndicator } from "./zoom";
import { startModels } from "./models";
import { PluginRuntime } from "@/plugins/registry";
import { WorkFocusProbe } from "@/features/workLog/FocusProbe";
import { DownloadNotices } from "@/features/downloads/DownloadNotices";
import { startWorkLog } from "./workLog";
import { startAppFocus } from "./appFocus";
import { startStoreChecks } from "@/plugins/store";
import { PluginPanelView } from "@/plugins/views";
import { Workspace } from "./Workspace";
import { useWindowDragging } from "./titleBar";
import { useSwipeNavigation } from "./swipeNav";
import { PluginInfoPanel } from "@/features/plugins/PluginInfoPanel";

export function Shell({ platform }: { platform: Platform }) {
  const goBack = useUI((s) => s.goBack);
  const sidebarHidden = useUI((s) => s.settings.sidebarHidden);

  // Keyboard shortcuts (the app's and plugins'; Settings → Shortcuts)
  useShortcuts();
  // macOS: the bars at the top move the window (no title bar row).
  useWindowDragging();
  // Two-finger swipes on a Mac trackpad: back / forward, like Chrome.
  useSwipeNavigation();
  // Middle click on a web link: a new tab (Forgor's pages and the sites' tabs).
  useMiddleClickLinks();
  useIncomingLinks();
  useNotificationClicks();
  useAppLinks();
  // Copying in dark mode: no light text colors in what other apps paste.
  useCleanCopy();

  // Mouse side buttons (button 3 = back, 4 = forward), like in a browser.
  useEffect(() => {
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      if (e.type === "mouseup") {
        if (e.button === 3) goBack();
        else useUI.getState().goForward();
      }
    };
    // In every window (tabs on a second monitor too).
    const stops = [onAllWindows("mousedown", onMouse), onAllWindows("mouseup", onMouse), onAllWindows("auxclick", onMouse)];
    return () => stops.forEach((stop) => stop());
  }, [goBack]);

  // External links clicked in the editor
  useEffect(() => {
    const onOpen = (e: Event) => void openLink((e as CustomEvent<string>).detail);
    window.addEventListener("open-external", onOpen);
    return () => window.removeEventListener("open-external", onOpen);
  }, []);

  // Desktop: look for updates in the background (installing is always manual)
  useEffect(() => startUpdateChecks(), []);

  // Errors nobody catches in a plugin's code switch that plugin off
  useEffect(() => installPluginErrorListeners(), []);

  // Plugin store: updates and plugins taken out of the store (shortly after start, then every 6 hours)
  useEffect(() => startStoreChecks(), []);

  // AI models: download progress (shared by meetings, writing tools…)
  useEffect(() => startModels(), []);

  // The work log: what the tab in front is about while the user is at the computer (app/workLog.ts)
  useEffect(() => startWorkLog(), []);

  // Timed refreshes of remote lists pause while no Forgor window is focused (app/appFocus.ts)
  useEffect(() => startAppFocus(), []);

  // The main window becomes the current one when clicked or focused (an extra window does the same for itself: windows.tsx).
  useEffect(() => {
    const focus = () => useUI.getState().focusWindow(MAIN_WINDOW);
    window.addEventListener("pointerdown", focus, true);
    window.addEventListener("focus", focus);
    return () => {
      window.removeEventListener("pointerdown", focus, true);
      window.removeEventListener("focus", focus);
    };
  }, []);
  const host = useHostWindow();

  return (
    <TooltipProvider>
      <div className="flex h-full gap-2 bg-sidebar p-2" data-window-drag-self>
        {sidebarHidden ? <SidebarRail /> : <Sidebar />}
        <Workspace platform={platform} windowId={MAIN_WINDOW} />
        <RightPanel windowId={MAIN_WINDOW} />
      </div>
      {host === MAIN_WINDOW && <Hosts />}
      {/* Windows of their own (tabs dragged out): split views and the right-hand panel, no sidebar. */}
      <AppWindows>
        {(id) => (
          <>
            <div className="flex h-full gap-2 bg-sidebar p-2" data-testid="app-window" data-window={id} data-window-drag-self>
              <Workspace platform={platform} windowId={id} />
              <RightPanel windowId={id} />
            </div>
            {host === id && <Hosts />}
          </>
        )}
      </AppWindows>
      {/* Enabled plugins: their startup work and dialogs */}
      <PluginRuntime />
      <WorkFocusProbe />
      <DownloadNotices />
    </TooltipProvider>
  );
}

/** Dialogs, the quick open and toasts: in the window last worked in (useHostWindow). */
function Hosts() {
  return (
    <>
      <QuickAddDialog />
      <SearchOverlay />
      <ShortcutsHelp />
      <ConfirmDialogHost />
      <FolderIconFromWebsiteHost />
      <AddColorDialogHost />
      <AttachmentPickerHost />
      <ToastHost />
      <ZoomIndicator />
    </>
  );
}

/**
 * Todo details, a plugin's info, a plugin's own panel, the open folder, or the
 * notifications / AI activity list: in the window it was opened from.
 */
function RightPanel({ windowId }: { windowId: string }) {
  const here = useUI((s) => s.panelWindow === windowId);
  return here ? <PanelContent /> : null;
}

function PanelContent() {
  const list = useUI((s) => s.listPanel);
  const todoId = useUI((s) => s.selectedTodoId);
  const folderId = useUI((s) => s.selectedFolderId);
  const pluginId = useUI((s) => s.selectedPluginId);
  const pluginPanel = useUI((s) => !!s.pluginPanel);
  if (list === "notifications") return <NotificationsPanel />;
  if (list === "activity") return <ActivityPanel />;
  if (todoId) return <TodoDetail />;
  if (pluginId) return <PluginInfoPanel key={pluginId} id={pluginId} />;
  if (pluginPanel) return <PluginPanelView />;
  if (folderId) return <FolderPanel id={folderId} />;
  return null;
}
