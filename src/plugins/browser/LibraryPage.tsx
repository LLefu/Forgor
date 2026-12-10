import { useMemo, useState, type DragEvent, type MouseEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Download, Folder, FolderOpen, FolderPlus, History, MoreHorizontal, Pencil, Search, ShieldAlert, SquareArrowOutUpRight, Trash2, X } from "lucide-react";
import { useUI } from "@/app/store";
import { PageHeader } from "@/features/todos/TodosPage";
import { Segmented } from "@/features/themes/Segmented";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { confirmDialog } from "@/components/ConfirmDialog";
import { showError } from "@/components/Toasts";
import { cn } from "@/lib/utils";
import { clearVisits, deleteSiteVisits, deleteVisit, listVisits, type Visit } from "@/data/browserHistory";
import { browserImportOpenAccess, browserImportSources, type ImportSource } from "@/platform/browser";
import { hostOf, shownAddress } from "./address";
import { BAR, OTHER, childrenOf, isFolder, linksIn, type Favourite } from "./favourites";
import { EditFavourite } from "./FavouritesBar";
import { SiteIcon } from "./SuggestingInput";
import {
  LIBRARY,
  PLUGIN,
  historyChanged,
  historyQueryKey,
  importFrom,
  closeFavourites,
  moveFavourite,
  newFolder,
  openAddress,
  openFolderInTabs,
  removeFavourite,
  useBrowser,
  type ImportOutcome,
  type LibrarySection,
} from "./state";

export const SECTIONS: { value: LibrarySection; label: string }[] = [
  { value: "history", label: "History" },
  { value: "import", label: "Import" },
];

export const sectionOf = (param: string | undefined): LibrarySection => (param === "import" ? "import" : "history");

/** ⌘- or middle-click: a new tab behind; a plain click: a new tab in front. */
const openFrom = (url: string, e: MouseEvent) => openAddress(url, { newTab: true, background: e.button === 1 || e.metaKey || e.ctrlKey });

