import { useEffect, useRef, useState } from "react";
import { Globe, Loader2 } from "lucide-react";
import { create } from "zustand";
import { setFolderIcon } from "@/data/notes";
import { iconFromPlugin } from "@/lib/folderIcon";
import { fetchFavicon } from "@/platform/favicon";
import { showError } from "@/components/Toasts";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Which folder the "Icon from a website" dialog is for (one at a time). */
const useAsk = create<{ folderId: string | null }>(() => ({ folderId: null }));

/**
 * Opens the dialog that gives a folder a website's icon. A tick later: it's opened from a popover or menu,
 * and closing those gives focus back to their trigger, which took it away from the address field.
 */
export const askFolderIconFromWebsite = (folderId: string) => void setTimeout(() => useAsk.setState({ folderId }), 0);

/** Mount once per window (Shell). */
export function FolderIconFromWebsiteHost() {
  const folderId = useAsk((s) => s.folderId);
  const close = () => useAsk.setState({ folderId: null });
  return (
    <Dialog open={!!folderId} onOpenChange={(open) => !open && close()}>
      {folderId && (
        <DialogContent title="Icon from a website" className="w-[420px]" data-testid="folder-icon-website-dialog">
          <IconFromWebsite key={folderId} folderId={folderId} onDone={close} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function IconFromWebsite({ folderId, onDone }: { folderId: string; onDone: () => void }) {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The icon found for `found`, scaled like an uploaded one. */
  const [icon, setIcon] = useState<string | null>(null);
  const [found, setFound] = useState("");
  const field = useRef<HTMLInputElement>(null);
  // The address field has the focus when the dialog opens (also if something else grabbed it on the way).
  useEffect(() => {
    const t = setTimeout(() => field.current?.focus(), 30);
    return () => clearTimeout(t);
  }, []);

  const look = async () => {
    const text = address.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    try {
      const scaled = await iconFromPlugin(await fetchFavicon(text));
      setIcon(scaled);
      setFound(text);
    } catch (e) {
      setIcon(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const use = () => {
    if (!icon) return;
    setFolderIcon(folderId, icon).then(onDone, (e) => showError(e, "Folder icon"));
  };
  const ready = !!icon && found === address.trim();

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) use();
        else void look();
      }}
    >
      <p className="text-sm text-muted-foreground">Type a website's address and Forgor uses its icon (the one the site shows in a browser tab).</p>
      <div className="mt-3 flex items-center gap-2">
        <Input
          ref={field}
          autoFocus
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          // A form with its default button (Use icon) disabled doesn't submit on Enter: handle it here.
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (ready) use();
            else void look();
          }}
          placeholder="acme.com"
          aria-label="Website address"
          spellCheck={false}
        />
        <Button type="button" variant="outline" disabled={!address.trim() || busy} onClick={() => void look()} data-testid="folder-icon-website-find">
          {busy ? <Loader2 className="animate-spin" /> : <Globe />} Find icon
        </Button>
      </div>
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
      {icon && (
        <div className="mt-3 flex items-center gap-3 rounded-md border p-2.5" data-testid="folder-icon-website-preview">
          <img src={icon} alt="" className="size-10 rounded object-contain" />
          <img src={icon} alt="" className="size-4 rounded-[2px] object-contain" />
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{found}</span>
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready} data-testid="folder-icon-website-use">
          Use icon
        </Button>
      </div>
    </form>
  );
}
