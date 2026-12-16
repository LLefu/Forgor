import { useMemo, useState, type MouseEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download as DownloadIcon, File, FolderOpen, History, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/menu";
import { confirmDialog } from "@/components/ConfirmDialog";
import { showError } from "@/components/Toasts";
import { cn } from "@/lib/utils";
import { isMac } from "@/lib/keys";
import { listVisits } from "@/data/browserHistory";
import type { Download } from "@/platform/downloads";
import { shownAddress } from "./address";
import { SiteIcon } from "./SuggestingInput";
import { historyQueryKey, openAddress, openLibrary } from "./state";
import { POPOUT_COUNT, byDay, forget, matchesDownload, open, reveal, setDownloadsPopout, statusText, useDownloads, useDownloadsPopout } from "./downloads";

/**
 * The toolbar's History and Downloads popouts (Chrome's way: the newest few, and "Show all" for the
 * library page), and the Downloads page, which looks like the History page (search, days).
 */

const REVEAL = isMac ? "Show in Finder" : "Show in folder";

const popoutClass = "w-[340px] p-1.5";
const footerClass = "mt-1 flex h-8 w-full items-center justify-center rounded-md text-xs font-medium text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground";

// ------------------------------------------------------------------ history

export function RecentHistoryButton({ tab }: { tab: string }) {
  const [shown, setShown] = useState(false);
  const { data: visits = [] } = useQuery({ queryKey: historyQueryKey("recent"), queryFn: () => listVisits({ text: "", limit: POPOUT_COUNT }), enabled: shown });
  const go = (url: string, e: MouseEvent) => {
    setShown(false);
    // A plain click: in this tab (Chrome's history menu); ⌘- or middle-click: a new tab behind.
    if (e.button === 1 || e.metaKey || e.ctrlKey) openAddress(url, { newTab: true, background: true });
    else openAddress(url, { tab });
  };
  return (
    <Popover open={shown} onOpenChange={setShown}>
      <PopoverTrigger asChild>
        <Button size="icon" variant="ghost" aria-label="History" title="History" className="shrink-0" data-testid="browser-history-button">
          <History />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className={popoutClass} data-testid="browser-history-popout">
        <div className="px-2 pb-1 pt-0.5 text-xs font-medium text-muted-foreground">Recent</div>
        {visits.length ? (
          visits.map((v) => (
            <button
              key={v.id}
              className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-foreground/[0.04]"
              onClick={(e) => go(v.url, e)}
              onAuxClick={(e) => e.button === 1 && go(v.url, e)}
              data-testid="browser-history-popout-row"
            >
              <SiteIcon url={v.url} />
              <span className="min-w-0 flex-1 truncate">{v.title || shownAddress(v.url)}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{new Date(v.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>
            </button>
          ))
        ) : (
          <p className="px-2 py-4 text-center text-xs text-muted-foreground">Pages you visit show up here.</p>
        )}
        <button
          className={footerClass}
          onClick={() => {
            setShown(false);
            openLibrary("history");
          }}
          data-testid="browser-history-show-all"
        >
          Show full history
        </button>
      </PopoverContent>
    </Popover>
  );
}

// ------------------------------------------------------------------ downloads

export function RecentDownloadsButton({ tab }: { tab: string }) {
  const shown = useDownloadsPopout((s) => s.tab === tab);
  const { data: downloads = [] } = useDownloads();
  const busy = downloads.some((d) => d.state === "started");
  return (
    <Popover open={shown} onOpenChange={(o) => setDownloadsPopout(o ? tab : null)}>
      <PopoverTrigger asChild>
        <Button size="icon" variant="ghost" aria-label="Downloads" title="Downloads" className="relative shrink-0" data-testid="browser-downloads-button" data-busy={busy || undefined}>
          <DownloadIcon />
          {/* Something's downloading: a ring that turns. */}
          {busy && <span className="pointer-events-none absolute inset-1 animate-spin rounded-full border-2 border-primary/25 border-t-primary" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className={popoutClass} onOpenAutoFocus={(e) => e.preventDefault()} data-testid="browser-downloads-popout">
        <div className="px-2 pb-1 pt-0.5 text-xs font-medium text-muted-foreground">Recent downloads</div>
        {downloads.length ? (
          downloads.slice(0, POPOUT_COUNT).map((d) => <DownloadRow key={d.id} download={d} compact onDone={() => setDownloadsPopout(null)} />)
        ) : (
          <p className="px-2 py-4 text-center text-xs text-muted-foreground">Files you download show up here.</p>
        )}
        <button
          className={footerClass}
          onClick={() => {
            setDownloadsPopout(null);
            openLibrary("downloads");
          }}
          data-testid="browser-downloads-show-all"
        >
          Show all downloads
        </button>
      </PopoverContent>
    </Popover>
  );
}

function DownloadRow({ download: d, compact, onDone }: { download: Download; compact?: boolean; onDone?: () => void }) {
  const canOpen = d.state === "done" && d.exists;
  const act = (fn: () => void) => {
    fn();
    onDone?.();
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className={cn("group flex items-center gap-2 rounded-md pl-2 pr-1 text-[13px] hover:bg-foreground/[0.04]", compact ? "h-11" : "h-12")} data-testid="download-row" data-state={d.state} data-exists={d.exists || undefined}>
          {!compact && <span className="w-11 shrink-0 text-xs tabular-nums text-muted-foreground">{new Date(d.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>}
          <button className="flex min-w-0 flex-1 items-center gap-2.5 text-left disabled:cursor-default" disabled={!canOpen} onClick={() => act(() => open(d))} title={canOpen ? "Open" : undefined} data-testid="download-open">
            <File className={cn("size-4 shrink-0", canOpen ? "text-muted-foreground" : "text-muted-foreground/50")} />
            <span className="min-w-0 flex-1">
              <span className={cn("block truncate", !canOpen && "text-muted-foreground", d.state === "done" && !d.exists && "line-through")}>{d.name || "Download"}</span>
              <span className={cn("block truncate text-xs", d.state === "failed" ? "text-destructive" : "text-muted-foreground")}>{statusText(d)}</span>
            </span>
          </button>
          {d.state === "started" && <span className="mr-1 size-3.5 shrink-0 animate-spin rounded-full border-2 border-primary/25 border-t-primary" />}
          <div className={cn("flex shrink-0", !compact && "opacity-0 group-hover:opacity-100")}>
            {canOpen && (
              <RowButton label={REVEAL} onClick={() => act(() => reveal(d))} testId="download-reveal">
                <FolderOpen />
              </RowButton>
            )}
            {!compact && d.state !== "started" && (
              <RowButton label="Remove from list" onClick={() => forget([d.id])} testId="download-forget">
                <X />
              </RowButton>
            )}
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem disabled={!canOpen} onSelect={() => act(() => open(d))}>
          Open
        </ContextMenuItem>
        <ContextMenuItem disabled={!canOpen} onSelect={() => act(() => reveal(d))}>
          {REVEAL}
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(d.url).catch((e: unknown) => showError(e, "Couldn't copy"))}>Copy download address</ContextMenuItem>
        {d.state !== "started" && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => forget([d.id])}>Remove from list</ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function RowButton({ label, onClick, children, testId }: { label: string; onClick: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground [&_svg]:size-3.5" aria-label={label} title={label} onClick={onClick} data-testid={testId}>
      {children}
    </button>
  );
}

/** The library's Downloads page: like History (search, grouped by day), every download kept. */
export function DownloadsSection() {
  const [text, setText] = useState("");
  const { data: downloads = [], isFetched } = useDownloads();
  const q = text.trim();
  const days = useMemo(() => byDay(downloads.filter((d) => matchesDownload(d, q))), [downloads, q]);
  const clear = async () => {
    if (!(await confirmDialog({ title: "Clear the downloads list?", message: "The files stay in your Downloads folder; only the list is cleared.", confirmLabel: "Clear", destructive: true }))) return;
    forget();
  };
  return (
    <div>
      <div className="flex items-center gap-2">
        <div className="relative max-w-md flex-1">
          <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search downloads" className="h-8 pl-8 text-[13px]" data-testid="downloads-search" />
        </div>
        <Button variant="outline" size="sm" className="ml-auto h-8 text-xs" disabled={!downloads.some((d) => d.state !== "started")} onClick={() => void clear()} data-testid="downloads-clear">
          <Trash2 className="size-3.5" /> Clear list
        </Button>
      </div>
      {isFetched && !days.length && <p className="py-12 text-center text-sm text-muted-foreground">{q ? "No downloads match." : "Files you download in Forgor (browser tabs, Slack, Gmail…) show up here."}</p>}
      {days.map((day) => (
        <section key={day.label} className="mt-6">
          <h2 className="mb-1 text-xs font-medium text-muted-foreground">{day.label}</h2>
          {day.items.map((d) => (
            <DownloadRow key={d.id} download={d} />
          ))}
        </section>
      ))}
    </div>
  );
}
