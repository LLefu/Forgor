import { Fragment, useRef, type ReactNode } from "react";
import { LayoutGrid } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/menu";
import { cn } from "@/lib/utils";

export interface RailItem {
  id: string;
  name: string;
  /** An uploaded image (a folder icon), else the name's first two letters. */
  icon?: string | null;
  /** Tints the letters' tile (the folder's color). */
  color?: string | null;
  /** Shown in a corner (e.g. my open tickets there); 0/undefined: none. */
  count?: number;
  /** A pulsing green dot in the corner (something running there). */
  live?: boolean;
  /** Drawn instead of the icon or letters (the Overview's "No client"). */
  glyph?: ReactNode;
  /** A line above it (an entry that isn't a project, at the end). */
  separated?: boolean;
}

/** An entry in a project's right-click menu (after "Show only this project"). */
export interface RailAction {
  label: string;
  run: () => void;
  testId?: string;
}

/** "Acme website" → "AC": the first two letters or digits. */
export const railLetters = (name: string) => (name.match(/[\p{L}\p{N}]/gu) ?? ["?"]).slice(0, 2).join("").toUpperCase();

/**
 * A narrow column of projects on the left of a list page (Jira, Pull
 * requests): a click filters the list to that project (again: all), and
 * `onOpen` (a double-click) opens the project's own page. The double-click's
 * two clicks would toggle the filter twice, so the click waits for it.
 */
export function ProjectRail({
  items,
  selected,
  onSelect,
  onOpen,
  openHint,
  actions,
  single,
  testId,
}: {
  items: RailItem[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onOpen?: (id: string) => void;
  /** Tooltip line about the double-click ("Double-click: board"). */
  openHint?: string;
  /** More entries in a project's right-click menu (open the board, in a new tab, the folder…). */
  actions?: (id: string) => RailAction[];
  /** Always one project picked (Hubspot): no "All projects", a click just picks. */
  single?: boolean;
  testId?: string;
}) {
  const pending = useRef<number | null>(null);
  if (!items.length) return null;
  const click = (id: string) => {
    const select = () => onSelect(single ? id : selected === id ? null : id);
    if (!onOpen) return select();
    // Wait out a possible second click (a double-click opens instead).
    if (pending.current) window.clearTimeout(pending.current);
    pending.current = window.setTimeout(() => {
      pending.current = null;
      select();
    }, 220);
  };
  const open = (id: string) => {
    if (pending.current) window.clearTimeout(pending.current);
    pending.current = null;
    onOpen?.(id);
  };
  return (
    <nav className="w-14 shrink-0 self-stretch border-r" aria-label="Projects" data-testid={testId ?? "project-rail"}>
      <div className="sticky top-0 flex max-h-screen flex-col items-center gap-1.5 overflow-y-auto px-2 py-5">
        {!single && (
        <>
        <Tooltip content="All projects" side="right">
          <button
            className={cn(
              "flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring",
              selected === null && "bg-foreground/[0.07] text-foreground",
            )}
            onClick={() => onSelect(null)}
            aria-pressed={selected === null}
            aria-label="All projects"
            data-testid="rail-all"
          >
            <LayoutGrid className="size-4" />
          </button>
        </Tooltip>
        <div className="my-0.5 h-px w-6 shrink-0 bg-border" />
        </>
        )}
        {items.map((item) => (
          // Right-click: Forgor's menu, not the webview's image menu (the icon is an <img>).
          <Fragment key={item.id}>
          {item.separated && <div className="my-0.5 h-px w-6 shrink-0 bg-border" />}
          <ContextMenu>
            <Tooltip
              side="right"
              content={
                <span className="flex flex-col">
                  <span>{item.name}</span>
                  {openHint && <span className="opacity-70">{openHint}</span>}
                </span>
              }
            >
              <ContextMenuTrigger asChild>
                <button
                  className={cn(
                    "relative flex size-9 shrink-0 items-center justify-center rounded-md outline-none transition-[box-shadow,opacity] focus-visible:ring-2 focus-visible:ring-ring",
                    selected === item.id ? "ring-[1.5px] ring-foreground/70" : selected !== null && !single ? "opacity-55 hover:opacity-100" : "hover:ring-1 hover:ring-border",
                  )}
                  onClick={() => click(item.id)}
                  onDoubleClick={() => open(item.id)}
                  aria-pressed={selected === item.id}
                  aria-label={item.name}
                  data-testid="rail-item"
                  data-id={item.id}
                >
                  {item.glyph ? (
                    item.glyph
                  ) : item.icon ? (
                    <img src={item.icon} alt="" draggable={false} className="size-8 rounded object-contain" />
                  ) : (
                    <span
                      className="flex size-8 items-center justify-center rounded-md bg-muted text-[11px] font-semibold tracking-wide text-muted-foreground"
                      style={item.color ? { background: `color-mix(in srgb, ${item.color} 22%, transparent)`, color: item.color } : undefined}
                    >
                      {railLetters(item.name)}
                    </span>
                  )}
                  {item.live && (
                    <span className="absolute -right-1 -top-1 flex size-2.5">
                      <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />
                      <span className="relative inline-flex size-2.5 rounded-full border border-background bg-emerald-500" />
                    </span>
                  )}
                  {!!item.count && (
                    <span className="absolute -right-1.5 -top-1.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground tabular-nums">
                      {item.count > 99 ? "99+" : item.count}
                    </span>
                  )}
                </button>
              </ContextMenuTrigger>
            </Tooltip>
            <ContextMenuContent data-testid="rail-menu">
              {!single && (
                <ContextMenuItem onSelect={() => onSelect(selected === item.id ? null : item.id)} data-testid="rail-menu-filter">
                  {selected === item.id ? "Show all projects" : "Show only this project"}
                </ContextMenuItem>
              )}
              {(() => {
                const more = actions?.(item.id) ?? [];
                return more.length ? (
                  <>
                    {!single && <ContextMenuSeparator />}
                    {more.map((a) => (
                      <ContextMenuItem key={a.label} onSelect={a.run} data-testid={a.testId}>
                        {a.label}
                      </ContextMenuItem>
                    ))}
                  </>
                ) : null;
              })()}
            </ContextMenuContent>
          </ContextMenu>
          </Fragment>
        ))}
      </div>
    </nav>
  );
}
