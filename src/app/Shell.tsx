import { useEffect } from "react";
import { useUI } from "./store";
import { Sidebar } from "./Sidebar";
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
import { applyHotkey, listenForPopupRequests } from "./hotkey";
import { emitChange } from "@/data/context";
import { syncVault } from "@/data/notes";
import { openExternal } from "@/platform/os";
import { startUpdateChecks } from "./updates";
import { ConfirmDialogHost } from "@/components/ConfirmDialog";
import { FolderIconFromWebsiteHost } from "@/features/folder/FolderIconFromWebsite";
import { ToastHost } from "@/components/Toasts";
import { ZoomIndicator } from "./zoom";
import { startModels } from "./models";
import { PluginRuntime } from "@/plugins/registry";
import { startStoreChecks } from "@/plugins/store";
import { PluginPanelView } from "@/plugins/views";
import { Workspace } from "./Workspace";
import { PluginInfoPanel } from "@/features/plugins/PluginInfoPanel";

export function Shell({ platform }: { platform: Platform }) {
  const setView = useUI((s) => s.setView);
  const openTodo = useUI((s) => s.openTodo);
  const goBack = useUI((s) => s.goBack);
  const hotkey = useUI((s) => s.settings.hotkey);
  const sidebarHidden = useUI((s) => s.settings.sidebarHidden);

  // Keyboard shortcuts (the app's and plugins'; Settings → Shortcuts)
  useShortcuts();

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
    window.addEventListener("mousedown", onMouse);
    window.addEventListener("mouseup", onMouse);
    window.addEventListener("auxclick", onMouse);
    return () => {
      window.removeEventListener("mousedown", onMouse);
      window.removeEventListener("mouseup", onMouse);
      window.removeEventListener("auxclick", onMouse);
    };
  }, [goBack]);

  // External links clicked in the editor
  useEffect(() => {
    const onOpen = (e: Event) => void openExternal((e as CustomEvent<string>).detail);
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

  // Desktop: global shortcut + requests from the popup window
  useEffect(() => {
    if (platform.kind !== "tauri") return;
    applyHotkey(hotkey).catch((err) => console.warn("Could not register global shortcut", err));
    return listenForPopupRequests({
      openNote: (id) => setView({ kind: "note", id }),
      openTodo: (id) => openTodo(id),
      dataChanged: () => {
        void syncVault();
        emitChange("todos", "notes", "folders");
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [platform.kind]);

  return (
    <TooltipProvider>
      <div className="flex h-full">
        {!sidebarHidden && <Sidebar />}
        <Workspace platform={platform} />
        <RightPanel />
      </div>
      <QuickAddDialog />
      <SearchOverlay />
      <ShortcutsHelp />
      <ConfirmDialogHost />
      <FolderIconFromWebsiteHost />
      <AddColorDialogHost />
      <AttachmentPickerHost />
      <ToastHost />
      <ZoomIndicator />
      {/* Enabled plugins: their startup work and dialogs */}
      <PluginRuntime />
    </TooltipProvider>
  );
}

/** Todo details, a plugin's info, a plugin's own panel, the open folder, or the notifications / AI activity list. */
function RightPanel() {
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
