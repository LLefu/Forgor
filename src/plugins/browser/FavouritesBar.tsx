import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { ChevronsRight, Folder, FolderOpen, Pencil, SquareArrowOutUpRight, Star, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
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
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import { focusBrowserView } from "@/platform/browser";
import { useShortcutLabel } from "@/app/shortcuts";
import { BAR, OTHER, childrenOf, descendants, isFolder, linksIn, type Favourite } from "./favourites";
import { SiteIcon } from "./SuggestingInput";
import { closeStar, noteRecentFolder, openAddress, openFolderDialog, openFavourites, openFolderInTabs, openStar, removeFavourite, updateFavourite, useBrowser, useFavouriteOf } from "./state";

/** ⌘- or middle-click: a new tab behind this one. */
const wantsNewTab = (e: MouseEvent) => e.button === 1 || e.metaKey || e.ctrlKey;

/** The folder menu's last option: opens the folder dialog. */
const CHOOSE = "~choose";

// ------------------------------------------------------------------ the star

/** The star in the address bar: click (or ⌘D) stars the page and opens a popover to name it and pick a folder. */
export function StarButton({ id, url }: { id: string; url: string }) {
  const fav = useFavouriteOf(url);
  const open = useBrowser((s) => s.starTab === id);
  const keys = useShortcutLabel("browser:star");
  if (!url) return null;
  return (
    <Popover
      open={open && !!fav}
      onOpenChange={(o) => {
        if (o) return;
        closeStar();
        void focusBrowserView(id).catch(() => {});
      }}
    >
      <PopoverAnchor asChild>
        <span className="flex shrink-0">
          <Tooltip content={fav ? "Edit this favourite" : `Add to favourites${keys ? ` (${keys})` : ""}`}>
            <button
              type="button"
              onClick={() => openStar(id)}
              className={cn("flex size-6 items-center justify-center rounded hover:bg-foreground/[0.06]", fav ? "text-amber-500" : "text-muted-foreground")}
              aria-label={fav ? "Edit this favourite" : "Add to favourites"}
              aria-pressed={!!fav}
              data-testid="browser-star"
            >
              <Star className={cn("size-3.5", fav && "fill-current")} />
            </button>
          </Tooltip>
        </span>
      </PopoverAnchor>
      {fav && (
        <PopoverContent align="end" className="w-72 p-3" data-testid="browser-star-popover">
          <EditFavourite fav={fav} onDone={closeStar} title="Favourite added" />
        </PopoverContent>
      )}
    </Popover>
  );
}

/** Name, address (not for folders) and folder of a favourite; Remove and Done. */
export function EditFavourite({ fav, onDone, title }: { fav: Favourite; onDone: () => void; title: string }) {
  const favourites = useBrowser((s) => s.favourites);
  const [name, setName] = useState(fav.title);
  const [url, setUrl] = useState(fav.url ?? "");
  const recent = useBrowser((s) => s.recentFolders);
  // Like Chrome: where it is, the two roots, folders used lately, then "Choose another folder…" (the whole tree).
  const blocked = isFolder(fav) ? descendants(favourites, fav.id) : new Set<string>();
  const nameOf = (id: string) => (id === BAR ? "Favourites bar" : id === OTHER ? "Other favourites" : (favourites.find((f) => f.id === id)?.title ?? ""));
  const folderIds = [...new Set([fav.parent, BAR, OTHER, ...recent.filter((id) => favourites.some((f) => f.id === id && isFolder(f)))])].filter((id) => !blocked.has(id));
  const keepTyped = () => {
    const change: Partial<Favourite> = { title: name.trim() || fav.title };
    if (!isFolder(fav) && /^https?:\/\/\S+$/i.test(url.trim())) change.url = url.trim();
    updateFavourite(fav.id, change);
  };
  const done = () => {
    keepTyped();
    onDone();
  };
  return (
    <form
      className="flex flex-col gap-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        done();
      }}
    >
      <p className="text-[13px] font-medium">{title}</p>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Name
        <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus onFocus={(e) => e.target.select()} className="h-8 text-[13px] text-foreground" data-testid="favourite-name" />
      </label>
      {!isFolder(fav) && (
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Address
          <Input value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} className="h-8 text-[13px] text-foreground" data-testid="favourite-url" />
        </label>
      )}
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Folder
        <Select
          value={fav.parent}
          onChange={(parent) => {
            if (parent === CHOOSE) {
              keepTyped();
              onDone();
              openFolderDialog(fav.id);
              return;
            }
            updateFavourite(fav.id, { parent });
            noteRecentFolder(parent);
          }}
          options={[...folderIds.map((id) => ({ value: id, label: nameOf(id) })), { value: CHOOSE, label: "Choose another folder…" }]}
          className="text-foreground"
          aria-label="Folder"
          data-testid="favourite-folder"
        />
      </label>
      <div className="mt-1 flex justify-between">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-destructive"
          onClick={() => {
            removeFavourite(fav.id);
            onDone();
          }}
          data-testid="favourite-remove"
        >
          Remove
        </Button>
        <Button type="submit" size="sm" data-testid="favourite-done">
          Done
        </Button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ the bar