/** The browser's history and import, one page with a switch (the section is the tab's param). Favourites are managed in a dialog (`FavouritesDialog`). */
export function LibraryPage({ param }: { param: string | undefined }) {
  const section = sectionOf(param);
  const go = (s: LibrarySection) => useUI.getState().openInTab({ kind: "plugin", plugin: PLUGIN, page: LIBRARY, param: s });
  return (
    <div className="h-full overflow-y-auto" data-testid="browser-library" data-section={section}>
      <PageHeader title={SECTIONS.find((s) => s.value === section)!.label} icon={section === "history" ? <History className="size-4" /> : <Download className="size-4" />}>
        <Segmented label="Show" value={section} onChange={go} options={SECTIONS} testId="browser-library-switch" />
      </PageHeader>
      <div className="px-8 pb-10">
        {section === "history" && <HistorySection />}
        {section === "import" && <ImportSection />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ favourites

const DRAG_TYPE = "application/x-forgor-favourite";
type DropAt = { id: string; where: "before" | "after" | "into" } | { root: string };

/** The favourites manager: the toolbar menu's Favourites, as a dialog over the page. Mounted once (the plugin's `hosts`). */
export function FavouritesDialog() {
  const open = useBrowser((s) => s.favouritesOpen);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeFavourites()}>
      {open && (
        <DialogContent title="Favourites" className="top-1/2 flex max-h-[80vh] w-[620px] -translate-y-1/2 flex-col" data-testid="favourites-dialog">
          <div className="-mx-5 min-h-0 flex-1 overflow-y-auto px-5 pb-1">
            <FavouritesSection />
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}

function FavouritesSection() {
  const favourites = useBrowser((s) => s.favourites);
  const [text, setText] = useState("");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropAt | null>(null);
  const q = text.trim().toLowerCase();
  const found = q ? favourites.filter((f) => f.url && `${f.title} ${f.url}`.toLowerCase().includes(q)) : [];

  const toggle = (id: string) => setClosed((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));

  const whereOn = (e: DragEvent, f: Favourite): DropAt => {
    const r = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    if (isFolder(f) && y > 0.25 && y < 0.75) return { id: f.id, where: "into" };
    return { id: f.id, where: y < 0.5 ? "before" : "after" };
  };
  const doDrop = (at: DropAt) => {
    if (!dragging) return;
    if ("root" in at) return moveFavourite(dragging, at.root);
    if (at.id === dragging) return;
    const target = favourites.find((f) => f.id === at.id);
    if (!target) return;
    if (at.where === "into") return moveFavourite(dragging, target.id, 0);
    const siblings = childrenOf(
      favourites.filter((f) => f.id !== dragging),
      target.parent,
    );
    const i = siblings.findIndex((f) => f.id === target.id);
    moveFavourite(dragging, target.parent, i + (at.where === "after" ? 1 : 0));
  };
  const endDrag = () => {
    setDragging(null);
    setDrop(null);
  };

  const rows = (parent: string, depth: number): React.ReactNode[] =>
    childrenOf(favourites, parent).flatMap((f) => {
      const open = !closed.has(f.id);
      const marker = drop && "id" in drop && drop.id === f.id ? drop.where : null;
      const row = (
        <FavouriteRow
          key={f.id}
          fav={f}
          depth={depth}
          open={open}
          onToggle={() => toggle(f.id)}
          marker={marker}
          dragged={dragging === f.id}
          drag={{
            draggable: true,
            onDragStart: (e) => {
              e.dataTransfer.setData(DRAG_TYPE, f.id);
              e.dataTransfer.effectAllowed = "move";
              setDragging(f.id);
            },
            onDragEnd: endDrag,
            onDragOver: (e) => {
              if (!dragging) return;
              e.preventDefault();
              e.stopPropagation();
              setDrop(whereOn(e, f));
            },
            onDrop: (e) => {
              e.preventDefault();
              e.stopPropagation();
              doDrop(whereOn(e, f));
              endDrag();
            },
          }}
        />
      );
      return isFolder(f) && open ? [row, ...rows(f.id, depth + 1)] : [row];
    });

  const root = (id: string, title: string) => (
    <section
      key={id}
      className={cn("mt-5 rounded-lg", drop && "root" in drop && drop.root === id && "bg-primary/5 ring-1 ring-primary/40")}
      onDragOver={(e) => {
        if (!dragging) return;
        e.preventDefault();
        setDrop({ root: id });
      }}
      onDrop={(e) => {
        e.preventDefault();
        doDrop({ root: id });
        endDrag();
      }}
      data-testid={`favourites-${id}`}
    >
      <div className="mb-1 flex items-center gap-2">
        <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
        <span className="text-xs text-muted-foreground/70">{childrenOf(favourites, id).length || ""}</span>
        <Button variant="ghost" size="sm" className="ml-auto h-7 text-xs" onClick={() => newFolder(id)} data-testid="favourites-new-folder">
          <FolderPlus className="size-3.5" /> New folder
        </Button>
      </div>
      {childrenOf(favourites, id).length ? rows(id, 0) : <p className="rounded-md border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">Nothing here yet. Drag favourites here, or star a page.</p>}
    </section>
  );

  return (
    <div>
      <div className="relative max-w-md">
        <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search favourites" className="h-8 pl-8 text-[13px]" data-testid="favourites-search" />
      </div>
      {q ? (
        <div className="mt-4">
          {found.length ? found.map((f) => <FavouriteRow key={f.id} fav={f} depth={0} open onToggle={() => {}} marker={null} dragged={false} />) : <p className="py-8 text-center text-sm text-muted-foreground">No favourites match.</p>}
        </div>
      ) : (
        <>
          {root(BAR, "Favourites bar")}
          {root(OTHER, "Other favourites")}
        </>
      )}
    </div>
  );
}

function FavouriteRow({
  fav,
  depth,
  open,
  onToggle,
  marker,
  dragged,
  drag,
}: {
  fav: Favourite;
  depth: number;
  open: boolean;
  onToggle: () => void;
  marker: "before" | "after" | "into" | null;
  dragged: boolean;
  drag?: React.HTMLAttributes<HTMLDivElement> & { draggable?: boolean };
}) {
  const [editing, setEditing] = useState(false);
  const favourites = useBrowser((s) => s.favourites);
  const folder = isFolder(fav);
  const links = folder ? linksIn(favourites, fav.id).length : 0;
  return (
    <Popover open={editing} onOpenChange={setEditing}>
      <ContextMenu>
        <PopoverAnchor asChild>
          <ContextMenuTrigger asChild>
            <div
              {...drag}
              className={cn(
                "group relative flex h-8 items-center gap-2 rounded-md pr-1 text-[13px] hover:bg-foreground/[0.04]",
                dragged && "opacity-40",
                marker === "into" && "bg-primary/10 ring-1 ring-primary/40",
                marker === "before" && "before:absolute before:inset-x-0 before:-top-px before:h-0.5 before:bg-primary",
                marker === "after" && "after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-primary",
              )}
              style={{ paddingLeft: 8 + depth * 20 }}
              data-testid="favourite-row"
              data-title={fav.title}
            >
              {folder ? (
                <button className="flex flex-1 items-center gap-2 truncate text-left" onClick={onToggle} aria-expanded={open}>
                  {open ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
                  <Folder className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium">{fav.title}</span>
                </button>
              ) : (
                <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={(e) => openFrom(fav.url!, e)} onAuxClick={(e) => e.button === 1 && openFrom(fav.url!, e)}>
                  <span className="w-3.5 shrink-0" />
                  <SiteIcon url={fav.url!} />
                  <span className="truncate">{fav.title}</span>
                  <span className="min-w-0 truncate text-xs text-muted-foreground">{shownAddress(fav.url!)}</span>
                </button>
              )}
              <div className="flex shrink-0 items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
                <RowButton label="Edit" onClick={() => setEditing(true)} testId="favourite-edit">
                  <Pencil />
                </RowButton>
                <RowButton label="Delete" onClick={() => void deleteFavourite(fav, links)} testId="favourite-delete">
                  <Trash2 />
                </RowButton>
              </div>
            </div>
          </ContextMenuTrigger>
        </PopoverAnchor>
        <ContextMenuContent>
          {folder ? (
            <ContextMenuItem disabled={!links} onSelect={() => void openFolderInTabs(fav.id)}>
              <FolderOpen /> Open all {links || ""} in tabs
            </ContextMenuItem>
          ) : (
            <ContextMenuItem onSelect={() => openAddress(fav.url!, { newTab: true, background: true })}>
              <SquareArrowOutUpRight /> Open in new tab
            </ContextMenuItem>
          )}
          <ContextMenuItem onSelect={() => setTimeout(() => setEditing(true), 0)}>
            <Pencil /> Edit…
          </ContextMenuItem>
          {folder && (
            <ContextMenuItem onSelect={() => newFolder(fav.id)}>
              <FolderPlus /> New folder inside
            </ContextMenuItem>
          )}
          <ContextMenuSeparator />
          <ContextMenuItem destructive onSelect={() => void deleteFavourite(fav, links)}>
            <Trash2 /> Delete
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <PopoverContent className="w-72 p-3">
        <EditFavourite fav={fav} title={folder ? "Edit folder" : "Edit favourite"} onDone={() => setEditing(false)} />
      </PopoverContent>
    </Popover>
  );
}

/** A folder with things in it asks first. */
async function deleteFavourite(fav: Favourite, links: number) {
  const hasContent = isFolder(fav) && useBrowser.getState().favourites.some((f) => f.parent === fav.id);
  if (hasContent && !(await confirmDialog({ title: `Delete “${fav.title}”?`, message: `The folder and everything in it${links ? ` (${links} favourites and any folders)` : ""} will be deleted.`, confirmLabel: "Delete", destructive: true }))) return;
  removeFavourite(fav.id);
}

function RowButton({ label, onClick, children, testId }: { label: string; onClick: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground [&_svg]:size-3.5" aria-label={label} title={label} onClick={onClick} data-testid={testId}>
      {children}
    </button>
  );
}

// ------------------------------------------------------------------ history

const PAGE_SIZE = 200;

function dayLabel(at: number, now = new Date()): string {
  const d = new Date(at);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

function HistorySection() {
  const [text, setText] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const q = text.trim();
  const { data: visits = [], isFetched } = useQuery({
    queryKey: historyQueryKey("list", q, limit),
    queryFn: () => listVisits({ text: q, limit: limit + 1 }),
    placeholderData: (prev) => prev,
  });
  const more = visits.length > limit;
  const days = useMemo(() => {
    const out: { label: string; visits: Visit[] }[] = [];
    for (const v of visits.slice(0, limit)) {
      const label = dayLabel(v.at);
      if (out[out.length - 1]?.label !== label) out.push({ label, visits: [] });
      out[out.length - 1].visits.push(v);
    }
    return out;
  }, [visits, limit]);

  const clear = async (label: string, since?: number) => {
    if (!(await confirmDialog({ title: `Clear ${label}?`, message: "Visits are deleted from Forgor's browser history. Favourites, logins and site data stay.", confirmLabel: "Clear", destructive: true }))) return;
    await clearVisits(since).catch(showError);
    historyChanged();
  };
  const now = Date.now();
  const midnight = new Date(new Date().setHours(0, 0, 0, 0)).getTime();

  return (
    <div>
      <div className="flex items-center gap-2">
        <div className="relative max-w-md flex-1">
          <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setLimit(PAGE_SIZE);
            }}
            placeholder="Search history"
            className="h-8 pl-8 text-[13px]"
            data-testid="history-search"
          />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="ml-auto h-8 text-xs" data-testid="history-clear">
              <Trash2 className="size-3.5" /> Clear history
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => void clear("the last hour", now - 3_600_000)}>The last hour</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void clear("today's history", midnight)}>Today</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void clear("the last 7 days", now - 7 * 86_400_000)}>The last 7 days</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={() => void clear("all history")} data-testid="history-clear-all">
              All history
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {isFetched && !visits.length && <p className="py-12 text-center text-sm text-muted-foreground">{q ? "Nothing in the history matches." : "Pages you visit in Forgor's browser show up here."}</p>}
      {days.map((d) => (
        <section key={d.label} className="mt-6">
          <h2 className="mb-1 text-xs font-medium text-muted-foreground">{d.label}</h2>
          {d.visits.map((v) => (
            <VisitRow key={v.id} visit={v} />
          ))}
        </section>
      ))}
      {more && (
        <div className="mt-4 flex justify-center">
          <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + PAGE_SIZE)} data-testid="history-more">
            Show more
          </Button>
        </div>
      )}
    </div>
  );
}

