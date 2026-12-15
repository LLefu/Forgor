import { useEffect, useMemo } from "react";
import { Puzzle } from "lucide-react";
import { create } from "zustand";
import { useUI, type PluginView } from "@/app/store";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { Folder, Todo, TodoSource } from "@/data/types";
import { PageHeader } from "@/features/todos/TodosPage";
import { getPlugin, useEnabledPlugins } from "./registry";
import { openPluginSettings, reportPluginFault, usePluginEnabled } from "./host";
import type { NoteHeaderProps, OverviewRow, Plugin, PluginPage } from "./types";
import type { PluginRank } from "@/features/overview/work";
import { SafeIcon } from "./SafeIcon";
import { PluginBoundary } from "./Boundary";

/**
 * Where the app shows plugins' contributions. Only enabled plugins show up;
 * a tab of a disabled plugin's page stays (with a way to enable it).
 */

export function PluginPageView({ view }: { view: PluginView }) {
  const plugin = getPlugin(view.plugin);
  const enabled = usePluginEnabled(view.plugin);
  const page = plugin?.pages?.[view.page];
  if (!plugin || !page) return <Unavailable title="This page is gone" message="The plugin that made it isn't installed anymore, or no longer has this page." />;
  if (!enabled)
    return (
      <Unavailable title={plugin.name} message={`${plugin.name} is disabled. Its data is kept; enable it to see this page again.`}>
        <Button size="sm" variant="outline" onClick={() => openPluginSettings(plugin.id)}>
          Open in Plugins
        </Button>
      </Unavailable>
    );
  const Page = page.component;
  return (
    <PluginBoundary id={plugin.id} plugin={plugin.name}>
      <Page param={view.param} />
    </PluginBoundary>
  );
}

function Unavailable({ title, message, children }: { title: string; message: string; children?: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl pb-16">
      <PageHeader title={title} icon={<Puzzle className="size-5 text-muted-foreground" />} />
      <div className="mx-8 flex items-center gap-3 rounded border bg-muted/40 p-3 text-sm" data-testid="plugin-unavailable">
        <span className="flex-1">{message}</span>
        {children}
      </div>
    </div>
  );
}

const missingTab: PluginPage["useTab"] = () => ({ label: "Missing page", icon: Puzzle });

/** A plugin page's tab label and icon. Mount once per plugin page (the hook comes from the page). */
export function usePluginTab(view: PluginView) {
  const useTab = getPlugin(view.plugin)?.pages?.[view.page]?.useTab ?? missingTab;
  return useTab(view.param);
}

/** The open plugin panel (e.g. a Jira ticket), when its plugin is enabled. */
export function PluginPanelView() {
  const panel = useUI((s) => s.pluginPanel);
  const enabled = usePluginEnabled(panel?.plugin ?? "");
  const Panel = panel && enabled ? getPlugin(panel.plugin)?.panels?.[panel.panel] : undefined;
  if (!panel || !Panel) return null;
  // In a card like Forgor's own panels (2.0), whatever the plugin draws: a
  // panel made before then (a square `aside` with a left border) fits in too.
  return (
    <div className="plugin-panel panel-card flex min-h-0 shrink-0 overflow-hidden" data-testid="plugin-panel">
      <PluginBoundary id={panel.plugin} plugin={getPlugin(panel.plugin)?.name ?? panel.plugin}>
        <Panel key={`${panel.plugin}/${panel.panel}/${panel.param}`} param={panel.param} fromFolder={panel.fromFolder ?? null} />
      </PluginBoundary>
    </div>
  );
}

/** Enabled plugins with a sidebar entry, as `{ key: "plugin:<id>", node }` for the sidebar to put in its order. */
export function usePluginSidebarItems() {
  const plugins = useEnabledPlugins();
  return plugins
    .filter((p) => p.sidebar)
    .map((p) => {
      const Item = p.sidebar!;
      return {
        key: `plugin:${p.id}`,
        node: (
          <PluginBoundary key={p.id} id={p.id} plugin={p.name} quiet>
            <Item />
          </PluginBoundary>
        ),
      };
    });
}

