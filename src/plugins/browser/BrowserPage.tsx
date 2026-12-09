import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp, ExternalLink, Globe, Monitor, MousePointerSquareDashed, RotateCw, Search, Smartphone, Tablet, X } from "lucide-react";
import { useUI } from "@/app/store";
import { onAllWindows } from "@/app/allWindows";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { showError } from "@/components/Toasts";
import { useWebviewPlacement, type Rect } from "@/components/useWebviewPlacement";
import { isMac } from "@/lib/keys";
import { cn } from "@/lib/utils";
import { isTauri } from "@/platform/env";
import { openExternal } from "@/platform/os";
import { hubspotScrollbarWidth } from "@/platform/hubspot";
import { browserLabel, browserViewDevtools, focusBrowserView, hideBrowserView, placeBrowserView } from "@/platform/browser";
import { DEVICE_WIDTH, ENGINES, shownAddress, type Device } from "./address";
import {
  changeZoom,
  closeFind,
  findAgain,
  focusAddress,
  go,
  isBrowserView,
  markStarted,
  openFind,
  setDevice,
  setFindText,
  submitAddress,
  useBrowser,
  useZoomOf,
  type BrowserTab,
} from "./state";

/** One browser tab: the bar (back, forward, reload, address), the find bar, and the page in a webview of its own. */
export function BrowserPage({ param: id }: { param: string | undefined }) {
  const loaded = useBrowser((s) => s.loaded);
  const tab = useBrowser((s) => (id ? s.tabs[id] : undefined));
  // A tab Forgor restored that the browser doesn't know (its storage was cleared): a new tab.
  useEffect(() => {
    if (id && loaded && !useBrowser.getState().tabs[id]) openBlank(id);
  }, [id, loaded]);
  useKeys(id);
  if (!id || !tab) return <div className="h-full" data-testid="browser-page" />;
  return (
    <div className="@container flex h-full min-h-0 flex-col overflow-hidden" data-testid="browser-page" data-tab={id}>
      <Toolbar id={id} tab={tab} />
      <LoadingBar tab={tab} />
      <FindBar id={id} />
      {tab.url ? <Page id={id} /> : <NewTabPage id={id} />}
    </div>
  );
}

function openBlank(id: string) {
  const s = useBrowser.getState();
  useBrowser.setState({ tabs: { ...s.tabs, [id]: { url: "", title: "", loading: false, progress: 0, canBack: false, canForward: false, started: false } } });
}

/** Whether this tab is the one in front (several pages can be on screen in split views). */
const inFront = (id: string) => {
  const view = useUI.getState().view;
  return isBrowserView(view) && view.param === id;
};

/** The browser's keys pressed in Forgor's own page while this tab is in front (in the tab's page, its own script sends them). */
function useKeys(id: string | undefined) {
  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => {
      if (!inFront(id)) return;
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || e.altKey) return;
      if (e.code === "KeyF" && !e.shiftKey) openFind(id);
      else if (e.code === "KeyG") findAgain(id, e.shiftKey);
      else if (e.code === "KeyL" && !e.shiftKey) focusAddress(id);
      else if (e.code === "KeyR") go(id, "reload");
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    return onAllWindows("keydown", onKey, true);
  }, [id]);
}

// ------------------------------------------------------------------ the bar

function Toolbar({ id, tab }: { id: string; tab: BrowserTab }) {
  const zoom = useZoomOf(tab.url);
  return (
    // Never wider than the page: what doesn't fit scrolls within the bar (a wider page scrolled sideways without the webview).
    <div className="flex h-10 min-w-0 shrink-0 items-center gap-1 overflow-x-auto px-2 [scrollbar-width:none]" data-testid="browser-toolbar">
      <IconButton label="Back" disabled={!tab.canBack} onClick={() => go(id, "back")} testId="browser-back">
        <ArrowLeft />
      </IconButton>
      <IconButton label="Forward" disabled={!tab.canForward} onClick={() => go(id, "forward")} testId="browser-forward">
        <ArrowRight />
      </IconButton>
      {tab.loading ? (
        <IconButton label="Stop loading" onClick={() => go(id, "stop")} testId="browser-stop">
          <X />
        </IconButton>
      ) : (
        <IconButton label="Reload" disabled={!tab.url} onClick={() => go(id, "reload")} testId="browser-reload" pageRefresh>
          <RotateCw />
        </IconButton>
      )}
      <AddressBar id={id} url={tab.url} />
      {zoom !== 1 && (
        <Tooltip content="This site's zoom. Click for 100%">
          <button className="h-7 shrink-0 rounded-md border px-2 text-xs tabular-nums text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => changeZoom(id, 0)} data-testid="browser-zoom">
            {Math.round(zoom * 100)}%
          </button>
        </Tooltip>
      )}
      <DeviceSwitch />
      <IconButton label="Inspect the page (Web Inspector: elements, console, network)" disabled={!tab.url} onClick={() => void browserViewDevtools(id).catch((e) => showError(e, "Couldn't open the inspector"))} testId="browser-inspect">
        <MousePointerSquareDashed />
      </IconButton>
      <IconButton label="Open in your default browser" disabled={!tab.url} onClick={() => void openExternal(tab.url)} testId="browser-external">
        <ExternalLink />
      </IconButton>
    </div>
  );
}