function VisitRow({ visit }: { visit: Visit }) {
  const host = hostOf(visit.url);
  const remove = () => void deleteVisit(visit.id).then(historyChanged, showError);
  const removeSite = async () => {
    if (!(await confirmDialog({ title: `Delete all visits to ${host.replace(/^www\./, "")}?`, confirmLabel: "Delete", destructive: true }))) return;
    await deleteSiteVisits(host).catch(showError);
    historyChanged();
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="group flex h-8 items-center gap-2 rounded-md pl-2 pr-1 text-[13px] hover:bg-foreground/[0.04]" data-testid="history-row">
          <span className="w-11 shrink-0 text-xs tabular-nums text-muted-foreground">{new Date(visit.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>
          <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={(e) => openFrom(visit.url, e)} onAuxClick={(e) => e.button === 1 && openFrom(visit.url, e)}>
            <SiteIcon url={visit.url} />
            <span className="truncate">{visit.title || shownAddress(visit.url)}</span>
            <span className="min-w-0 shrink-0 truncate text-xs text-muted-foreground">{host.replace(/^www\./, "")}</span>
          </button>
          {visit.source && <span className="shrink-0 text-[11px] capitalize text-muted-foreground/70">{visit.source}</span>}
          <div className="flex shrink-0 opacity-0 group-hover:opacity-100">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground" aria-label="More">
                  <MoreHorizontal className="size-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void removeSite()}>
                  <Trash2 /> Delete all from this site
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <RowButton label="Delete from history" onClick={remove} testId="history-delete">
              <X />
            </RowButton>
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => openAddress(visit.url, { newTab: true, background: true })}>
          <SquareArrowOutUpRight /> Open in new tab
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={remove}>
          <X /> Delete from history
        </ContextMenuItem>
        <ContextMenuItem destructive onSelect={() => void removeSite()}>
          <Trash2 /> Delete all from this site
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

// ------------------------------------------------------------------ import

function ImportSection() {
  const { data: sources, refetch, isFetching } = useQuery({ queryKey: ["browser-import-sources"], queryFn: browserImportSources });
  return (
    <div className="max-w-2xl">
      <p className="text-[13px] text-muted-foreground">Bring your favourites and history over from another browser on this computer. Passwords and cookies can't be imported: you sign in to sites again in Forgor's browser.</p>
      {sources && !sources.length && <p className="mt-6 text-sm text-muted-foreground">No Chrome, Safari or Zen found on this computer.</p>}
      <div className="mt-6 flex flex-col gap-3">
        {sources?.map((s) => (
          <ImportCard key={s.id} source={s} onCheckAgain={() => void refetch()} checking={isFetching} />
        ))}
      </div>
    </div>
  );
}

function ImportCard({ source, onCheckAgain, checking }: { source: ImportSource; onCheckAgain: () => void; checking: boolean }) {
  const [favourites, setFavourites] = useState(true);
  const [history, setHistory] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<ImportOutcome | null>(null);
  const name = source.profile ? `${source.browser} · ${source.profile}` : source.browser;
  const run = async () => {
    setBusy(true);
    try {
      const outcome = await importFrom(source, { favourites, history });
      if (outcome) setDone(outcome);
    } catch (e) {
      showError(e, `Couldn't import from ${source.browser}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rounded-lg border p-4" data-testid="import-source" data-source={source.id}>
      <div className="flex items-center gap-3">
        <span className="text-[13px] font-medium">{name}</span>
        {!source.needsAccess && (
          <div className="ml-auto flex items-center gap-4">
            <label className="flex items-center gap-1.5 text-xs">
              <Checkbox checked={favourites} onChange={setFavourites} /> Favourites
            </label>
            <label className="flex items-center gap-1.5 text-xs">
              <Checkbox checked={history} onChange={setHistory} /> History (last year)
            </label>
            <Button size="sm" disabled={busy || (!favourites && !history)} onClick={() => void run()} data-testid="import-run">
              {busy ? "Importing…" : "Import"}
            </Button>
          </div>
        )}
      </div>
      {source.needsAccess && (
        <div className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
          <div className="flex-1">
            macOS only lets apps read {source.browser}'s favourites and history with <b className="font-medium text-foreground">Full Disk Access</b>. Turn it on for Forgor in System Settings, quit and reopen Forgor, then check again. Or skip {source.browser}.
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant="outline" onClick={() => void browserImportOpenAccess().catch(showError)} data-testid="import-open-access">
                Open System Settings
              </Button>
              <Button size="sm" variant="ghost" disabled={checking} onClick={onCheckAgain}>
                Check again
              </Button>
            </div>
          </div>
        </div>
      )}
      {done && (
        <p className="mt-3 text-xs text-muted-foreground" data-testid="import-result">
          {[favourites && `${done.favourites} new favourite${done.favourites === 1 ? "" : "s"}`, history && `${done.visits.toLocaleString()} new visit${done.visits === 1 ? "" : "s"}`].filter(Boolean).join(" and ")} added.
          {done.problems.length > 0 && <span className="mt-1 block text-destructive">{done.problems.join(" ")}</span>}
        </p>
      )}
    </div>
  );
}
