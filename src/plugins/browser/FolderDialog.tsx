import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Folder, FolderOpen, FolderPlus, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { BAR, OTHER, childrenOf, descendants, isFolder, type Favourite } from "./favourites";
import { closeFolderDialog, newFolder, noteRecentFolder, updateFavourite, useBrowser } from "./state";

/**
 * "Choose another folder…" from the star popover (like Chrome's Edit bookmark
 * dialog): name, address, and every folder as a tree to pick from, with
 * New folder (inside the picked one, named right away). Mounted once
 * (the plugin's `hosts`).
 */
export function FolderDialog() {
  const id = useBrowser((s) => s.folderDialog);
  const fav = useBrowser((s) => s.favourites.find((f) => f.id === id));
  return (
    <Dialog open={!!fav} onOpenChange={(o) => !o && closeFolderDialog()}>
      {fav && (
        <DialogContent title={isFolder(fav) ? "Edit folder" : "Edit favourite"} className="top-1/2 w-[460px] -translate-y-1/2" data-testid="favourite-folder-dialog">
          <Editor key={fav.id} fav={fav} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function Editor({ fav }: { fav: Favourite }) {
  const favourites = useBrowser((s) => s.favourites);
  const [name, setName] = useState(fav.title);
  const [url, setUrl] = useState(fav.url ?? "");
  const [picked, setPicked] = useState(fav.parent);
  const [renaming, setRenaming] = useState<string | null>(null);
  // Open: the roots and the folders on the way to where it is now.
  const [open, setOpen] = useState<Set<string>>(() => {
    const on = new Set<string>([BAR, OTHER]);
    let at: string | undefined = fav.parent;
    for (let i = 0; at && i < 50; i++) {
      on.add(at);
      at = favourites.find((f) => f.id === at)?.parent;
    }
    return on;
  });
  // A folder can't go inside itself or one of its own folders.
  const blocked = isFolder(fav) ? descendants(favourites, fav.id) : new Set<string>();
  const validUrl = isFolder(fav) || /^https?:\/\/\S+$/i.test(url.trim());

  const save = () => {
    if (!validUrl) return;
    updateFavourite(fav.id, { title: name.trim() || fav.title, parent: picked, ...(isFolder(fav) ? {} : { url: url.trim() }) });
    noteRecentFolder(picked);
    closeFolderDialog();
  };
  const addFolder = () => {
    const folder = newFolder(picked, "New folder");
    setOpen((s) => new Set([...s, picked]));
    setPicked(folder);
    setRenaming(folder);
  };

  const row = (id: string, title: string, depth: number, root: boolean) => {
    const kids = childrenOf(favourites, id).filter((f) => isFolder(f) && !blocked.has(f.id));
    const expanded = open.has(id);
    const toggle = () => setOpen((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));
    return (
      <div key={id}>
        <div
          role="treeitem"
          aria-selected={picked === id}
          aria-expanded={kids.length ? expanded : undefined}
          onClick={() => setPicked(id)}
          onDoubleClick={toggle}
          className={cn("flex h-7 cursor-pointer items-center gap-1.5 rounded-md pr-2 text-[13px]", picked === id ? "bg-primary/15 text-foreground" : "hover:bg-foreground/[0.04]")}
          style={{ paddingLeft: 4 + depth * 16 }}
          data-testid="folder-choice"
          data-title={title}
        >
          <button
            type="button"
            className={cn("flex size-4 shrink-0 items-center justify-center text-muted-foreground", !kids.length && "invisible")}
            onClick={(e) => {
              e.stopPropagation();
              toggle();
            }}
            aria-label={expanded ? "Collapse" : "Expand"}
            tabIndex={-1}
          >
            {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
          {root && id === BAR ? <Star className="size-4 shrink-0 text-muted-foreground" /> : picked === id ? <FolderOpen className="size-4 shrink-0 text-muted-foreground" /> : <Folder className="size-4 shrink-0 text-muted-foreground" />}
          {renaming === id ? (
            <RenameInput
              value={title}
              onDone={(text) => {
                if (text.trim()) updateFavourite(id, { title: text.trim() });
                setRenaming(null);
              }}
            />
          ) : (
            <span className="truncate">{title}</span>
          )}
        </div>
        {expanded && kids.map((k) => row(k.id, k.title, depth + 1, false))}
      </div>
    );
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!renaming) save();
      }}
    >
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Name
        <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus className="h-8 text-[13px] text-foreground" data-testid="folder-dialog-name" />
      </label>
      {!isFolder(fav) && (
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Address
          <Input value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} className={cn("h-8 text-[13px] text-foreground", !validUrl && "border-destructive")} data-testid="folder-dialog-url" />
        </label>
      )}
      <div className="flex flex-col gap-1 text-xs text-muted-foreground">
        Folder
        <div role="tree" aria-label="Folder" className="h-56 overflow-y-auto rounded-md border bg-background p-1 text-foreground" data-testid="folder-dialog-tree">
          {row(BAR, "Favourites bar", 0, true)}
          {row(OTHER, "Other favourites", 0, true)}
        </div>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={addFolder} data-testid="folder-dialog-new-folder">
          <FolderPlus className="size-3.5" /> New folder
        </Button>
        <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={closeFolderDialog}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!validUrl} data-testid="folder-dialog-save">
          Save
        </Button>
      </div>
    </form>
  );
}

/** A new folder's name, typed in place: Enter or leaving keeps it, Esc keeps "New folder". */
function RenameInput({ value, onDone }: { value: string; onDone: (text: string) => void }) {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <input
      ref={ref}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => onDone(text)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onDone(text);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onDone(value);
        }
      }}
      className="h-6 min-w-0 flex-1 rounded border bg-background px-1.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label="Folder name"
      data-testid="folder-dialog-rename"
    />
  );
}
