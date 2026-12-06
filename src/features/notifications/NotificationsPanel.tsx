import { useEffect, useMemo, useState } from "react";
import { useNavCompact } from "@/components/NavItem";
import { segmentedItem, segmentedTrack } from "@/features/themes/Segmented";
import { formatDistanceToNowStrict } from "date-fns";
import { Bell, BellOff, Check, CheckCheck, ChevronRight, MoreHorizontal, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { useResizableWidth } from "@/components/ResizeHandle";
import { cn } from "@/lib/utils";
import { useUI } from "@/app/store";
import {
  clearNotifications,
  deleteNotifications,
  isUnseen,
  loadNotificationHistory,
  markNotificationsRead,
  markNotificationsSeen,
  setNotificationOn,
  useNotificationHistory,
  type NotificationTarget,
} from "@/app/notifications";
import { getPlugin } from "@/plugins/registry";
import { SafeIcon } from "@/plugins/SafeIcon";
import { groupBySource, toRows, type NotificationRow, type TargetHost } from "./group";

const host = (source: string): TargetHost => {
  const plugin = getPlugin(source);
  return { hasPanel: (n) => !!plugin?.panels?.[n], hasPage: (n) => !!plugin?.pages?.[n] };
};

/** Opens what a notification is about: its source's page (in a preview tab) and/or panel. */
function openTarget(source: string, t: NotificationTarget) {
  const ui = useUI.getState();
  if (t.page) ui.setView({ kind: "plugin", plugin: source, page: t.page, ...(t.pageParam ? { param: t.pageParam } : {}) }, { preview: true });
  if (t.panel && t.panelParam) ui.openPluginPanel({ plugin: source, panel: t.panel, param: t.panelParam, fromFolder: null });
}

/**
 * Sidebar, next to Settings: the bell. A dot while there are notifications
 * not yet seen in the list; a click shows the list in the right-hand panel.
 */
export function NotificationsButton() {
  const unseen = useNotificationHistory((s) => s.entries.some(isUnseen));
  const open = useUI((s) => s.listPanel === "notifications");
  const compact = useNavCompact();
  useEffect(() => {
    void loadNotificationHistory();
  }, []);
  return (
    <Tooltip content="Notifications" side={compact ? "right" : undefined}>
      <button
        onClick={() => useUI.getState().toggleListPanel("notifications")}
        className={cn("relative flex shrink-0 items-center", compact ? "size-9 [&>svg]:size-[18px]" : "size-7", "justify-center rounded-md text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground", open && "bg-foreground/[0.07] text-foreground")}
        aria-label={unseen ? "Notifications (new)" : "Notifications"}
        aria-pressed={open}
        data-testid="notifications-button"
        data-unread={unseen}
      >
        <Bell className="size-4" />
        {unseen && <span className="absolute right-1 top-1 size-2 rounded-full bg-primary ring-2 ring-sidebar" data-testid="notifications-unread" />}
      </button>
    </Tooltip>
  );
}

type Mode = "source" | "latest";
const MODE_KEY = "forgor.notifications.mode";

function useMode(): [Mode, (m: Mode) => void] {
  const [mode, setMode] = useState<Mode>(() => {
    try {
      return localStorage.getItem(MODE_KEY) === "latest" ? "latest" : "source";
    } catch {
      return "source";
    }
  });
  return [
    mode,
    (m) => {
      setMode(m);
      try {
        localStorage.setItem(MODE_KEY, m);
      } catch {
        // ignore
      }
    },
  ];
}

/**
 * The right-hand panel's notification list: grouped by where they came from
 * (each group collapsible, with its own mark read / clear / mute), several
 * about the same thing (comments on one ticket) as one row; or all of them
 * newest first. A notification stays highlighted until it's clicked or marked
 * read; having the list open clears the bell's dot.
 */
export function NotificationsPanel() {
  const { width, handle } = useResizableWidth("panelWidth", { min: 300, max: 720, edge: "left" });
  const entries = useNotificationHistory((s) => s.entries);
  const enabled = useUI((s) => s.settings.notificationsEnabled);
  const [mode, setMode] = useMode();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  // Everything shown has been seen (also what comes in while it's open).
  useEffect(() => {
    if (entries.some(isUnseen)) void markNotificationsSeen();
  }, [entries]);

  const groups = useMemo(() => groupBySource(entries, host), [entries]);
  const latest = useMemo(() => toRows(entries, host, false), [entries]);
  const unread = entries.filter((e) => !e.read);

  const toggle = (source: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (!next.delete(source)) next.add(source);
      return next;
    });

  return (
    <aside className="panel-card relative flex shrink-0 flex-col" style={{ width }} data-testid="notifications-panel">
      {handle}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b pl-4 pr-2">
        <span className="text-sm font-medium">Notifications</span>
        <div className="ml-auto flex items-center">
          <div className={cn(segmentedTrack, "mr-1")} role="radiogroup" aria-label="Show">
            {(["source", "latest"] as const).map((m) => (
              <button
                key={m}
                role="radio"
                aria-checked={mode === m}
                onClick={() => setMode(m)}
                className={segmentedItem(mode === m)}
                data-testid={`notifications-mode-${m}`}
              >
                {m === "source" ? "By source" : "Latest"}
              </button>
            ))}
          </div>
          <Tooltip content="Mark all as read">
            <Button size="icon" variant="ghost" disabled={!unread.length} onClick={() => void markNotificationsRead(unread.map((e) => e.id))} aria-label="Mark all as read" data-testid="notifications-read-all">
              <CheckCheck />
            </Button>
          </Tooltip>
          <Tooltip content="Clear all">
            <Button size="icon" variant="ghost" disabled={!entries.length} onClick={() => void clearNotifications()} aria-label="Clear all" data-testid="notifications-clear">
              <Trash2 />
            </Button>
          </Tooltip>
          <Button size="icon" variant="ghost" onClick={() => useUI.getState().closePanel()} aria-label="Close">
            <X />
          </Button>
        </div>
      </div>
      {!enabled && (
        <p className="border-b px-4 py-2 text-xs text-muted-foreground">
          Notifications are off.{" "}
          <button className="text-foreground underline-offset-2 hover:underline" onClick={() => useUI.getState().openSettings("notifications")}>
            Turn them on in Settings
          </button>
        </p>
      )}
      <div className="flex-1 overflow-y-auto pb-6">
        {entries.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">No notifications yet.</p>
        ) : mode === "latest" ? (
          <ul className="py-1">
            {latest.map((row) => (
              <Row key={row.entries[0].id} row={row} showSource />
            ))}
          </ul>
        ) : (
          groups.map((g) => (
            <section key={g.source} className="border-b last:border-b-0" data-testid="notification-group" data-source={g.source}>
              <GroupHeader source={g.source} unreadIds={g.rows.flatMap((r) => r.entries.filter((e) => !e.read).map((e) => e.id))} open={!collapsed.has(g.source)} onToggle={() => toggle(g.source)} />
              {!collapsed.has(g.source) && (
                <ul className="pb-1">
                  {g.rows.map((row) => (
                    <Row key={row.entries[0].id} row={row} />
                  ))}
                </ul>
              )}
            </section>
          ))
        )}
      </div>
    </aside>
  );
}

