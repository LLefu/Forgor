import { useEffect, useMemo, useRef, useState } from "react";
import type { TreeApi } from "react-arborist";
import {
  ListTodo,
  Settings,
  FilePlus,
  FolderPlus,
  ChevronsDownUp,
  LocateFixed,
  Puzzle,
} from "lucide-react";
import { useResizableWidth } from "@/components/ResizeHandle";
import { useUI } from "./store";
import { useUpdates } from "./updates";
import { Download, ArrowLeft, ArrowRight, PanelLeftClose, LayoutDashboard, Eye, EyeOff } from "lucide-react";
import { useTodos } from "./queries";
import { Explorer, type TreeItem } from "@/features/explorer/Explorer";
import { useRootDropZone } from "@/features/explorer/move";
import { isOpen } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import * as notes from "@/data/notes";
import { useShortcutLabel } from "./shortcuts";
import { NavItem } from "@/components/NavItem";
import { NotificationsButton } from "@/features/notifications/NotificationsPanel";
import { AIActivity } from "@/features/ai/AIActivity";
import { useWaitingCount } from "@/features/overview/useWork";
import { usePluginSidebarItems } from "@/plugins/views";
import { moveKey, orderKeys } from "@/lib/sidebarOrder";

export function Sidebar() {
  const view = useUI((s) => s.view);
  const setView = useUI((s) => s.setView);
  const openQuickAdd = useUI((s) => s.openQuickAdd);
  const goBack = useUI((s) => s.goBack);
  const todoKeys = useShortcutLabel("new-todo");
  const sidebarKeys = useShortcutLabel("toggle-sidebar");
  const backKeys = useShortcutLabel("back");
  const forwardKeys = useShortcutLabel("forward");
  const goForward = useUI((s) => s.goForward);
  const canBack = useUI((s) => s.back.length > 0);
  const canForward = useUI((s) => s.forward.length > 0);
  const { data: todos = [] } = useTodos();
  const treeRef = useRef<TreeApi<TreeItem> | null>(null);
  const rootDrop = useRootDropZone(() => treeRef.current);

  const pluginItems = usePluginSidebarItems();
  const waitingCount = useWaitingCount();
  const openCount = useMemo(() => todos.filter((t) => isOpen(t) && !t.parentId).length, [todos]);

  const { width, handle } = useResizableWidth("sidebarWidth", { min: 200, max: 520, edge: "right" });

  /** New notes/folders/todos go into the folder whose panel is open, else the top level. */
  const currentFolderPath = async () => notes.folderPathForId(useUI.getState().selectedFolderId);
  const newTodo = () => {
    const folderId = useUI.getState().selectedFolderId;
    openQuickAdd(folderId ? { folderId } : {});
  };

  const newNote = async () => {
    const meta = await notes.createNote(await currentFolderPath());
    setView({ kind: "note", id: meta.id });
    useUI.getState().requestRename(`n:${meta.id}`);
  };
  const newFolder = async () => {
    const f = await notes.createFolder(await currentFolderPath());
    useUI.getState().requestRename(`f:${f.id}`);
  };

  return (
    <aside className="relative flex h-full shrink-0 flex-col border-r bg-sidebar" style={{ width }}>
      {handle}
      <div className="flex h-11 items-center justify-between px-2">
        <div className="flex items-center gap-1">
          <Tooltip content={`Back${backKeys ? ` (${backKeys})` : ""}`}>
            <Button size="icon" variant="ghost" onClick={goBack} disabled={!canBack} aria-label="Back" data-testid="nav-back">
              <ArrowLeft />
            </Button>
          </Tooltip>
          <Tooltip content={`Forward${forwardKeys ? ` (${forwardKeys})` : ""}`}>
            <Button size="icon" variant="ghost" onClick={goForward} disabled={!canForward} aria-label="Forward" data-testid="nav-forward">
              <ArrowRight />
            </Button>
          </Tooltip>
          <span className="ml-1 text-sm font-semibold tracking-tight">Forgor</span>
        </div>
        <div className="flex items-center">
          <Tooltip content={`Hide sidebar${sidebarKeys ? ` (${sidebarKeys})` : ""}`}>
            <Button size="icon" variant="ghost" onClick={() => void useUI.getState().updateSetting("sidebarHidden", true)} aria-label="Hide sidebar" data-testid="hide-sidebar">
              <PanelLeftClose />
            </Button>
          </Tooltip>
        </div>
      </div>

      <SortableNav
        items={[
          { key: "overview", node: <NavItem icon={LayoutDashboard} label="Overview" count={waitingCount} target={{ kind: "overview" }} testId="nav-overview" /> },
          { key: "all", node: <NavItem icon={ListTodo} label="Todos" count={openCount} target={{ kind: "all" }} /> },
          ...pluginItems,
        ]}
      />

      <div
        {...rootDrop.props}
        className={cn(
          "mx-2 mt-4 flex items-center justify-between rounded-sm pl-2 pr-0",
          rootDrop.over && "bg-accent ring-1 ring-inset ring-ring",
        )}
        data-testid="notes-header"
      >
        <span className={cn("text-[11px] font-semibold uppercase tracking-wider", rootDrop.over ? "text-accent-foreground" : "text-muted-foreground")}>
          {rootDrop.over ? "Move to top level" : "Notes"}
        </span>
        <div className="flex">
          <Tooltip content="New note">
            <Button size="icon-sm" variant="ghost" onClick={newNote} aria-label="New note">
              <FilePlus />
            </Button>
          </Tooltip>
          <Tooltip content="New folder">
            <Button size="icon-sm" variant="ghost" onClick={newFolder} aria-label="New folder">
              <FolderPlus />
            </Button>
          </Tooltip>
          <Tooltip content={`New todo${todoKeys ? ` (${todoKeys})` : ""}`}>
            <Button size="icon-sm" variant="ghost" onClick={newTodo} aria-label="New todo">
              <ListTodo />
            </Button>
          </Tooltip>
          <Tooltip content="Reveal the open note in the explorer">
            <Button
              size="icon-sm"
              variant="ghost"
              disabled={view?.kind !== "note"}
              onClick={() => view?.kind === "note" && useUI.getState().revealInExplorer(`n:${view.id}`)}
              aria-label="Reveal open note"
              data-testid="reveal-note"
            >
              <LocateFixed />
            </Button>
          </Tooltip>
          <Tooltip content="Collapse all">
            <Button size="icon-sm" variant="ghost" onClick={() => treeRef.current?.closeAll()} aria-label="Collapse all">
              <ChevronsDownUp />
            </Button>
          </Tooltip>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col px-2 pt-1">
        <Explorer treeRef={treeRef} />
      </div>

      <div className="space-y-px border-t px-2 py-2">
        <UpdateNotice />
        <NavItem icon={Puzzle} label="Plugins" target={{ kind: "plugins" }} />
        <AIActivity />
        <div className="flex items-center gap-1">
          <div className="min-w-0 flex-1">
            <NavItem icon={Settings} label="Settings" target={{ kind: "settings" }} />
          </div>
          <NotificationsButton />
        </div>
      </div>
    </aside>
  );
}