/** The address: shown short ("forgor.app/docs"), whole while editing. Enter loads what's typed, or searches for it. */
function AddressBar({ id, url }: { id: string; url: string }) {
  const [text, setText] = useState(url);
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const wanted = useBrowser((s) => (s.address.tab === id ? s.address.n : 0));
  useEffect(() => {
    if (!editing) setText(url);
  }, [url, editing]);
  // ⌘L (here or in the tab's page). On the new tab page, its own box takes it.
  useEffect(() => {
    if (!wanted || !url) return;
    input.current?.focus();
    input.current?.select();
    useBrowser.setState({ address: { tab: null, n: wanted } });
  }, [wanted, url]);
  const leave = () => {
    input.current?.blur();
    if (url) void focusBrowserView(id).catch(() => {});
  };
  return (
    <form
      className="mx-1 flex min-w-36 flex-1 items-center gap-2 rounded-md border bg-muted/40 px-2 focus-within:ring-2 focus-within:ring-ring"
      onSubmit={(e) => {
        e.preventDefault();
        submitAddress(id, text);
        // Once the page is there, it gets the keys.
        input.current?.blur();
        setTimeout(() => void focusBrowserView(id).catch(() => {}), 300);
      }}
    >
      <Globe className="size-3.5 shrink-0 text-muted-foreground" />
      <input
        ref={input}
        value={editing ? text : shownAddress(text)}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => {
          setEditing(true);
          const el = e.target;
          // After the whole address is drawn; not when it was left meanwhile (select() would focus it again after Enter).
          requestAnimationFrame(() => el.ownerDocument.activeElement === el && el.select());
        }}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          setText(url);
          leave();
        }}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        placeholder="Search or enter an address"
        className="h-7 min-w-0 flex-1 bg-transparent text-xs outline-none"
        aria-label="Address"
        data-testid="browser-address"
      />
    </form>
  );
}

/** A thin line under the bar while a page loads. */
function LoadingBar({ tab }: { tab: BrowserTab }) {
  return (
    <div className="relative h-px shrink-0 bg-border" data-testid="browser-loading" data-loading={tab.loading || undefined}>
      {tab.loading && <div className="absolute inset-y-0 left-0 h-0.5 bg-primary transition-[width] duration-200" style={{ width: `${Math.max(8, Math.round(tab.progress * 100))}%` }} />}
    </div>
  );
}

const DEVICES: { device: Device; label: string; icon: typeof Monitor }[] = [
  { device: "desktop", label: "Desktop: the whole width", icon: Monitor },
  { device: "tablet", label: `Tablet: ${DEVICE_WIDTH.tablet} px wide`, icon: Tablet },
  { device: "phone", label: `Phone: ${DEVICE_WIDTH.phone} px wide`, icon: Smartphone },
];

