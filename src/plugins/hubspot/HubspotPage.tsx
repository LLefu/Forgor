import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  Bug,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  ExternalLink,
  Eye,
  FolderPlus,
  Globe,
  Laptop,
  Loader2,
  Monitor,
  MoreHorizontal,
  MousePointerSquareDashed,
  Scaling,
  Smartphone,
  Tablet,
  PencilLine,
  ChevronRight,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Rocket,
  Search,
  Square,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { useFolders } from "@/app/queries";
import { effectiveFolderColor } from "@/lib/folderColors";
import { basename } from "@/lib/paths";
import { openPluginSettings } from "../host";
import { ProjectRail, type RailItem } from "@/components/ProjectRail";
import { useUI } from "@/app/store";
import type { Folder } from "@/data/types";
import { useWebviewPlacement } from "@/components/useWebviewPlacement";
import { isTauri } from "@/platform/env";
import { openExternal } from "@/platform/os";
import { hideHubspotView, hubspotScrollbarWidth, hubspotViewDevtools, hubspotViewGo, placeHubspotView, type HubProject, type TermSession } from "@/platform/hubspot";
import { cn } from "@/lib/utils";
import { showError } from "@/components/Toasts";
import { isMac } from "@/lib/keys";
import { APP_PLACES, DEFAULT_PLACES, appPortal, previewOf, appUrl, bustCache, hasParam, modeOf, normalizeAddress, projectUrl, withParam, type Mode } from "./links";
import { ENVS, guessEnvs } from "./envs";
import { accountLabel, actionsOf, findAccount, groupActions, type Action, type Group } from "./scripts";
import { Terminal } from "./Terminal";
import { HubdbMenu } from "./Hubdb";
import {
  appFor,
  closeFind,
  closeSession,
  envAccount,
  envAction,
  envTitle,
  findAgain,
  followAddress,
  goLocal,
  goPageView,
  goSite,
  pageViewOf,
  refreshPage,
  type PageView,
  type ShownPage,
  openFind,
  openPanel,
  openUrl,
  PLUGIN,
  projectEnv,
  projectName,
  runAction,
  runEnvAction,
  runningIn,
  saveProjectSettings,
  cancelSwitch,
  cliEnv,
  envBlocked,
  pickProject,
  switchToProject,
  unlinkProject,
  setEnv,
  setFindText,
  setPanelHeight,
  setPlaces,
  showTerminal,
  stopSession,
  useHubspot,
  usePanel,
  useSelectedProject,
  setDevice,
  useDevice,
  setResponsiveSize,
  RESPONSIVE_MIN,
  DEVICE_WIDTH,
  type Device,
} from "./state";
import { onAllWindows } from "@/app/allWindows";

/**
 * The Hubspot page: your HubSpot projects on the left; on the right a bar
 * (environment, address, Local, Edit / Preview / Live), HubSpot's places for the
 * account you're in, the tab (a child webview), and the project's scripts
 * with their terminals below.
 */
export function HubspotPage() {
  const project = useSelectedProject();
  // Re-render when settings, accounts or the sandbox change (the helpers read the store).
  useHubspot((s) => s.settings);
  useHubspot((s) => s.accounts);
  useHubspot((s) => s.sandbox);
  useEffect(followAddress, []);
  useFindKeys();
  return (
    <div className="flex h-full min-h-0" data-testid="hubspot-page">
      <ProjectList />
      <div className="@container flex min-w-0 flex-1 flex-col overflow-hidden">
        <Toolbar project={project} />
        <NoProjects />
        <Places project={project} />
        <FindBar />
        <Browser />
        <ScriptsPanel project={project} />
      </div>
      <SwitchProjectDialog />
    </div>
  );
}

// ------------------------------------------------------------------ projects

/** The linked projects (one per folder link), with their folder: the rail's entries. */
function useLinkedProjects() {
  const projects = useHubspot((s) => s.projects);
  const links = useHubspot((s) => s.links);
  const settings = useHubspot((s) => s.settings);
  const { data: folders = [] } = useFolders();
  return useMemo(() => {
    const out: { project: HubProject; folder: Folder }[] = [];
    for (const [folderId, paths] of Object.entries(links)) {
      const folder = folders.find((f) => f.id === folderId);
      if (!folder) continue;
      for (const path of paths) {
        const project = projects.find((p) => p.path === path);
        if (project && !out.some((x) => x.project.path === path)) out.push({ project, folder });
      }
    }
    return out.sort((a, b) => basename(a.folder.path).localeCompare(basename(b.folder.path)) || projectName(a.project, settings).localeCompare(projectName(b.project, settings)));
  }, [links, folders, projects, settings]);
}