/** Holding the mouse on a sidebar page this long starts editing the sidebar (which pages show). */
const HOLD_MS = 1000;

/**
 * The sidebar's pages: drag to reorder (`settings.sidebarOrder`). Hold one for a
 * second to edit which show: each page gets an eye to hide or show
 * it (`settings.sidebarHiddenItems`), hidden ones come back dimmed while editing,
 * and Done (or Esc) ends it. While editing, clicking a page doesn't open it.
 */
function SortableNav({ items }: { items: { key: string; node: React.ReactNode }[] }) {
  const saved = useUI((s) => s.settings.sidebarOrder);
  const hidden = useUI((s) => s.settings.sidebarHiddenItems);
  const keys = items.map((i) => i.key);
  const order = orderKeys(keys, saved);
  const byKey = new Map(items.map((i) => [i.key, i.node]));
  const [dragging, setDragging] = useState<string | null>(null);
  const [target, setTarget] = useState<{ before: string | null } | null>(null);
  const [editing, setEditing] = useState(false);
  const hold = useRef<{ timer: number; x: number; y: number } | null>(null);
  const swallowClick = useRef(false);
  const shown = editing ? order : order.filter((k) => !hidden.includes(k));

  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setEditing(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editing]);

  const cancelHold = () => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
  };
  const startHold = (e: React.PointerEvent) => {
    if (e.button !== 0 || editing) return;
    cancelHold();
    const timer = window.setTimeout(() => {
      hold.current = null;
      swallowClick.current = true; // the click that ends this press must not open the page
      setEditing(true);
    }, HOLD_MS);
    hold.current = { timer, x: e.clientX, y: e.clientY };
  };
  const toggleHidden = (key: string) => {
    const next = hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key];
    void useUI.getState().updateSetting("sidebarHiddenItems", next);
  };

  const drop = () => {
    if (dragging && target) {
      const next = moveKey(order, dragging, target.before);
      if (next.join() !== order.join()) void useUI.getState().updateSetting("sidebarOrder", next);
    }
    setDragging(null);
    setTarget(null);
  };

  return (
    <>
      <nav
        className="space-y-px px-2"
        data-testid="sidebar-nav"
        data-editing={editing || undefined}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setTarget(null)}
      >
        {shown.map((key, i) => {
          const isHidden = hidden.includes(key);
          return (
            <div
              key={key}
              draggable
              data-nav-key={key}
              data-hidden={isHidden || undefined}
              onPointerDown={startHold}
              onPointerMove={(e) => hold.current && Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > 6 && cancelHold()}
              onPointerUp={cancelHold}
              onPointerLeave={cancelHold}
              onClickCapture={(e) => {
                if (!swallowClick.current && !editing) return;
                swallowClick.current = false;
                if ((e.target as HTMLElement).closest("[data-nav-eye]")) return;
                e.preventDefault();
                e.stopPropagation();
              }}
              onDragStart={(e) => {
                cancelHold();
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("application/x-forgor-nav", key);
                setDragging(key);
              }}
              onDragEnd={() => {
                setDragging(null);
                setTarget(null);
              }}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const r = e.currentTarget.getBoundingClientRect();
                const after = e.clientY > r.top + r.height / 2;
                setTarget({ before: after ? (shown[i + 1] ?? null) : key });
              }}
              onDrop={(e) => {
                e.preventDefault();
                drop();
              }}
              className={cn(
                "relative flex items-center",
                dragging === key && "opacity-40",
                target && dragging && target.before === key && "before:absolute before:inset-x-1 before:-top-px before:h-0.5 before:rounded before:bg-primary",
                target && dragging && target.before === null && i === shown.length - 1 && "after:absolute after:inset-x-1 after:-bottom-px after:h-0.5 after:rounded after:bg-primary",
              )}
            >
              <div className={cn("min-w-0 flex-1", editing && isHidden && "opacity-40")}>
                {byKey.get(key)}
              </div>
              {editing && (
                <button
                  type="button"
                  data-nav-eye
                  onClick={() => toggleHidden(key)}
                  aria-label={isHidden ? "Show in the sidebar" : "Hide from the sidebar"}
                  aria-pressed={isHidden}
                  title={isHidden ? "Show in the sidebar" : "Hide from the sidebar"}
                  className="ml-1 flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-3.5"
                  data-testid="nav-eye"
                >
                  {isHidden ? <EyeOff /> : <Eye />}
                </button>
              )}
            </div>
          );
        })}
      </nav>
      {editing && (
        <div className="px-2 pt-1.5">
          <Button size="sm" className="h-7 w-full" onClick={() => setEditing(false)} data-testid="nav-edit-done">
            Done
          </Button>
        </div>
      )}
    </>
  );
}

/** Shown only when a newer version exists; clicking opens Settings where you install it. */
function UpdateNotice() {
  const status = useUpdates((s) => s.status);
  const setView = useUI((s) => s.setView);
  if (status.kind !== "available" && status.kind !== "installing" && status.kind !== "ready") return null;
  const label = status.kind === "ready" ? "Restart to update" : status.kind === "installing" ? "Updating…" : `Update to ${status.update.version}`;
  return (
    <button
      onClick={() => setView({ kind: "settings" })}
      className="mb-1 flex h-7 w-full items-center gap-2 rounded bg-accent px-2 text-[13px] font-medium text-accent-foreground hover:bg-accent/80"
      data-testid="update-notice"
    >
      <Download className="size-4" />
      {label}
    </button>
  );
}