/** Built-in plugins' rows at the bottom of the sidebar, above its buttons (`sidebarBottom`: the meeting bar). */
export function PluginSidebarBottom({ part = "sidebarBottom" }: { part?: "sidebarBottom" | "sidebarShelf" }) {
  const plugins = useEnabledPlugins();
  return (
    <>
      {plugins
        .filter((p) => p[part])
        .map((p) => {
          const Row = p[part]!;
          return (
            <PluginBoundary key={p.id} id={p.id} plugin={p.name} quiet>
              <Row />
            </PluginBoundary>
          );
        })}
    </>
  );
}

/** The tag of a todo a plugin made ("Slack", "Gmail"): its own label, else the plugin's name; the plugin's icon with it. */
export function TodoSourceTag({ source, className, iconOnly }: { source: TodoSource; className?: string; iconOnly?: boolean }) {
  const plugin = getPlugin(source.plugin);
  const label = source.label || plugin?.name || source.plugin;
  // Icon only (the Overview's rows): the name in a tooltip; without the plugin's icon, the name stays.
  if (iconOnly && plugin)
    return (
      <Tooltip content={`From ${label}`}>
        <span className={cn("inline-flex shrink-0 items-center self-center", className)} aria-label={`From ${label}`} data-testid="todo-source-tag">
          <SafeIcon plugin={plugin} className="size-3.5" />
        </span>
      </Tooltip>
    );
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1", className)} data-testid="todo-source-tag">
      {plugin && <SafeIcon plugin={plugin} className="size-3" />}
      {label}
    </span>
  );
}

/** Plugins' blocks in a todo's panel (`todoSection`), below its description. */
export function PluginTodoSections({ todo }: { todo: Todo }) {
  const plugins = useEnabledPlugins();
  return (
    <>
      {plugins.map((p) => {
        const Section = p.todoSection;
        return Section ? (
          <PluginBoundary key={p.id} id={p.id} plugin={p.name}>
            <Section todo={todo} />
          </PluginBoundary>
        ) : null;
      })}
    </>
  );
}

export function PluginFolderSections({ folder }: { folder: Folder }) {
  const plugins = useEnabledPlugins();
  return (
    <>
      {plugins.map((p) => {
        const Section = p.folderSection;
        return Section ? (
          <PluginBoundary key={p.id} id={p.id} plugin={p.name}>
            <Section folder={folder} />
          </PluginBoundary>
        ) : null;
      })}
    </>
  );
}

/** Plugins' sections at the top of the Overview's list (`overviewTop`); nothing without such a plugin. */
export function PluginOverviewTop({ client, folderIds }: { client: Folder | null; folderIds: string[] | null }) {
  const plugins = useEnabledPlugins().filter((p) => p.overviewTop);
  if (!plugins.length) return null;
  return (
    <div className="mb-4 space-y-3" data-testid="overview-plugin-top">
      {plugins.map((p) => {
        const Top = p.overviewTop!;
        return (
          <PluginBoundary key={p.id} id={p.id} plugin={p.name} quiet>
            <Top client={client} folderIds={folderIds} />
          </PluginBoundary>
        );
      })}
    </div>
  );
}

/** Built-in plugins' `overviewAssign`, by plugin id (only enabled ones). */
export function useOverviewAssigners(): Map<string, NonNullable<Plugin["overviewAssign"]>> {
  const plugins = useEnabledPlugins();
  return useMemo(() => new Map(plugins.filter((p) => p.overviewAssign).map((p) => [p.id, p.overviewAssign!])), [plugins]);
}

/** Plugins that rank the Overview's rows (`overviewPriority`): their id and the sort choice's name. */
export function usePriorityProviders(): { id: string; label: string }[] {
  return useEnabledPlugins()
    .filter((p) => p.overviewPriority)
    .map((p) => ({ id: p.id, label: p.overviewPriority!.label.slice(0, 30) }));
}

/** Each ranking plugin's latest answer (plugin id → row uid → rank), written by `PluginRankProbes`. */
export const usePluginRanks = create<{ ranks: Record<string, Record<string, PluginRank>> }>(() => ({ ranks: {} }));

/** Runs each ranking plugin's `useRanks` hook in a component of its own (fixed hook order, its own boundary). */
export function PluginRankProbes({ rows }: { rows: OverviewRow[] }) {
  const plugins = useEnabledPlugins().filter((p) => p.overviewPriority);
  return (
    <>
      {plugins.map((p) => (
        <PluginBoundary key={p.id} id={p.id} plugin={p.name} quiet>
          <RankProbe id={p.id} use={p.overviewPriority!.useRanks} rows={rows} />
        </PluginBoundary>
      ))}
    </>
  );
}

