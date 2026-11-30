import { useQuery } from "@tanstack/react-query";
import { ImageIcon, Trash2 } from "lucide-react";
import * as notes from "@/data/notes";
import { pickAttachment } from "@/components/AttachmentPicker";
import { showError } from "@/components/Toasts";
import { dirname, relativePath } from "@/lib/paths";

/**
 * A note's cover: an image across the top, kept as `cover: _attachments/…` in
 * the front matter (relative to the note, so other apps and plugins read the
 * same thing; plugins get its address with `attachmentUrl`).
 */

const COVER_TYPES = ["png", "jpg", "jpeg", "gif", "webp", "avif"];
const isCoverType = (path: string) => COVER_TYPES.includes(path.slice(path.lastIndexOf(".") + 1).toLowerCase());

export function useNoteCover(noteId: string) {
  return useQuery({
    queryKey: ["noteCover", noteId],
    queryFn: async () => {
      const opened = await notes.readNote(noteId);
      const rel = typeof opened?.data.cover === "string" ? opened.data.cover : null;
      return { rel, url: rel ? await notes.attachmentUrl(noteId, rel) : null };
    },
  });
}

/** Pick an image from the note's _attachments, or upload one, and make it the cover. */
export async function chooseCover(noteId: string, notePath: string) {
  const dir = dirname(notePath);
  const existing = (await notes.listAttachments(dir)).filter(isCoverType);
  let rel: string | null;
  const choice = existing.length ? await pickAttachment("image", existing) : { type: "upload" as const };
  if (!choice) return;
  if (choice.type === "existing") rel = encodeURI(relativePath(dir, choice.path));
  else rel = await uploadCover(noteId);
  if (rel) await setCover(noteId, rel);
}

function uploadCover(noteId: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = COVER_TYPES.map((e) => "." + e).join(",");
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      if (!isCoverType(file.name)) return reject(new Error("A cover must be a PNG, JPEG, GIF, WebP or AVIF image."));
      try {
        resolve((await notes.saveAttachment(noteId, file.name, new Uint8Array(await file.arrayBuffer()))).rel);
      } catch (e) {
        reject(e);
      }
    });
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

/**
 * Set (or with null remove) the cover. The `cover_…` keys that belonged to the
 * old one (a plugin's `cover_url`, `cover_credit`) go too; the image file stays
 * (another note may use it).
 */
export async function setCover(noteId: string, rel: string | null) {
  const opened = await notes.readNote(noteId);
  const stale = Object.keys(opened?.data ?? {}).filter((k) => k.startsWith("cover_"));
  await notes.writeNoteData(noteId, { ...Object.fromEntries(stale.map((k) => [k, null])), cover: rel });
}

export const removeCover = (noteId: string) => setCover(noteId, null);

/** For plugins (`api.app.chooseCover`): Forgor's own picker for a note's cover. */
export async function chooseCoverFor(noteId: string) {
  const meta = await notes.getNoteMeta(noteId);
  if (!meta) throw new Error("Note not found");
  await chooseCover(noteId, meta.path);
}

/** The cover across the top of the note (nothing without one). */
export function NoteCover({ noteId, notePath }: { noteId: string; notePath: string }) {
  const { data } = useNoteCover(noteId);
  if (!data?.url) return null;
  return (
    <div className="group relative h-[200px] w-full shrink-0 overflow-hidden bg-muted" data-testid="note-cover">
      <img src={data.url} alt="" className="size-full object-cover" draggable={false} />
      <div className="absolute right-3 bottom-3 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <CoverButton onClick={() => void chooseCover(noteId, notePath).catch(showError)} testId="cover-change">
          <ImageIcon className="size-3.5" /> Change cover
        </CoverButton>
        <CoverButton onClick={() => void removeCover(noteId).catch(showError)} testId="cover-remove">
          <Trash2 className="size-3.5" /> Remove
        </CoverButton>
      </div>
    </div>
  );
}

function CoverButton({ onClick, testId, children }: { onClick: () => void; testId: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className="flex items-center gap-1 rounded-md bg-background/85 px-2 py-1 text-xs font-medium text-foreground shadow-sm backdrop-blur hover:bg-background"
    >
      {children}
    </button>
  );
}

/** "Add cover", shown above the title while the note has none (on hover, like the title's other quiet controls). */
export function AddCoverButton({ noteId, notePath }: { noteId: string; notePath: string }) {
  const { data } = useNoteCover(noteId);
  if (data?.url) return null;
  return (
    <button
      type="button"
      onClick={() => void chooseCover(noteId, notePath).catch(showError)}
      className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground opacity-0 transition-opacity group-hover/title:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100"
      data-testid="cover-add"
    >
      <ImageIcon className="size-3.5" /> Add cover
    </button>
  );
}