/** The linked projects as a rail (like Jira's and Bitbucket's): the folder's icon, else two letters in its color. */
function ProjectList() {
  const rows = useLinkedProjects();
  const selected = useHubspot((s) => s.selected);
  const sessions = useHubspot((s) => s.sessions);
  const { data: folders = [] } = useFolders();
  const items: RailItem[] = rows.map(({ project, folder }) => ({
    id: project.path,
    name: `${projectName(project)} · ${basename(folder.path)} · ${project.kind === "react" ? "React" : "HubL"}${project.branch ? ` · ${project.branch}` : ""}`,
    icon: folder.icon ?? null,
    color: effectiveFolderColor(folder.id, folders),
    live: runningIn(project.path, sessions).length > 0,
  }));
  const folderOf = (path: string) => rows.find((r) => r.project.path === path)?.folder;
  const [settingsOf, setSettingsOf] = useState<string | null>(null);
  return (
    <>
    <ProjectRail
      items={items}
      selected={selected}
      onSelect={(id) => id && pickProject(id)}
      single
      actions={(path) => {
        const folder = folderOf(path);
        const settings = { label: "Project settings…", run: () => setSettingsOf(path), testId: "rail-menu-settings" };
        return folder
          ? [
              settings,
              { label: "Show folder", run: () => useUI.getState().openFolder(folder.id), testId: "rail-menu-folder" },
              { label: "Unlink from the folder", run: () => void unlinkProject(folder.id, path), testId: "rail-menu-unlink" },
            ]
          : [settings];
      }}
      testId="hubspot-projects"
    />
    <ProjectSettingsDialog path={settingsOf} onClose={() => setSettingsOf(null)} />
    </>
  );
}