/** The favourites bar under the address bar (⇧⌘B shows or hides it): pages and folders, what doesn't fit in a » menu. */
export function FavouritesBar({ id }: { id: string }) {
  const shown = useBrowser((s) => s.settings.favouritesBar);
  const favourites = useBrowser((s) => s.favourites);
  const items = childrenOf(favourites, BAR);
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(items.length);

  // How many items fit before the » button (measured from the drawn items; the rest are hidden and listed in the menu).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const children = [...el.querySelectorAll<HTMLElement>("[data-bar-item]")];
      const room = el.clientWidth - 32;
      let n = 0;
      for (const c of children) {
        if (c.offsetLeft + c.offsetWidth > room && n < children.length) break;
        n++;
      }
      // Everything fits without the » button: use its room too.
      const last = children[children.length - 1];
      if (last && last.offsetLeft + last.offsetWidth <= el.clientWidth) n = children.length;
      setFit(n);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [items.length, favourites]);

  // Nothing on the bar yet: no bar (a hint there only took room).
  if (!shown || !items.length) return null;
  return (
    <div ref={box} className="relative flex h-8 shrink-0 items-center gap-0.5 overflow-hidden px-2" data-testid="browser-favourites-bar">
      {items.map((f, i) => (
        <div key={f.id} data-bar-item className={cn("flex shrink-0", i >= fit && "invisible")} aria-hidden={i >= fit || undefined}>
          {isFolder(f) ? <BarFolder id={id} folder={f} /> : <BarLink id={id} fav={f} />}
        </div>
      ))}
      {fit < items.length && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button className="absolute right-2 flex h-6 items-center rounded-md px-1.5 text-muted-foreground hover:bg-foreground/[0.06]" aria-label="More favourites" data-testid="browser-favourites-more">
              <ChevronsRight className="size-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-[60vh] overflow-y-auto">
            <MenuEntries id={id} items={items.slice(fit)} />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

function FavouriteMenu({ fav, onEdit }: { fav: Favourite; onEdit: () => void }) {
  return (
    <ContextMenuContent>
      {fav.url ? (
        <ContextMenuItem onSelect={() => openAddress(fav.url!, { newTab: true, background: true })}>
          <SquareArrowOutUpRight /> Open in new tab
        </ContextMenuItem>
      ) : (
        <ContextMenuItem onSelect={() => void openFolderInTabs(fav.id)}>
          <FolderOpen /> Open all in tabs
        </ContextMenuItem>
      )}
      <ContextMenuItem onSelect={onEdit}>
        <Pencil /> Edit…
      </ContextMenuItem>
      <ContextMenuItem onSelect={openFavourites}>
        <Star /> Manage favourites
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem destructive onSelect={() => removeFavourite(fav.id)}>
        <Trash2 /> Delete
      </ContextMenuItem>
    </ContextMenuContent>
  );
}

/** A favourite on the bar, with its edit popover from the right-click menu. */
function Editable({ fav, children }: { fav: Favourite; children: React.ReactNode }) {
  const [editing, setEditing] = useState(false);
  return (
    <Popover open={editing} onOpenChange={setEditing}>
      <ContextMenu>
        <PopoverAnchor asChild>
          <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        </PopoverAnchor>
        <FavouriteMenu fav={fav} onEdit={() => setTimeout(() => setEditing(true), 0)} />
      </ContextMenu>
      <PopoverContent className="w-72 p-3">
        <EditFavourite fav={fav} title={isFolder(fav) ? "Edit folder" : "Edit favourite"} onDone={() => setEditing(false)} />
      </PopoverContent>
    </Popover>
  );
}

const itemCls = "flex h-6 max-w-44 items-center gap-1.5 rounded-md px-1.5 text-xs hover:bg-foreground/[0.06]";

function BarLink({ id, fav }: { id: string; fav: Favourite }) {
  const url = fav.url!;
  return (
    <Editable fav={fav}>
      <button
        className={itemCls}
        title={`${fav.title}\n${url}`}
        onClick={(e) => openAddress(url, wantsNewTab(e) ? { newTab: true, background: true } : { tab: id })}
        onAuxClick={(e) => e.button === 1 && openAddress(url, { newTab: true, background: true })}
        data-testid="browser-favourite"
      >
        <SiteIcon url={url} className="size-3.5" />
        <span className="truncate">{fav.title}</span>
      </button>
    </Editable>
  );
}

function BarFolder({ id, folder }: { id: string; folder: Favourite }) {
  return (
    <DropdownMenu modal={false}>
      <Editable fav={folder}>
        <DropdownMenuTrigger asChild>
          <button
            className={cn(itemCls, "data-[state=open]:bg-foreground/[0.06]")}
            onAuxClick={(e) => e.button === 1 && void openFolderInTabs(folder.id)}
            data-testid="browser-favourite-folder"
          >
            <Folder className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{folder.title}</span>
          </button>
        </DropdownMenuTrigger>
      </Editable>
      <DropdownMenuContent className="max-h-[60vh] overflow-y-auto">
        <FolderEntries id={id} folder={folder.id} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A folder's contents in a menu, then "Open all in tabs". */
function FolderEntries({ id, folder }: { id: string; folder: string }) {
  const favourites = useBrowser((s) => s.favourites);
  const items = childrenOf(favourites, folder);
  const links = linksIn(favourites, folder).length;
  return (
    <>
      {!items.length && <p className="px-2 py-1.5 text-xs text-muted-foreground">Empty</p>}
      <MenuEntries id={id} items={items} />
      {links > 1 && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void openFolderInTabs(folder)} data-testid="browser-open-all">
            <FolderOpen /> Open all {links} in tabs
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}

function MenuEntries({ id, items }: { id: string; items: Favourite[] }) {
  return (
    <>
      {items.map((f) =>
        isFolder(f) ? (
          <DropdownMenuSub key={f.id}>
            <DropdownMenuSubTrigger>
              <Folder /> <span className="max-w-64 truncate">{f.title}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-[60vh] overflow-y-auto">
              <FolderEntries id={id} folder={f.id} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : (
          <DropdownMenuItem
            key={f.id}
            onSelect={(e) => {
              const ev = (e as unknown as { detail?: { originalEvent?: MouseEvent } }).detail?.originalEvent;
              openAddress(f.url!, ev && (ev.metaKey || ev.ctrlKey) ? { newTab: true, background: true } : { tab: id });
            }}
            onAuxClick={(e) => e.button === 1 && openAddress(f.url!, { newTab: true, background: true })}
            data-testid="browser-favourite-menu-item"
          >
            <SiteIcon url={f.url!} />
            <span className="max-w-72 truncate">{f.title}</span>
          </DropdownMenuItem>
        ),
      )}
    </>
  );
}
