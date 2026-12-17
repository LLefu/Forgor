import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { AppWindow, ArrowLeft, ArrowRight, Bell, Camera, Globe, History, Lock, MapPin, Mic, RotateCw, ShieldAlert, SquareArrowOutUpRight, TriangleAlert, VenetianMask, WifiOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { showError, showNotice } from "@/components/Toasts";
import { cn } from "@/lib/utils";
import { pagesSince } from "@/data/browserHistory";
import { browserViewGoTo, browserViewHistory, focusBrowserView, type BrowserAsk, type HistoryEntry } from "@/platform/browser";
import { fallbackTitle, hostOf, shownAddress } from "./address";
import { TILES, topSites } from "./tiles";
import {
  answerAppAsk,
  answerAsk,
  changeZoom,
  clearSite,
  go,
  hideTile,
  historyQueryKey,
  openAddress,
  openLibrary,
  openUrl,
  permissionsOf,
  proceedAnyway,
  restoreTiles,
  setTabAppLink,
  setTabPermission,
  toNewTabPage,
  useBrowser,
  useZoomOf,
  wantIcon,
  type BrowserTab,
  type Permission,
  type PermissionChoice,
} from "./state";
import { SiteIcon } from "./SuggestingInput";

/** A question the permission bar asks (camera, microphone, location, notifications), not a dialog. */
const isPermission = (a: BrowserAsk) => permissionsOf(a.kind).length > 0;

// ------------------------------------------------------------------ dialogs and sign-ins

/**
 * A page's `alert` / `confirm` / `prompt`, "leave this page?" and HTTP sign-in,
 * as Forgor's own dialog (the page waits until it's answered). One at a time,
 * oldest first.
 */
export function AskDialog({ id }: { id: string }) {
  const ask = useBrowser((s) => s.asks.find((a) => a.tab === id && !isPermission(a)));
  if (!ask) return null;
  return <AskForm key={ask.id} ask={ask} />;
}

function AskForm({ ask }: { ask: BrowserAsk }) {
  const [text, setText] = useState(ask.text);
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [mute, setMute] = useState(false);
  const site = ask.host || "This page";
  const done = (ok: boolean) => {
    answerAsk(ask, ok, ask.kind === "prompt" ? { text, mute } : ask.kind === "auth" ? { user, password } : { mute });
    setTimeout(() => void focusBrowserView(ask.tab).catch(() => {}), 150);
  };
  const title = ask.kind === "leave" ? "Leave this page?" : ask.kind === "auth" ? "Sign in" : `${site} says`;
  const cancels = ask.kind !== "alert";
  return (
    <Dialog open onOpenChange={(o) => !o && done(false)}>
      <DialogContent title={title} className="top-[18%] w-[440px]" data-testid="browser-ask" data-kind={ask.kind}>
        <form
          className="flex flex-col gap-3 text-[13px]"
          onSubmit={(e) => {
            e.preventDefault();
            done(true);
          }}
        >
          {ask.kind === "leave" && <p>Changes you made may not be saved.</p>}
          {ask.kind === "auth" && (
            <>
              <p>
                <span className="font-medium">{ask.host}</span> asks for a user name and password.{ask.text && <span className="text-muted-foreground"> It says: “{ask.text}”</span>}
              </p>
              {ask.failed && <p className="text-destructive">That user name or password didn't work.</p>}
              {!/^https:/i.test(useBrowser.getState().tabs[ask.tab]?.url ?? "") && <p className="text-xs text-muted-foreground">This site doesn't use a secure connection: what you type here can be read on the way.</p>}
              <Input autoFocus value={user} onChange={(e) => setUser(e.target.value)} placeholder="User name" autoComplete="username" data-testid="browser-ask-user" />
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" autoComplete="current-password" data-testid="browser-ask-password" />
            </>
          )}
          {(ask.kind === "alert" || ask.kind === "confirm" || ask.kind === "prompt") && ask.message && <p className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words">{ask.message}</p>}
          {ask.kind === "prompt" && <Input autoFocus value={text} onChange={(e) => setText(e.target.value)} data-testid="browser-ask-text" />}
          {(ask.kind === "alert" || ask.kind === "confirm" || ask.kind === "prompt") && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" className="accent-primary" checked={mute} onChange={(e) => setMute(e.target.checked)} data-testid="browser-ask-mute" />
              Don't let this page show more dialogs
            </label>
          )}
          <div className="flex justify-end gap-2">
            {cancels && (
              <Button type="button" variant="ghost" onClick={() => done(false)} data-testid="browser-ask-cancel">
                {ask.kind === "leave" ? "Stay" : "Cancel"}
              </Button>
            )}
            <Button type="submit" autoFocus={ask.kind !== "prompt" && ask.kind !== "auth"} data-testid="browser-ask-ok">
              {ask.kind === "leave" ? "Leave" : ask.kind === "auth" ? "Sign in" : "OK"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const WHAT: Record<string, string> = { camera: "use your camera", microphone: "use your microphone", "camera-microphone": "use your camera and microphone", notifications: "show notifications", location: "know your location" };

/** A site asks for the camera, the microphone or to show notifications: a bar under the toolbar (remembered per site). */
export function PermissionBar({ id }: { id: string }) {
  const ask = useBrowser((s) => s.asks.find((a) => a.tab === id && isPermission(a)));
  if (!ask) return null;
  const Icon = ask.kind === "notifications" ? Bell : ask.kind === "microphone" ? Mic : ask.kind === "location" ? MapPin : Camera;
  return (
    <div className="flex min-h-10 shrink-0 items-center gap-2 border-b bg-muted/50 px-3 py-1.5 text-[13px]" data-testid="browser-permission" data-kind={ask.kind}>
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="font-medium">{ask.host || "This page"}</span> wants to {WHAT[ask.kind]}.
      </span>
      <Button size="sm" variant="ghost" onClick={() => answerAsk(ask, false)} data-testid="browser-permission-block">
        Block
      </Button>
      <Button size="sm" onClick={() => answerAsk(ask, true)} data-testid="browser-permission-allow">
        Allow
      </Button>
    </div>
  );
}

/**
 * A page asks to open another app's link (Zoom's "Launch meeting", Teams…): a bar
 * like the permission bar, with "Always allow" (kept per site and app; a private
 * tab's only until Forgor quits). The address itself stays in Rust (app_links.rs).
 */
export function AppLinkBar({ id }: { id: string }) {
  const ask = useBrowser((s) => s.appAsks.find((a) => a.tab === id));
  const [always, setAlways] = useState(false);
  useEffect(() => setAlways(false), [ask?.id]);
  if (!ask) return null;
  const site = ask.site || "This page";
  return (
    <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/50 px-3 py-1.5 text-[13px]" data-testid="browser-app-link" data-scheme={ask.scheme}>
      <SquareArrowOutUpRight className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0">
        <span className="font-medium">{site}</span> wants to open <span className="font-medium">{ask.app}</span>.
      </span>
      {ask.site && (
        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" className="accent-primary" checked={always} onChange={(e) => setAlways(e.target.checked)} data-testid="browser-app-link-always" />
          Always allow {ask.site} to open {ask.app} links
        </label>
      )}
      <span className="ml-auto flex items-center gap-2">
        <Button size="sm" variant="ghost" onClick={() => answerAppAsk(ask, false)} data-testid="browser-app-link-cancel">
          Cancel
        </Button>
        <Button size="sm" onClick={() => answerAppAsk(ask, true, always)} data-testid="browser-app-link-open">
          Open {ask.app}
        </Button>
      </span>
    </div>
  );
}

// ------------------------------------------------------------------ the error page

/** Codes macOS gives when there's no connection at all. */
const OFFLINE = new Set([-1009, -1020, -1018]);

/** Shown instead of the page when it didn't load: what went wrong, Try again, and for a bad certificate "Proceed anyway". */
export function ErrorPage({ id, tab }: { id: string; tab: BrowserTab }) {
  const [details, setDetails] = useState(false);
  const error = tab.error!;
  const cert = error.certificate;
  const offline = OFFLINE.has(error.code);
  const Icon = cert ? ShieldAlert : offline ? WifiOff : TriangleAlert;
  const title = cert ? "Your connection isn't private" : offline ? "You're not connected to the internet" : "This page couldn't be opened";
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 pt-[14vh]" data-testid="browser-error" data-certificate={cert || undefined}>
      <div className="flex w-full max-w-lg flex-col gap-3">
        <Icon className={cn("size-9", cert ? "text-destructive" : "text-muted-foreground")} />
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-[13px] text-muted-foreground">
          {cert ? (
            <>
              Someone might be pretending to be <span className="font-medium text-foreground">{error.host}</span> to read what you send it (passwords, messages, cards). Or the site's certificate is set up wrongly.
            </>
          ) : (
            error.message
          )}
        </p>
        <p className="break-all font-mono text-xs text-muted-foreground" data-testid="browser-error-code">
          {shownAddress(error.url)} · {error.domain === "NSURLErrorDomain" ? "" : `${error.domain} `}
          {error.code}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {cert ? (
            <Button onClick={() => (tab.canBack ? go(id, "back") : toNewTabPage(id))} data-testid="browser-error-back">
              <ArrowLeft /> Back to safety
            </Button>
          ) : (
            <Button onClick={() => openUrl(id, error.url)} data-testid="browser-error-retry">
              <RotateCw /> Try again
            </Button>
          )}
          {cert && (
            <Button variant="ghost" onClick={() => setDetails((d) => !d)} data-testid="browser-error-details">
              {details ? "Hide details" : "Details"}
            </Button>
          )}
        </div>
        {cert && details && (
          <div className="mt-1 flex flex-col gap-2 rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
            <p>{error.message}</p>
            <p>Only go on if you know why this happens (a local test server with its own certificate, a company network that inspects traffic). Forgor trusts it until it quits.</p>
            <button className="self-start text-destructive underline underline-offset-2" onClick={() => proceedAnyway(id)} data-testid="browser-error-proceed">
              Proceed to {error.host} (unsafe)
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ site info

const CHOICES: { value: "ask" | PermissionChoice; label: string }[] = [
  { value: "ask", label: "Ask" },
  { value: "allow", label: "Allow" },
  { value: "block", label: "Block" },
];

const SITE_PERMISSIONS: { id: Permission; label: string; icon: typeof Camera }[] = [
  { id: "camera", label: "Camera", icon: Camera },
  { id: "microphone", label: "Microphone", icon: Mic },
  { id: "location", label: "Location", icon: MapPin },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "popups", label: "Pop-ups", icon: AppWindow },
];

/** Pop-ups aren't asked about: blocked (Forgor says so in the address bar) unless allowed. */
const POPUP_CHOICES: { value: "ask" | PermissionChoice; label: string }[] = [
  { value: "ask", label: "Block" },
  { value: "allow", label: "Allow" },
];

/** Another app's links: only "Always allow" is kept, so a row shows while allowed; Ask takes it away. */
const APP_CHOICES: { value: "ask" | "allow"; label: string }[] = [
  { value: "ask", label: "Ask" },
  { value: "allow", label: "Allow" },
];

/** The icon at the start of the address bar: secure or not, and the site's camera, microphone, location, notifications and pop-ups, zoom and data. */
export function SiteInfo({ id, tab }: { id: string; tab: BrowserTab }) {
  const url = tab.error?.url || tab.url;
  const host = hostOf(url);
  const secure = /^https:/i.test(url) && !tab.error?.certificate;
  const kept = useBrowser((s) => s.permissions[host]);
  const here = useBrowser((s) => s.privatePermissions[host]);
  // A private tab shows (and changes) its own choices over the kept ones: nothing about its sites is saved.
  const permissions = tab.private ? { ...kept, ...here } : kept;
  // Apps it may open: kept ones, a private tab's own choices over them ("" = ask again there).
  const apps = Object.entries(tab.private ? { ...kept?.apps, ...here?.apps } : (kept?.apps ?? {})).filter(([, app]) => app);
  const zoom = useZoomOf(url);
  const [open, setOpen] = useState(false);
  if (!url || !host) return tab.private ? <VenetianMask className="size-3.5 shrink-0 text-muted-foreground" /> : <Globe className="size-3.5 shrink-0 text-muted-foreground" />;
  const Icon = tab.private ? VenetianMask : secure ? Lock : ShieldAlert;
  const label = secure ? "Connection is secure" : tab.error?.certificate ? "Certificate not trusted" : "Not secure";
  const set = (p: Permission, v: "ask" | PermissionChoice) => setTabPermission(id, host, [p], v === "ask" ? null : v);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content={tab.private ? `Private tab · ${label}` : label}>
        <PopoverTrigger asChild>
          <button type="button" className={cn("-ml-0.5 flex shrink-0 items-center gap-1 rounded p-0.5 hover:bg-foreground/[0.06]", !secure && !tab.private && "text-destructive")} aria-label="Site information" data-testid="browser-site-info">
            <Icon className={cn("size-3.5", secure || tab.private ? "text-muted-foreground" : "")} />
            {!secure && !tab.private && <span className="text-[11px] font-medium">Not secure</span>}
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="start" className="w-72 p-3 text-[13px]" data-testid="browser-site-info-popover">
        <div className="mb-1 font-medium">{host}</div>
        <div className={cn("mb-3 flex items-center gap-1.5 text-xs", secure ? "text-muted-foreground" : "text-destructive")}>
          {secure ? <Lock className="size-3" /> : <ShieldAlert className="size-3" />}
          {secure ? "The connection to this site is secure." : "Don't enter passwords or card details on this site: the connection isn't secure."}
        </div>
        {tab.private && <p className="mb-3 text-xs text-muted-foreground">Private tab: its cookies and site data are forgotten when it closes, and its pages aren't kept in the history.</p>}
        <div className="flex flex-col gap-2">
          {SITE_PERMISSIONS.map(({ id: p, label: name, icon: PermissionIcon }) => (
            <label key={p} className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <PermissionIcon className="size-3.5 text-muted-foreground" />
                {name}
              </span>
              {p === "notifications" && tab.private ? (
                // Never in a private tab, whatever the site's choice is elsewhere.
                <span className="text-xs text-muted-foreground" data-testid="browser-site-notifications-private">
                  Off in private tabs
                </span>
              ) : (
                <Select
                  value={p === "popups" ? (permissions?.[p] === "allow" ? "allow" : "ask") : (permissions?.[p] ?? "ask")}
                  onChange={(v) => set(p, v)}
                  options={p === "popups" ? POPUP_CHOICES : CHOICES}
                  className="h-7"
                  aria-label={name}
                  data-testid={`browser-site-${p}`}
                />
              )}
            </label>
          ))}
          {apps.map(([scheme, app]) => (
            <label key={scheme} className="flex items-center justify-between gap-2" data-testid="browser-site-app">
              <span className="flex min-w-0 items-center gap-2">
                <SquareArrowOutUpRight className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">Open {app}</span>
              </span>
              <Select
                value="allow"
                onChange={(v) => v === "ask" && setTabAppLink(id, host, scheme, null)}
                options={APP_CHOICES}
                className="h-7"
                aria-label={`Open ${app}`}
                data-testid={`browser-site-app-${scheme}`}
              />
            </label>
          ))}
          {zoom !== 1 && (
            <div className="flex items-center justify-between gap-2">
              <span>Zoom {Math.round(zoom * 100)}%</span>
              <Button size="sm" variant="ghost" onClick={() => changeZoom(id, 0)}>
                Reset
              </Button>
            </div>
          )}
        </div>
        {!tab.private && (
          <Button
            size="sm"
            variant="ghost"
            className="mt-3 w-full justify-start text-destructive hover:text-destructive"
            onClick={() => {
              setOpen(false);
              void clearSite(host).then(
                () => showNotice("Site data cleared", `${host}: cookies, storage, and its camera, microphone, location, notification, pop-up and app choices. Its tabs were reloaded.`),
                (e) => showError(e, "Couldn't clear the site's data"),
              );
            }}
            data-testid="browser-site-clear"
          >
            Clear cookies and site data
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

// ------------------------------------------------------------------ back / forward with their page lists

const HOLD_MS = 450;
const LIST = 15;

/**
 * Back or forward: a click goes one page; holding it (or a right-click, or ↓)
 * lists the pages that way to jump to one.
 */
export function HistoryButton({ id, dir, disabled }: { id: string; dir: "back" | "forward"; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState<HistoryEntry[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const held = useRef(false);
  const label = dir === "back" ? "Back" : "Forward";
  const showList = () => {
    void browserViewHistory(id)
      .then((h) => {
        const list = (dir === "back" ? h.back : h.forward).slice(0, LIST);
        setPages(list);
        if (list.length) setOpen(true);
      })
      .catch((e) => showError(e, "Browser"));
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const Icon = dir === "back" ? ArrowLeft : ArrowRight;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip content={`${label} (hold for the list)`}>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon"
            variant="ghost"
            aria-label={label}
            disabled={disabled}
            className="shrink-0"
            data-testid={`browser-${dir}`}
            onPointerDown={(e) => {
              // Radix would open the menu on press: a click goes back, holding lists.
              e.preventDefault();
              if (e.button !== 0) return;
              held.current = false;
              clearTimeout(timer.current);
              timer.current = setTimeout(() => {
                held.current = true;
                showList();
              }, HOLD_MS);
            }}
            onPointerUp={() => clearTimeout(timer.current)}
            onPointerLeave={() => clearTimeout(timer.current)}
            onClick={() => {
              if (held.current) return void (held.current = false);
              go(id, dir);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              showList();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                go(id, dir);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                showList();
              }
            }}
          >
            <Icon />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start" className="w-80" data-testid={`browser-${dir}-list`}>
        {pages.map((p, i) => (
          <DropdownMenuItem key={`${i}:${p.url}`} onSelect={() => void browserViewGoTo(id, dir === "back" ? -(i + 1) : i + 1).catch((e) => showError(e, "Browser"))} data-testid="browser-history-entry">
            <SiteIcon url={p.url} />
            <span className="min-w-0 flex-1 truncate">{p.title || fallbackTitle(p.url)}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => openLibrary("history")}>
          <History /> Show full history
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ------------------------------------------------------------------ most visited

const TILE_DAYS = 90;

/** The new tab page's most visited sites (from the history), each removable. */
export function Tiles({ id }: { id: string }) {
  const hidden = useBrowser((s) => s.hiddenTiles);
  const { data: pages } = useQuery({ queryKey: historyQueryKey("tiles"), queryFn: () => pagesSince(Date.now() - TILE_DAYS * 86_400_000) });
  const tiles = pages ? topSites(pages, { now: Date.now(), hidden, limit: TILES }) : [];
  useEffect(() => {
    for (const t of tiles) wantIcon(t.url);
  }, [tiles.map((t) => t.host).join(" ")]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!pages) return null;
  if (!tiles.length) {
    return hidden.length ? (
      <button className="mt-8 text-xs text-muted-foreground hover:text-foreground" onClick={restoreTiles} data-testid="browser-tiles-restore">
        Show removed sites again
      </button>
    ) : null;
  }
  return (
    <div className="mt-8 w-full max-w-xl" data-testid="browser-tiles">
      <div className="grid grid-cols-4 gap-2">
        {tiles.map((t) => (
          <Tile key={t.host} title={t.title} url={t.url} onRemove={() => hideTile(t.host)} onOpen={(e) => (e.metaKey || e.ctrlKey || e.button === 1 ? openAddress(t.url, { newTab: true, background: true }) : openUrl(id, t.url))} />
        ))}
      </div>
      {hidden.length > 0 && (
        <button className="mt-3 text-xs text-muted-foreground hover:text-foreground" onClick={restoreTiles} data-testid="browser-tiles-restore">
          Show removed sites again
        </button>
      )}
    </div>
  );
}

function Tile({ title, url, onOpen, onRemove }: { title: string; url: string; onOpen: (e: React.MouseEvent) => void; onRemove: () => void }) {
  return (
    <div className="group relative">
      <a
        href={url}
        onClick={(e) => {
          e.preventDefault();
          onOpen(e);
        }}
        onAuxClick={(e) => {
          if (e.button !== 1) return;
          e.preventDefault();
          onOpen(e);
        }}
        className="flex flex-col items-center gap-2 rounded-lg px-2 py-3 text-center hover:bg-foreground/[0.04]"
        title={`${title}\n${shownAddress(url)}`}
        data-testid="browser-tile"
      >
        <span className="flex size-10 items-center justify-center rounded-full bg-muted">
          <SiteIcon url={url} className="size-5" />
        </span>
        <span className="w-full truncate text-xs">{title}</span>
      </a>
      <Tooltip content="Remove">
        <button className="absolute right-1 top-1 hidden rounded p-0.5 text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground group-hover:block" onClick={onRemove} aria-label={`Remove ${title}`} data-testid="browser-tile-remove">
          <X className="size-3" />
        </button>
      </Tooltip>
    </div>
  );
}

export function PrivateNote(): ReactNode {
  return (
    <div className="mt-8 flex max-w-md items-start gap-3 text-[13px] text-muted-foreground" data-testid="browser-private-note">
      <VenetianMask className="mt-0.5 size-5 shrink-0" />
      <p>Private tab. Its cookies and site data are forgotten when the tab closes, and pages you visit aren't kept in the history. Downloads and favourites you add do stay. Sites, your company's network and your internet provider still see what you visit.</p>
    </div>
  );
}