/** Nothing linked yet: how to link a project. */
function NoProjects() {
  const loaded = useHubspot((s) => s.loaded);
  const roots = useHubspot((s) => s.roots);
  const count = useHubspot((s) => s.projects.length);
  const rows = useLinkedProjects();
  if (!loaded || rows.length) return null;
  return (
    <div className="flex shrink-0 items-center gap-3 border-b bg-muted/40 px-3 py-2 text-xs text-muted-foreground" data-testid="hubspot-no-projects">
      <Boxes className="size-4 shrink-0" />
      <span className="flex-1">
        <span className="font-medium text-foreground">No projects assigned.</span>{" "}
        {roots.length
          ? `Select a folder and link a HubSpot project in its panel (${count === 1 ? "1 project" : `${count} projects`} found to pick from).`
          : "First pick the folder your HubSpot projects are in, then select a folder and link a project in its panel."}
      </span>
      {!roots.length && (
        <Button size="sm" variant="outline" onClick={() => openPluginSettings(PLUGIN)}>
          <FolderPlus /> Pick projects folder
        </Button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ the bar above the tab

const VIEWS: { view: PageView; label: string; icon: typeof Globe }[] = [
  { view: "edit", label: "Edit", icon: PencilLine },
  { view: "preview", label: "Preview", icon: Eye },
  { view: "live", label: "Live", icon: Globe },
];

/** Why a page view button can't be used now (null: it can). */
function viewBlocked(view: PageView, page: ShownPage | null): string | null {
  if (!page?.ref) return page?.busy ? "Finding out which HubSpot page this is…" : "Open a HubSpot page first (in the editor, or on the site)";
  if (view === "edit") return null;
  if (page.busy) return "Asking HubSpot about this page…";
  if (page.error) return `HubSpot didn't say: ${page.error}`;
  if (view === "preview") return page.details?.previewUrl ? null : "HubSpot gave no preview for this page";
  if (!page.details?.published) return "This page isn't published";
  return page.details.url ? null : "HubSpot gave no address for this page";
}

const VIEW_HINT: Record<PageView, string> = {
  edit: "This page in HubSpot's editor",
  preview: "The draft as the editor shows it (hs_preview)",
  live: "The published page",
};

function Toolbar({ project }: { project: HubProject | null }) {
  const url = useHubspot((s) => s.url);
  const loading = useHubspot((s) => s.loading);
  const page = useHubspot((s) => s.page);
  const mode = modeOf(url);
  const shown = pageViewOf(page);
  const [text, setText] = useState(url ?? "");
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(url ?? "");
  }, [url, editing]);
  const react = project?.kind === "react";
  const devServer = project ? groupActions(actionsOf(project)).dev : null;
  const onSite = mode === "live" || mode === "local";
  const toggle = (key: string) => url && openUrl(withParam(url, key, !hasParam(url, key)));
  const tools: Tool[] = [
    { label: onSite ? "Debug: unminified, uncached, with HubSpot's debug output (hsDebug)" : "Debug (open a page of the site first)", short: "Debug (hsDebug)", icon: Bug, pressed: !!url && hasParam(url, "hsDebug"), disabled: !onSite, run: () => toggle("hsDebug"), testId: "hubspot-debug" },
    { label: mode === "editor" ? "Developer mode in the editor (developerMode)" : "Developer mode (open the editor first)", short: "Developer mode", icon: Code2, pressed: !!url && hasParam(url, "developerMode"), disabled: mode !== "editor", run: () => toggle("developerMode"), testId: "hubspot-devmode" },
    { label: "Load again past HubSpot's cache (hsCacheBuster)", short: "Load past the cache", icon: Zap, disabled: mode !== "live", run: () => url && openUrl(bustCache(url)), testId: "hubspot-cache" },
    { label: "Open in the browser", short: "Open in the browser", icon: ExternalLink, disabled: !url, run: () => url && void openExternal(url), testId: "hubspot-external" },
  ];
  return (
    // Never wider than the page: what doesn't fit scrolls within the bar (a wider page scrolled sideways without the webview).
    <div className="flex h-10 min-w-0 shrink-0 items-center gap-1 overflow-x-auto border-b px-2 [scrollbar-width:none]" data-testid="hubspot-toolbar">
      <IconButton label="Back" onClick={() => void hubspotViewGo("back")}>
        <ArrowLeft />
      </IconButton>
      <IconButton label="Forward" onClick={() => void hubspotViewGo("forward")}>
        <ArrowRight />
      </IconButton>
      <IconButton label="Reload" onClick={() => void hubspotViewGo("reload")}>
        {loading ? <Loader2 className="animate-spin" /> : <RotateCw />}
      </IconButton>
      {project && <EnvSwitch project={project} />}
      <form
        className="mx-1 flex min-w-36 flex-1 items-center gap-2 rounded-md border bg-muted/40 px-2 focus-within:ring-2 focus-within:ring-ring"
        onSubmit={(e) => {
          e.preventDefault();
          const next = normalizeAddress(text);
          if (next) openUrl(next);
          (document.activeElement as HTMLElement | null)?.blur();
        }}
      >
        <ModeChip mode={previewOf(url) !== null ? "preview" : mode} />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={(e) => {
            setEditing(true);
            e.target.select();
          }}
          onBlur={() => setEditing(false)}
          spellCheck={false}
          placeholder="Address"
          className="h-7 min-w-0 flex-1 bg-transparent text-xs outline-none"
          aria-label="Address"
          data-testid="hubspot-address"
        />
      </form>
      {react && project && (
        <Tooltip content="The local dev server, hslocal.net:3000 (started first when it isn't running)">
          <Button
            size="sm"
            variant="outline"
            className={cn("h-7 shrink-0 px-2 text-xs", mode === "local" && "bg-sky-500/15 text-sky-700 dark:text-sky-300")}
            aria-pressed={mode === "local"}
            onClick={() => void goLocal(project, devServer)}
            data-testid="hubspot-local"
          >
            <Laptop />
            <span className="hidden @3xl:inline">Local</span>
          </Button>
        </Tooltip>
      )}
      <div className="flex shrink-0 items-center rounded-md border p-0.5" role="group" aria-label="This page" data-testid="hubspot-views">
        {VIEWS.map((v) => {
          const blocked = viewBlocked(v.view, page);
          return (
            <Tooltip key={v.view} content={blocked ?? VIEW_HINT[v.view]}>
              <span>
                <button
                  onClick={() => goPageView(v.view)}
                  disabled={!!blocked}
                  className={cn(
                    "flex h-6 items-center gap-1 rounded px-2 text-xs font-medium transition-colors disabled:opacity-40",
                    shown === v.view ? "bg-primary text-primary-foreground" : "text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground",
                  )}
                  aria-pressed={shown === v.view}
                  aria-label={v.label}
                  data-testid={`hubspot-view-${v.view}`}
                >
                  <v.icon className="size-3.5" />
                  <span className="hidden @3xl:inline">{v.label}</span>
                </button>
              </span>
            </Tooltip>
          );
        })}
        {page?.ref && (
          <Tooltip content="Ask HubSpot again (after publishing)">
            <button className="flex h-6 items-center rounded px-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Ask HubSpot again" onClick={refreshPage}>
              {page.busy ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
            </button>
          </Tooltip>
        )}
      </div>
      <DeviceSwitch />
      <IconButton label="Inspect the page (Web Inspector: elements, console, network)" disabled={!url} onClick={() => void hubspotViewDevtools().catch((e) => showError(e, "Couldn't open the inspector"))} testId="hubspot-inspect">
        <MousePointerSquareDashed />
      </IconButton>
      {tools.map((t) => (
        <IconButton key={t.testId} label={t.label} pressed={t.pressed} disabled={t.disabled} onClick={t.run} testId={t.testId} className="hidden @4xl:inline-flex">
          <t.icon />
        </IconButton>
      ))}
      <ToolsMenu tools={tools} />
    </div>
  );
}

const DEVICES: { device: Device; label: string; icon: typeof Monitor }[] = [
  { device: "desktop", label: "Desktop: the whole width", icon: Monitor },
  { device: "tablet", label: `Tablet: ${DEVICE_WIDTH.tablet} px wide`, icon: Tablet },
  { device: "phone", label: `Phone: ${DEVICE_WIDTH.phone} px wide`, icon: Smartphone },
  { device: "responsive", label: "Responsive: any size, drag its edges", icon: Scaling },
];

/** Desktop | Tablet | Phone: the width the page in the tab gets. */
function DeviceSwitch() {
  const device = useDevice((s) => s.device);
  return (
    <div className="flex shrink-0 items-center rounded-md border p-0.5" role="group" aria-label="Width" data-testid="hubspot-device">
      {DEVICES.map((d) => (
        <Tooltip key={d.device} content={d.label}>
          <button
            onClick={() => setDevice(d.device)}
            className={cn(
              "flex h-6 items-center rounded px-1.5 transition-colors",
              device === d.device ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
            aria-pressed={device === d.device}
            aria-label={d.device[0].toUpperCase() + d.device.slice(1)}
            data-testid={`hubspot-device-${d.device}`}
          >
            <d.icon className="size-3.5" />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

/** Sandbox | Accept | Prod: the HubSpot CLI's account for this project (switching runs `hs account use`). */
function EnvSwitch({ project }: { project: HubProject }) {
  const switching = useHubspot((s) => s.switching === project.path);
  const onCli = cliEnv(project);
  const current = projectEnv(project);
  return (
    <div className="ml-1 flex shrink-0 items-center rounded-md border p-0.5" role="group" aria-label="Environment" data-testid="hubspot-env">
      {ENVS.map(({ env, label }) => {
        const blocked = envBlocked(project, env);
        const active = current === env;
        return (
          <Tooltip
            key={env}
            content={
              blocked ??
              `${envTitle(project, env)}${active ? (onCli ? " · the HubSpot CLI's account now" : " · the HubSpot CLI is on another account: click to switch") : ` · click to switch the HubSpot CLI (${project.accountsFrom === "project" ? "npx hs accounts use" : "hs account use"}) and go there`}`
            }
          >
            <span>
              <button
                onClick={() => void setEnv(project, env)}
                disabled={!!blocked || switching}
                className={cn(
                  "flex h-6 items-center gap-1 rounded px-2 text-xs font-medium transition-colors disabled:cursor-default",
                  active && onCli ? (env === "prod" ? "bg-destructive text-white" : env === "accept" ? "bg-amber-500 text-white" : "bg-emerald-600 text-white") : active ? "ring-1 ring-inset ring-border text-foreground" : "text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground",
                  blocked && "opacity-40",
                )}
                aria-pressed={active && !!onCli}
                data-testid={`hubspot-env-${env}`}
              >
                {switching && active && <Loader2 className="size-3 animate-spin" />}
                {label}
              </button>
            </span>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** A project picked while the HubSpot CLI is on another project's account: switch, and to which environment? */
function SwitchProjectDialog() {
  const path = useHubspot((s) => s.askSwitch);
  const project = useHubspot((s) => s.projects.find((p) => p.path === path) ?? null);
  useHubspot((s) => s.settings);
  const now = project ? findAccount(project, null) : null;
  return (
    <Dialog open={!!project} onOpenChange={(open) => !open && cancelSwitch()}>
      {project && (
        <DialogContent title={`Switch to ${projectName(project)}?`} className="top-1/2 w-[440px] -translate-y-1/2" data-testid="hubspot-switch-dialog">
          <p className="text-sm text-muted-foreground">
            The HubSpot CLI{project.accountsFrom === "project" ? " in this project" : ""} is on <span className="font-medium text-foreground">{now ? accountLabel(now) : "another account"}</span>. Which environment should it switch to?
          </p>
          <div className="mt-3 overflow-hidden rounded-md border">
            {ENVS.map(({ env, label }) => {
              const blocked = envBlocked(project, env);
              const id = envAccount(project, env);
              const account = id !== null ? project.accounts.find((a) => a.id === id) : undefined;
              return (
                <button
                  key={env}
                  disabled={!!blocked}
                  onClick={() => void switchToProject(project.path, env)}
                  title={blocked ?? undefined}
                  className="group flex w-full items-center gap-3 border-b px-3 py-2.5 text-left last:border-b-0 enabled:hover:bg-muted disabled:cursor-default disabled:opacity-50"
                  data-testid={`hubspot-switch-${env}`}
                >
                  <span className={cn("size-2 shrink-0 rounded-full", env === "prod" ? "bg-destructive" : env === "accept" ? "bg-amber-500" : "bg-emerald-600")} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="block truncate text-xs text-muted-foreground">{id === null ? "Not set up: pick its account in the project's settings" : (blocked ?? (account ? accountLabel(account) : String(id)))}</span>
                  </span>
                  {!blocked && <ChevronRight className="size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />}
                </button>
              );
            })}
          </div>
          <div className="mt-4 flex justify-end">
            <Button variant="ghost" size="sm" onClick={cancelSwitch}>
              Cancel
            </Button>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}

function ModeChip({ mode }: { mode: Mode | "preview" }) {
  const label = { live: "Live", local: "Local", editor: "Editor", preview: "Preview", app: "HubSpot", other: "" }[mode];
  if (!label) return <Globe className="size-3.5 shrink-0 text-muted-foreground" />;
  return (
    <span
      className={cn(
        "shrink-0 rounded px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide",
        mode === "local" ? "bg-sky-500/15 text-sky-700 dark:text-sky-300" : mode === "preview" ? "bg-violet-500/15 text-violet-700 dark:text-violet-300" : mode === "live" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-orange-500/15 text-orange-700 dark:text-orange-300",
      )}
      data-testid="hubspot-mode"
    >
      {label}
    </span>
  );
}

/**
 * HubSpot's places for the account you're in: the one in the HubSpot page's
 * address (same app domain), else the environment's account. The bar's
 * buttons are yours to pick: + adds one, right-click removes or moves it.
 */
const PLACE_BUTTON = "h-6 shrink-0 rounded px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground";

function Places({ project }: { project: HubProject | null }) {
  const url = useHubspot((s) => s.url);
  const chosen = useHubspot((s) => s.places);
  const here = appPortal(url);
  const envId = project ? envAccount(project, projectEnv(project)) : null;
  const portal = here?.portal ?? envId;
  const base = here?.base ?? appFor(envId);
  if (!portal) return null;
  const places = chosen.map((id) => APP_PLACES.find((p) => p.id === id)).filter((p) => !!p);
  const others = APP_PLACES.filter((p) => !chosen.includes(p.id));
  const move = (id: string, by: number) => {
    const list = [...chosen];
    const i = list.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    void setPlaces(list);
  };
  return (
    <div className="flex h-8 shrink-0 items-center gap-0.5 overflow-x-auto border-b px-2" aria-label="HubSpot" data-testid="hubspot-places">
      <Tooltip content={here ? "The account of the HubSpot page you're on" : "The environment's account"}>
        <span className="mr-1 shrink-0 rounded bg-muted px-1.5 py-px font-mono text-[10px] text-muted-foreground" data-testid="hubspot-portal">
          {portal}
        </span>
      </Tooltip>
      {project && (
        <Tooltip content={`The ${ENVS.find((e) => e.env === projectEnv(project))!.label} site's home page`}>
          <button onClick={() => void goSite(project)} className="flex h-6 shrink-0 items-center gap-1 rounded px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="hubspot-site-home">
            <Globe className="size-3" /> Site
          </button>
        </Tooltip>
      )}
      {places.map((place, i) => (
        <ContextMenu key={place.id}>
          <ContextMenuTrigger asChild>
            {place.id === "hubdb" ? (
              <HubdbMenu portal={portal} base={base} project={project} className={PLACE_BUTTON} />
            ) : (
              <button onClick={() => openUrl(appUrl(portal, place.id, base))} className={PLACE_BUTTON} data-testid={`hubspot-place-${place.id}`}>
                {place.label}
              </button>
            )}
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onSelect={() => void openExternal(appUrl(portal, place.id, base))}>Open in the browser</ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem disabled={i === 0} onSelect={() => move(place.id, -1)}>
              Move left
            </ContextMenuItem>
            <ContextMenuItem disabled={i === places.length - 1} onSelect={() => move(place.id, 1)}>
              Move right
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => void setPlaces(chosen.filter((x) => x !== place.id))} data-testid="hubspot-place-remove">
              Remove from the bar
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      ))}
      {project?.kind === "react" && (
        <button onClick={() => openUrl(projectUrl(portal, hsProjectName(project), base))} className="h-6 shrink-0 rounded px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
          This project's builds
        </button>
      )}
      <DropdownMenu>
        <Tooltip content="Add to the bar (right-click a button to remove or move it)">
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" className="shrink-0" aria-label="Add to the bar" data-testid="hubspot-places-add">
              <Plus />
            </Button>
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent align="start" className="min-w-48">
          {others.map((place) => (
            <DropdownMenuItem key={place.id} onSelect={() => void setPlaces([...chosen, place.id])} data-testid="hubspot-place-option" data-place={place.id}>
              {place.label}
            </DropdownMenuItem>
          ))}
          {!others.length && <DropdownMenuItem disabled>Everything is in the bar</DropdownMenuItem>}
          {chosen.join() !== DEFAULT_PLACES.join() && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void setPlaces(DEFAULT_PLACES)}>Back to the default buttons</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** The project's name in HubSpot (hsproject.json's name is usually the folder's). */
const hsProjectName = (p: HubProject) => p.folder.replace(/-website$/, "");

type Tool = { label: string; short: string; icon: typeof Bug; pressed?: boolean; disabled?: boolean; run: () => void; testId: string };

/** The page tools in one menu when the bar is narrow (the buttons show from @4xl on). */
function ToolsMenu({ tools }: { tools: Tool[] }) {
  return (
    <DropdownMenu>
      <Tooltip content="More tools">
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" className="shrink-0 @4xl:hidden" aria-label="More tools" data-testid="hubspot-tools-menu">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-52">
        {tools.map((t) => (
          <DropdownMenuItem key={t.testId} disabled={t.disabled} onSelect={t.run} title={t.label} data-testid={`${t.testId}-item`}>
            <t.icon className="size-3.5" />
            <span className="flex-1">{t.short}</span>
            {t.pressed && <Check className="size-3.5" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function IconButton({ label, children, onClick, pressed, disabled, testId, className }: { label: string; children: ReactNode; onClick: () => void; pressed?: boolean; disabled?: boolean; testId?: string; className?: string }) {
  return (
    <Tooltip content={label}>
      <Button size="icon" variant="ghost" aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick} className={cn("shrink-0", pressed && "bg-accent text-accent-foreground", className)} data-testid={testId}>
        {children}
      </Button>
    </Tooltip>
  );
}

// ------------------------------------------------------------------ find (⌘F)

/** ⌘F / ⌘G in Forgor's own page while this tab is the one in front (in the HubSpot tab, its own script sends them). */
function useFindKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const view = useUI.getState().view;
      if (view?.kind !== "plugin" || view.plugin !== PLUGIN) return;
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || e.altKey) return;
      if (e.code === "KeyF" && !e.shiftKey) openFind();
      else if (e.code === "KeyG") findAgain(e.shiftKey);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    return onAllWindows("keydown", onKey, true);
  }, []);
}

function FindBar() {
  const find = useHubspot((s) => s.find);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!find.open) return;
    ref.current?.focus();
    ref.current?.select();
  }, [find.open, find.focus]);
  if (!find.open) return null;
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b px-2" data-testid="hubspot-find">
      <Search className="size-3.5 shrink-0 text-muted-foreground" />
      <input
        ref={ref}
        value={find.text}
        onChange={(e) => setFindText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            findAgain(e.shiftKey);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            closeFind();
          }
        }}
        placeholder="Find on this page"
        aria-label="Find on this page"
        spellCheck={false}
        className="h-7 w-64 min-w-0 rounded border bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <span className="min-w-16 px-1 text-xs tabular-nums text-muted-foreground" data-testid="hubspot-find-count">
        {find.text ? (find.count ? `${find.index} of ${find.count}` : "No results") : ""}
      </span>
      <IconButton label="Previous (⇧Enter)" disabled={!find.count} onClick={() => findAgain(true)}>
        <ChevronUp />
      </IconButton>
      <IconButton label="Next (Enter)" disabled={!find.count} onClick={() => findAgain(false)}>
        <ChevronDown />
      </IconButton>
      <IconButton label="Close (Esc)" onClick={closeFind} testId="hubspot-find-close">
        <X />
      </IconButton>
    </div>
  );
}

// ------------------------------------------------------------------ the tab

/** The element the HubSpot webview is placed over (a component of its own: a new layout mounts it anew, so it's placed again). */
function ViewArea({ className, style }: { className?: string; style?: React.CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  useWebviewPlacement(ref, placeHubspotView, hideHubspotView, "hubspot");
  return <div ref={ref} className={className} style={style} />;
}

/**
 * The system scrollbar's width, re-read on focus (the setting can change).
 * With always-visible scrollbars WebKit leaves it out of the page's media
 * queries: a 776 px webview showed a site's mobile layout (761 px).
 */
function useScrollbarWidth(): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    let live = true;
    const read = () =>
      void hubspotScrollbarWidth()
        .then((w) => live && setWidth(w))
        .catch(() => {});
    read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, []);
  return width;
}

function Browser() {
  const device = useDevice((s) => s.device);
  const zoom = useUI((s) => s.settings.zoom);
  const scrollbar = useScrollbarWidth();
  if (device === "responsive") return <ResponsiveBrowser zoom={zoom} />;
  // The webview isn't zoomed with Forgor's page: a phone's 390 px there is 390 / zoom px here.
  // The scrollbar comes on top, so the page itself gets the device's width.
  const width = DEVICE_WIDTH[device];
  const style = width ? { width: (width + scrollbar) / zoom } : undefined;
  return (
    <div className={cn("flex min-h-0 flex-1 justify-center", width && "bg-muted")} data-testid="hubspot-browser" data-device={device}>
      {isTauri() ? (
        <ViewArea className={cn("min-h-0", width ? "max-w-full shrink-0" : "min-w-0 flex-1")} style={style} />
      ) : (
        <div className={cn("flex min-h-0 items-center justify-center bg-background p-8 text-sm text-muted-foreground", width ? "max-w-full border-x" : "flex-1")} style={style}>
          HubSpot opens here in the desktop app.
        </div>
      )}
    </div>
  );
}

type Edge = "left" | "right" | "bottom" | "corner-left" | "corner-right";

/**
 * Responsive: the page at any size, centred, dragged at its sides (both grow
 * together, it stays centred), its bottom, or a bottom corner; double-click a
 * handle for the whole height again. While dragging, `data-drop-overlay`
 * covers it, so the webview steps aside (a picture stands in) and the
 * pointer stays with the page.
 */
function ResponsiveBrowser({ zoom }: { zoom: number }) {
  const size = useDevice((s) => s.size);
  const area = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const start = (edge: Edge, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // The drag keeps coming to this page over the webview (pointer capture; on macOS AppKit
    // also sends a drag's moves to the view it started in), so the webview stays and resizes live.
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const win = target.ownerDocument.defaultView ?? window;
    const box = area.current!.getBoundingClientRect();
    const from = { x: e.clientX, y: e.clientY, ...size, height: size.height ?? (box.height - 24) * zoom };
    let last = size;
    let moved = false;
    const move = (m: PointerEvent) => {
      // A click (or the double-click for the whole height) isn't a drag: the cover would take the second click.
      if (!moved && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 3) return;
      if (!moved) setDragging(true);
      moved = true;
      const dx = (m.clientX - from.x) * zoom;
      const dy = (m.clientY - from.y) * zoom;
      const sideways = edge === "bottom" ? 0 : edge === "left" || edge === "corner-left" ? -dx : dx;
      const width = Math.round(Math.min((box.width - 32) * zoom, Math.max(RESPONSIVE_MIN.width, from.width + 2 * sideways)));
      const height = edge === "left" || edge === "right" ? size.height : Math.round(Math.min((box.height - 24) * zoom, Math.max(RESPONSIVE_MIN.height, from.height + dy)));
      last = { width, height };
      setResponsiveSize(last, false);
    };
    const up = () => {
      win.removeEventListener("pointermove", move);
      win.removeEventListener("pointerup", up);
      setDragging(false);
      if (moved) setResponsiveSize(last);
    };
    win.addEventListener("pointermove", move);
    win.addEventListener("pointerup", up);
  };
  const fullHeight = () => setResponsiveSize({ ...size, height: null });
  const handle = (edge: Edge, className: string, label: string) => (
    <div
      role="separator"
      aria-label={label}
      onPointerDown={(e) => start(edge, e)}
      onDoubleClick={fullHeight}
      className={cn("absolute z-10 flex items-center justify-center", className)}
      data-testid={`hubspot-resize-${edge}`}
    >
      <span className={cn("rounded-full bg-muted-foreground/40", edge === "bottom" ? "h-1 w-8" : edge.startsWith("corner") ? "size-2" : "h-8 w-1")} />
    </div>
  );
  const style = { width: size.width / zoom, height: size.height ? size.height / zoom : undefined };
  return (
    <div ref={area} className="relative flex min-h-0 flex-1 justify-center overflow-hidden bg-muted px-4 pb-6 pt-0" data-testid="hubspot-browser" data-device="responsive">
      <div className={cn("relative flex max-w-full shrink-0 flex-col", !size.height && "h-full")} style={style} data-testid="hubspot-responsive">
        {isTauri() ? (
          <ViewArea className="min-h-0 flex-1" />
        ) : (
          <div className="flex min-h-0 flex-1 items-center justify-center border-x bg-background p-8 text-sm text-muted-foreground">HubSpot opens here in the desktop app.</div>
        )}
        {handle("left", "-left-3 top-0 h-full w-3 cursor-ew-resize", "Drag to change the width")}
        {handle("right", "-right-3 top-0 h-full w-3 cursor-ew-resize", "Drag to change the width")}
        {handle("bottom", "-bottom-3 left-0 h-3 w-full cursor-ns-resize", "Drag to change the height (double-click: the whole height)")}
        {handle("corner-left", "-bottom-3 -left-3 size-3 cursor-nesw-resize", "Drag to change the size")}
        {handle("corner-right", "-bottom-3 -right-3 size-3 cursor-nwse-resize", "Drag to change the size")}
      </div>
      <span className="pointer-events-none absolute bottom-1 right-3 font-mono text-[10px] tabular-nums text-muted-foreground" data-testid="hubspot-responsive-size">
        {size.width} × {size.height ?? "full"}
      </span>
      {dragging && <div className="absolute inset-0 z-20 cursor-grabbing" />}
    </div>
  );
}

// ------------------------------------------------------------------ scripts and terminals

function ScriptsPanel({ project }: { project: HubProject | null }) {
  const open = usePanel((s) => s.open);
  const height = usePanel((s) => s.height);
  const sessions = useHubspot((s) => s.sessions);
  const shown = useHubspot((s) => (project ? s.shown[project.path] : undefined));
  const closing = useHubspot((s) => s.closing);
  const mine = project ? sessions.filter((s) => s.path === project.path && !closing.includes(s.id)) : [];
  const current = mine.find((s) => s.id === shown) ?? mine[mine.length - 1] ?? null;
  // No terminal yet: just the scripts bar (running a script opens the panel).
  const expanded = open && !!current;
  return (
    <section className="flex shrink-0 flex-col border-t bg-background" style={{ height: expanded ? height : undefined }} aria-label="Scripts" data-testid="hubspot-scripts">
      {expanded && <ResizeHandle />}
      <div className="flex min-h-10 shrink-0 items-start gap-1 px-2 py-1.5">
        <div className="min-w-0 flex-1">{project ? <Actions project={project} /> : <span className="px-1 text-xs leading-7 text-muted-foreground">Pick a project.</span>}</div>
        {current && (
          <IconButton label={open ? "Hide terminals" : "Show terminals"} onClick={() => openPanel(!open)} testId="hubspot-panel-toggle">
            {open ? <ChevronDown /> : <ChevronUp />}
          </IconButton>
        )}
      </div>
      {expanded && (
        <div className="min-h-0 flex-1">
          <Terminal key={current.id} id={current.id} focus />
        </div>
      )}
    </section>
  );
}

/** The project's terminals as tabs, in the scripts bar (next to the buttons that start them). */
function TerminalTabs({ project }: { project: HubProject }) {
  const sessions = useHubspot((s) => s.sessions);
  const shown = useHubspot((s) => s.shown[project.path]);
  const closing = useHubspot((s) => s.closing);
  const mine = sessions.filter((s) => s.path === project.path && !closing.includes(s.id));
  if (!mine.length) return null;
  const current = mine.find((s) => s.id === shown) ?? mine[mine.length - 1];
  return (
    <div className="ml-1 flex min-w-0 items-center gap-0.5 border-l pl-1.5" role="tablist" aria-label="Terminals">
      {mine.map((s) => (
        <SessionTab key={s.id} session={s} active={s.id === current.id} onClick={() => showTerminal(s.path, s.id)} />
      ))}
    </div>
  );
}

function ResizeHandle() {
  const start = (e: React.PointerEvent) => {
    e.preventDefault();
    const from = e.clientY;
    const base = usePanel.getState().height;
    const move = (m: PointerEvent) => setPanelHeight(base + (from - m.clientY));
    const win = e.currentTarget.ownerDocument.defaultView ?? window;
    const up = () => {
      win.removeEventListener("pointermove", move);
      win.removeEventListener("pointerup", up);
    };
    win.addEventListener("pointermove", move);
    win.addEventListener("pointerup", up);
  };
  return <div className="-mt-1 h-2 shrink-0 cursor-row-resize" onPointerDown={start} role="separator" aria-orientation="horizontal" aria-label="Resize terminals" />;
}

function SessionTab({ session, active, onClick }: { session: TermSession; active: boolean; onClick: () => void }) {
  const failed = !session.running && session.code !== null && session.code !== 0 && session.code !== 130;
  return (
    <div className={cn("group flex h-7 shrink-0 items-center gap-1.5 rounded-md pl-2 pr-0.5 text-xs", active ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted/60")} data-testid="hubspot-session" data-script={session.script}>
      <button onClick={onClick} className="flex items-center gap-1.5 outline-none" role="tab" aria-selected={active}>
        <span className={cn("size-1.5 rounded-full", session.running ? "bg-emerald-500" : failed ? "bg-destructive" : "bg-muted-foreground/50")} />
        {session.script}
        {!session.running && session.code !== null && <span className="tabular-nums text-muted-foreground">{failed ? `exit ${session.code}` : "done"}</span>}
      </button>
      {session.running && (
        <Tooltip content="Stop (Ctrl+C)">
          <button className="rounded p-0.5 hover:bg-background" aria-label={`Stop ${session.script}`} onClick={() => void stopSession(session.id)} data-testid="hubspot-session-stop">
            <Square className="size-3" />
          </button>
        </Tooltip>
      )}
      <button className="rounded p-0.5 opacity-60 hover:bg-background hover:opacity-100" aria-label={`Close ${session.script}`} onClick={() => void closeSession(session.id)}>
        <X className="size-3" />
      </button>
    </div>
  );
}

const ENV_BUTTONS: { group: Group; label: string; icon: typeof Zap }[] = [
  { group: "watch", label: "Watch", icon: Zap },
  { group: "upload", label: "Upload", icon: Upload },
  { group: "deploy", label: "Deploy", icon: Rocket },
];

function Actions({ project }: { project: HubProject }) {
  const sessions = useHubspot((s) => s.sessions);
  const env = projectEnv(project);
  const envLabel = ENVS.find((e) => e.env === env)!.label;
  const groups = useMemo(() => groupActions(actionsOf(project)), [project]);
  const running = (a: Action) => sessions.some((s) => s.running && s.path === project.path && s.script === a.script);
  // HubL's start script is a bare `webpack serve` (nothing to see: HubL renders on HubSpot), so it stays under More.
  const dev = project.kind === "react" ? groups.dev : null;
  const devSession = dev ? sessions.find((s) => s.running && s.path === project.path && s.script === dev.script) : null;
  const buttons = ENV_BUTTONS.map((b) => ({ ...b, found: envAction(project, b.group, env) })).filter((b) => b.found || groups[b.group as "watch" | "upload" | "deploy"].length);
  const shown = new Set(buttons.map((b) => b.found?.action.script));
  const more = [...(dev || !groups.dev ? [] : [groups.dev]), ...groups.watch, ...groups.upload, ...groups.deploy, ...groups.fetch, ...groups.other].filter((a) => !shown.has(a.script));
  return (
    <div className="flex flex-wrap items-center gap-1" data-testid="hubspot-actions">
      {dev && (
        <Button size="sm" variant={devSession ? "secondary" : "default"} onClick={() => (devSession ? void stopSession(devSession.id) : void runAction(project, dev))} data-testid="hubspot-dev">
          {devSession ? <Square /> : <Play />}
          {devSession ? "Stop dev server" : "Dev server"}
        </Button>
      )}
      {buttons.map(({ group, label, icon: Icon, found }) => (
        <Tooltip key={group} content={found ? `${found.action.command}${found.account ? ` --account=${found.account}` : ""}` : `${projectName(project)} has no ${label.toLowerCase()} script for ${envTitle(project, env)}`}>
          <span>
            <Button size="sm" variant="outline" disabled={!found} onClick={() => void runEnvAction(project, group, env)} data-testid={`hubspot-${group}`}>
              <Icon />
              {label} <span className="text-muted-foreground">{envLabel.toLowerCase()}</span>
              {found && running(found.action) && <span className="size-1.5 rounded-full bg-emerald-500" />}
            </Button>
          </span>
        </Tooltip>
      ))}
      <TerminalTabs project={project} />
      {more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" data-testid="hubspot-more">
              More <ChevronDown className="!size-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-56">
            {more.map((a) => (
              <DropdownMenuItem key={a.script} onSelect={() => void runAction(project, a)} data-testid="hubspot-script" data-script={a.script}>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-1.5">
                    {a.script}
                    {a.confirm && <span className="rounded bg-destructive/10 px-1 text-[10px] font-semibold uppercase text-destructive">asks first</span>}
                    {running(a) && <span className="size-1.5 rounded-full bg-emerald-500" />}
                  </span>
                  <span className="max-w-80 truncate font-mono text-[10px] text-muted-foreground">{a.command}</span>
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ project settings

/** Name and Accept/Prod accounts, opened from the project's right-click menu in the rail. */
function ProjectSettingsDialog({ path, onClose }: { path: string | null; onClose: () => void }) {
  const project = useHubspot((s) => s.projects.find((p) => p.path === path) ?? null);
  return (
    <Dialog open={!!project} onOpenChange={(open) => !open && onClose()}>
      {project && (
        <DialogContent title={`${projectName(project)} settings`} className="top-1/2 w-[420px] -translate-y-1/2" data-testid="hubspot-project-settings">
          <ProjectSettings project={project} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function ProjectSettings({ project }: { project: HubProject }) {
  const settings = useHubspot((s) => s.settings[project.path]);
  const sandbox = useHubspot((s) => s.sandbox);
  const guessed = guessEnvs(project, sandbox);
  const save = (patch: Parameters<typeof saveProjectSettings>[1]) => void saveProjectSettings(project.path, patch);
  const accountOptions = [{ value: "", label: "None" }, ...project.accounts.filter((a) => a.id !== sandbox).map((a) => ({ value: String(a.id), label: accountLabel(a) }))];
  return (
        <div className="space-y-3">
          <Field label="Name">
            <Input defaultValue={settings?.name ?? ""} placeholder={projectName(project, {})} onChange={(e) => save({ name: e.target.value || undefined })} />
          </Field>
          {(["accept", "prod"] as const).map((env) => (
            <Field key={env} label={env === "accept" ? "Accept account" : "Prod account"} hint={settings?.[env] === undefined && guessed[env] !== null ? "Guessed from the account names." : undefined}>
              <Select value={String(envAccount(project, env) ?? "")} onChange={(v) => save({ [env]: v ? Number(v) : null })} options={accountOptions} />
            </Field>
          ))}
          <p className="break-all text-[11px] text-muted-foreground">
            {project.path} · accounts from {project.accountsFrom === "project" ? "the project's hubspot.config.yml" : "the HubSpot CLI (~/.hscli)"}
          </p>
        </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
    </label>
  );
}
