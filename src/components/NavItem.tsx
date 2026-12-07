import { useUI, type View } from "@/app/store";
import { ViewWindowMenuItems } from "@/app/windowMenu";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/menu";
import { createContext, useContext, useEffect } from "react";
import { cn } from "@/lib/utils";
import { rememberNavItem } from "@/app/navPages";
import { Tooltip } from "@/components/ui/tooltip";

/** Inside the collapsed sidebar (the icon rail): entries draw as icons, with the label as a tooltip. */
export const NavCompactContext = createContext(false);
export const useNavCompact = () => useContext(NavCompactContext);

/** An entry in the sidebar (the app's pages, and plugins' via their `sidebar`). */
export function NavItem({
  icon: Icon,
  label,
  count,
  alert,
  hint,
  badge,
  target,
  testId,
  iconOnly,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  count?: number;
  alert?: boolean;
  hint?: string;
  badge?: React.ReactNode;
  target: View;
  /** Defaults to nav-<kind> (nav-<plugin>-<page> for a plugin page). */
  testId?: string;
  /** A small icon button with its label in a tooltip (the sidebar's bottom row: Settings, Plugins). */
  iconOnly?: boolean;
}) {
  const setView = useUI((s) => s.setView);
  const targetKey = JSON.stringify(target);
  // Search lists sidebar pages by the label they show.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => rememberNavItem(label, target), [label, targetKey]);
  const active = useUI((s) => !!s.view && (s.view.kind === "plugin" && target.kind === "plugin" ? s.view.plugin === target.plugin && s.view.page === target.page : s.view.kind === target.kind));
  const compact = useNavCompact();
  const testid = testId ?? (target.kind === "plugin" ? `nav-${target.plugin}-${target.page}` : `nav-${target.kind}`);
  if (iconOnly && !compact) {
    return (
      <WithWindowMenu target={target} testId={testid}>
        <Tooltip content={label}>
          <button
            onClick={() => setView(target)}
            aria-current={active ? "page" : undefined}
            aria-label={label}
            className={cn(
              "relative flex size-7 shrink-0 items-center justify-center rounded-md",
              active ? "bg-foreground/[0.07] text-foreground" : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
            )}
            data-testid={testid}
          >
            <Icon className="size-4" />
          </button>
        </Tooltip>
      </WithWindowMenu>
    );
  }
  if (compact) {
    return (
      <WithWindowMenu target={target} testId={testid}>
        <Tooltip content={count ? `${label} (${count})` : label} side="right">
          <button
            onClick={() => setView(target)}
            aria-current={active ? "page" : undefined}
            aria-label={label}
            className={cn(
              "relative flex size-9 items-center justify-center rounded-md",
              active ? "bg-foreground/[0.07] text-foreground" : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
            )}
            data-testid={testid}
          >
            <Icon className="size-[18px]" />
            {/* No numbers here (they covered the icon): a dot, the count is in the tooltip. A plugin's badge (something needs you) is an amber dot. */}
            {(!!badge || !!count) && (
              <span
                className={cn(
                  "absolute right-1.5 top-1.5 size-[7px] rounded-full ring-2 ring-sidebar",
                  badge ? "animate-pulse bg-amber-500" : alert ? "bg-destructive" : "bg-muted-foreground/70",
                )}
                data-testid={`${testid}-dot`}
              />
            )}
          </button>
        </Tooltip>
      </WithWindowMenu>
    );
  }
  return (
    <WithWindowMenu target={target} testId={testid}>
      <button
        onClick={() => setView(target)}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex h-7 w-full items-center gap-2 rounded-md px-2 text-[13px] font-medium",
          active ? "bg-foreground/[0.07] text-foreground" : "text-foreground/80 hover:bg-foreground/[0.04]",
        )}
        data-testid={testid}
      >
        <Icon className={cn("size-4", active ? "text-foreground" : "text-muted-foreground")} />
        <span className="flex-1 text-left">{label}</span>
        {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
        {badge}
        {!!count && (
          <span className={cn("text-[11.5px] tabular-nums", alert ? "text-destructive" : "text-muted-foreground")}>
            {count}
          </span>
        )}
      </button>
    </WithWindowMenu>
  );
}

/** Right-click: open the page in a new window, or move it to one of Forgor's other windows. */
function WithWindowMenu({ target, testId, children }: { target: View; testId: string; children: React.ReactElement }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ViewWindowMenuItems target={target} testId={testId} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