/** Wrongly shaped ranks are left out; labels and tooltips are cut short. */
export function cleanRanks(out: unknown): Record<string, PluginRank> {
  const ranks: Record<string, PluginRank> = {};
  if (!out || typeof out !== "object") return ranks;
  for (const [uid, v] of Object.entries(out as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const { rank, label, tooltip } = v as Record<string, unknown>;
    if (typeof rank !== "number" || !Number.isFinite(rank)) continue;
    ranks[uid] = { rank, label: typeof label === "string" && label.trim() ? label.trim().slice(0, 20) : null, tooltip: typeof tooltip === "string" && tooltip.trim() ? tooltip.trim().slice(0, 300) : null };
  }
  return ranks;
}

function RankProbe({ id, use, rows }: { id: string; use: NonNullable<Plugin["overviewPriority"]>["useRanks"]; rows: OverviewRow[] }) {
  const out = use(rows);
  const json = JSON.stringify(cleanRanks(out));
  useEffect(() => {
    const ranks = JSON.parse(json) as Record<string, PluginRank>;
    usePluginRanks.setState((s) => ({ ranks: { ...s.ranks, [id]: ranks } }));
  }, [id, json]);
  useEffect(
    () => () =>
      usePluginRanks.setState((s) => {
        const { [id]: _gone, ...rest } = s.ranks;
        return { ranks: rest };
      }),
    [id],
  );
  return null;
}

/**
 * Plugins' buttons for a client on the Overview page (`useOverviewActions`). Each plugin's hook runs in a
 * component of its own (fixed hook order), inside its boundary; wrongly shaped actions are left out.
 */
export function PluginOverviewActions({ folder, folderIds }: { folder: Folder; folderIds: string[] }) {
  const plugins = useEnabledPlugins();
  return (
    <>
      {plugins.map((p) =>
        p.useOverviewActions ? (
          <PluginBoundary key={p.id} id={p.id} plugin={p.name} quiet>
            <OverviewActions plugin={p} use={p.useOverviewActions} folder={folder} folderIds={folderIds} />
          </PluginBoundary>
        ) : null,
      )}
    </>
  );
}

function OverviewActions({ plugin, use, folder, folderIds }: { plugin: Plugin; use: NonNullable<Plugin["useOverviewActions"]>; folder: Folder; folderIds: string[] }) {
  const actions = use({ folder, folderIds });
  if (!Array.isArray(actions)) return null;
  return (
    <>
      {actions
        .filter((a) => a && typeof a.label === "string" && typeof a.run === "function")
        .map((a, i) => {
          // Its own icon, else the plugin's (its logo when Settings → Appearance says "Original").
          const icon = a.icon ? { ...plugin, icon: a.icon, favicon: undefined } : plugin;
          return (
            <Button
              key={`${a.label}-${i}`}
              size="sm"
              variant="outline"
              title={a.title}
              onClick={() => {
                try {
                  const r: unknown = a.run();
                  if (r instanceof Promise) r.catch((e) => reportPluginFault(plugin.id, e, "an Overview button"));
                } catch (e) {
                  reportPluginFault(plugin.id, e, "an Overview button");
                }
              }}
              data-testid="overview-action"
              data-plugin={plugin.id}
            >
              <SafeIcon plugin={icon} className="size-4" />
              <span className="max-w-48 truncate">{a.label}</span>
            </Button>
          );
        })}
    </>
  );
}


/** Plugins' parts of a note's top: `slot` "breadcrumb" (before the folder path), "actions" (buttons) or "top" (full width above the title, stacked). */
export function PluginNoteHeader({ slot, ...props }: NoteHeaderProps & { slot: "breadcrumb" | "actions" | "top" }) {
  const plugins = useEnabledPlugins();
  return (
    <>
      {plugins.map((p) => {
        const Part = p.noteHeader?.[slot];
        return Part ? (
          <PluginBoundary key={p.id} id={p.id} plugin={p.name} quiet>
            <Part {...props} />
          </PluginBoundary>
        ) : null;
      })}
    </>
  );
}