/** Desktop | Tablet | Phone: the width pages get (every browser tab). */
function DeviceSwitch() {
  const device = useBrowser((s) => s.device);
  return (
    <div className="hidden shrink-0 items-center rounded-md border p-0.5 @2xl:flex" role="group" aria-label="Width" data-testid="browser-device">
      {DEVICES.map((d) => (
        <Tooltip key={d.device} content={d.label}>
          <button
            onClick={() => setDevice(d.device)}
            className={cn("flex h-6 items-center rounded px-1.5 transition-colors", device === d.device ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
            aria-pressed={device === d.device}
            aria-label={d.device[0].toUpperCase() + d.device.slice(1)}
            data-testid={`browser-device-${d.device}`}
          >
            <d.icon className="size-3.5" />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

function IconButton({ label, children, onClick, disabled, testId, pageRefresh }: { label: string; children: ReactNode; onClick: () => void; disabled?: boolean; testId?: string; pageRefresh?: boolean }) {
  return (
    <Tooltip content={label}>
      <Button size="icon" variant="ghost" aria-label={label} disabled={disabled} onClick={onClick} className="shrink-0" data-testid={testId} data-page-refresh={pageRefresh || undefined}>
        {children}
      </Button>
    </Tooltip>
  );
}

// ------------------------------------------------------------------ find (⌘F)

function FindBar({ id }: { id: string }) {
  const open = useBrowser((s) => s.find.tab === id);
  const find = useBrowser((s) => s.find);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    ref.current?.focus();
    ref.current?.select();
  }, [open, find.focus]);
  if (!open) return null;
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b px-2" data-testid="browser-find">
      <Search className="size-3.5 shrink-0 text-muted-foreground" />
      <input
        ref={ref}
        value={find.text}
        onChange={(e) => setFindText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            findAgain(id, e.shiftKey);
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
      <span className="min-w-16 px-1 text-xs tabular-nums text-muted-foreground" data-testid="browser-find-count">
        {find.text ? (find.count ? `${find.index} of ${find.count}` : "No results") : ""}
      </span>
      <IconButton label="Previous (⇧Enter)" disabled={!find.count} onClick={() => findAgain(id, true)}>
        <ChevronUp />
      </IconButton>
      <IconButton label="Next (Enter)" disabled={!find.count} onClick={() => findAgain(id, false)}>
        <ChevronDown />
      </IconButton>
      <IconButton label="Close (Esc)" onClick={closeFind} testId="browser-find-close">
        <X />
      </IconButton>
    </div>
  );
}

// ------------------------------------------------------------------ the page

/** The system scrollbar's width, re-read on focus (the Hubspot tab explains: WebKit leaves it out of media queries). */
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

function Page({ id }: { id: string }) {
  const device = useBrowser((s) => s.device);
  const zoom = useUI((s) => s.settings.zoom);
  const scrollbar = useScrollbarWidth();
  // The webview isn't zoomed with Forgor's page: a phone's 375 px there is 375 / zoom px here.
  const width = DEVICE_WIDTH[device];
  const style = width ? { width: (width + scrollbar) / zoom } : undefined;
  return (
    <div className={cn("flex min-h-0 flex-1 justify-center", width && "bg-muted")} data-testid="browser-area" data-device={device}>
      <ViewArea id={id} className={cn("min-h-0", width ? "max-w-full shrink-0" : "min-w-0 flex-1")} style={style} />
    </div>
  );
}

/** The element the tab's webview is placed over (a component of its own: a new layout mounts it anew, so it's placed again). */
function ViewArea({ id, className, style }: { id: string; className?: string; style?: React.CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  // The address only matters the first time (the webview is made with it); later ones are loaded by `openUrl`.
  const place = useCallback((rect: Rect, zoom: number) => placeBrowserView(id, useBrowser.getState().tabs[id]?.url || null, rect, zoom).then(() => markStarted(id)), [id]);
  const hide = useCallback(() => hideBrowserView(id), [id]);
  useWebviewPlacement(ref, place, hide, browserLabel(id));
  const url = useBrowser((s) => s.tabs[id]?.url ?? "");
  return (
    <div ref={ref} className={className} style={style} data-testid="browser-view">
      {!isTauri() && <div className="flex h-full items-center justify-center p-8 text-center text-sm text-muted-foreground">{url} opens here in the desktop app.</div>}
    </div>
  );
}

/** A tab without a page yet: one box to search or type an address. */
function NewTabPage({ id }: { id: string }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const engine = useBrowser((s) => s.settings.engine);
  const wanted = useBrowser((s) => (s.address.tab === id ? s.address.n : 0));
  // Typing goes straight into the box. Again a little later: the previous browser tab's webview is
  // hidden after this mounts and only then gives the keys back to Forgor's page (desktop app); not
  // when something else got the focus meanwhile.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const take = () => {
      const active = el.ownerDocument.activeElement;
      if (active === el || (active && active !== el.ownerDocument.body && active.closest("input, textarea, [contenteditable=true], [role=dialog]"))) return;
      el.focus();
    };
    el.focus();
    const timers = [60, 200, 450].map((ms) => setTimeout(take, ms));
    const w = el.ownerDocument.defaultView;
    w?.addEventListener("focus", take);
    return () => {
      timers.forEach(clearTimeout);
      w?.removeEventListener("focus", take);
    };
  }, [wanted]);
  const name = ENGINES.find((e) => e.id === engine)?.name ?? "the web";
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 pt-[18vh]" data-testid="browser-new-tab-page">
      <Globe className="mb-4 size-8 text-muted-foreground/60" />
      <form
        className="flex w-full max-w-xl items-center gap-2 rounded-lg border bg-background px-3 shadow-raised focus-within:ring-2 focus-within:ring-ring"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          submitAddress(id, text);
          setTimeout(() => void focusBrowserView(id).catch(() => {}), 400);
        }}
      >
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          placeholder={`Search ${name} or enter an address`}
          className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none"
          aria-label="Search or enter an address"
          data-testid="browser-new-tab-input"
        />
      </form>
    </div>
  );
}