function GroupHeader({ source, unreadIds, open, onToggle }: { source: string; unreadIds: string[]; open: boolean; onToggle: () => void }) {
  const plugin = getPlugin(source);
  const muted = useUI((s) => s.settings.notificationsMuted);
  const kinds = plugin?.notifications ?? [];
  return (
    <div className="group/header sticky top-0 z-10 flex h-9 items-center gap-1 bg-background pl-2 pr-2">
      <button className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1 text-left hover:bg-muted/60" onClick={onToggle} aria-expanded={open} data-testid="notification-group-toggle">
        <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        {plugin ? <SafeIcon plugin={plugin} className="size-4 shrink-0 text-muted-foreground" /> : <Bell className="size-4 shrink-0 text-muted-foreground" />}
        <span className="truncate text-[13px] font-medium">{plugin?.name ?? source}</span>
        {unreadIds.length > 0 && (
          <span className="shrink-0 rounded-full bg-primary/15 px-1.5 text-[11px] font-medium tabular-nums text-primary" data-testid="notification-group-unread">
            {unreadIds.length}
          </span>
        )}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label={`${plugin?.name ?? source}: more`} data-testid="notification-group-menu">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={!unreadIds.length} onSelect={() => void markNotificationsRead(unreadIds)}>
            <CheckCheck /> Mark as read
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void clearNotifications(source)} data-testid="notification-group-clear">
            <Trash2 /> Clear
          </DropdownMenuItem>
          {kinds.length > 0 && <DropdownMenuSeparator />}
          {kinds.map((k) => {
            const on = !muted.includes(`${source}:${k.kind}`);
            return (
              <DropdownMenuItem key={k.kind} onSelect={() => void setNotificationOn(source, k.kind, !on)} data-testid="notification-kind-toggle" data-on={on}>
                {on ? <Check /> : <BellOff />}
                <span className={cn(!on && "text-muted-foreground")}>{k.label}</span>
              </DropdownMenuItem>
            );
          })}
          {plugin && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => useUI.getState().openPluginInfo(source)}>More notification settings…</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** One notification, or several about the same thing (the newest one shown, with how many). */
function Row({ row, showSource = false }: { row: NotificationRow; showSource?: boolean }) {
  const e = row.entries[0];
  const plugin = showSource ? getPlugin(e.source) : undefined;
  const ids = row.entries.map((x) => x.id);
  const click = () => {
    void markNotificationsRead(ids);
    if (row.target) openTarget(e.source, row.target);
  };
  return (
    <li className="group relative">
      <button
        onClick={click}
        className={cn("flex w-full items-start gap-2.5 py-2 pl-4 pr-9 text-left hover:bg-muted", row.unread > 0 && "bg-accent/50", !showSource && "pl-9")}
        data-testid="notification-entry"
        data-unread={row.unread > 0}
      >
        {showSource && (plugin ? <SafeIcon plugin={plugin} className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : <Bell className="mt-0.5 size-4 shrink-0 text-muted-foreground" />)}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className={cn("truncate text-[13px]", row.unread > 0 && "font-medium")}>{e.title}</span>
            {row.entries.length > 1 && (
              <span className="shrink-0 rounded bg-muted px-1 text-[11px] tabular-nums text-muted-foreground" title={`${row.entries.length} notifications about this`} data-testid="notification-count">
                ×{row.entries.length}
              </span>
            )}
          </span>
          <span className="line-clamp-2 text-xs text-muted-foreground">{e.body}</span>
          <span className="mt-0.5 block text-[11px] text-muted-foreground">{formatDistanceToNowStrict(new Date(e.at), { addSuffix: true })}</span>
        </span>
        {row.unread > 0 && <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary group-hover:invisible" aria-label="Unread" />}
      </button>
      <button
        onClick={() => void deleteNotifications(ids)}
        className="absolute right-2 top-2 hidden size-6 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground group-hover:flex"
        aria-label={row.entries.length > 1 ? "Delete these notifications" : "Delete notification"}
        data-testid="notification-delete"
      >
        <X className="size-3.5" />
      </button>
    </li>
  );
}
