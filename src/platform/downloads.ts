import { onTauriEvent } from "./events";
import { isTauri } from "./env";

/**
 * Files the child webviews (browser tabs, Slack, Gmail, T3 Code, Hubspot…) download to the Downloads
 * folder, kept in a list by src-tauri/src/downloads.rs. The page never sees a path: opening and
 * "Show in Finder" go by id.
 */
export interface Download {
  id: number;
  /** Where it came from: "Browser", "Slack", "Gmail"… */
  source: string;
  name: string;
  /** The address it was downloaded from. */
  url: string;
  /** When it started (ms). */
  at: number;
  state: "started" | "done" | "failed";
  /** Bytes, once done. */
  size: number | null;
  /** Still where it was saved (false: deleted or moved since). */
  exists: boolean;
}

export interface DownloadEvent {
  id: number;
  source: string;
  name: string;
  state: Download["state"];
  /** The browser tab it was downloaded in (its id). */
  tab?: string | null;
  download?: Download;
}

type Handler = (e: DownloadEvent) => void;
const fakeHandlers = new Set<Handler>();

/** The browser build has no webviews: e2e sends downloads by hand (`__wn.fakeDownloads`), which also keeps the list. */
export const fakeDownloads = {
  revealed: [] as number[],
  opened: [] as number[],
  list: [] as Download[],
  send(e: DownloadEvent) {
    const prev = fakeDownloads.list.find((d) => d.id === e.id);
    const download: Download = {
      id: e.id,
      source: e.source,
      name: e.name,
      url: prev?.url ?? `https://example.com/files/${encodeURIComponent(e.name || "file")}`,
      at: prev?.at ?? Date.now(),
      state: e.state,
      size: e.state === "done" ? 1_234_567 : null,
      exists: e.state === "done",
    };
    fakeDownloads.list = [download, ...fakeDownloads.list.filter((d) => d.id !== e.id)];
    fakeHandlers.forEach((h) => h({ ...e, download }));
  },
};

export async function onDownload(handler: Handler): Promise<() => void> {
  if (!isTauri()) {
    fakeHandlers.add(handler);
    return () => fakeHandlers.delete(handler);
  }
  return onTauriEvent<DownloadEvent>("download://event", handler);
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** Every download in the list, newest first. */
export async function listDownloads(): Promise<Download[]> {
  if (!isTauri()) return [...fakeDownloads.list];
  return call<Download[]>("downloads_list");
}

/** Shows a finished download in Finder / Explorer (by id: the page never names a path). */
export async function revealDownload(id: number) {
  if (!isTauri()) return void fakeDownloads.revealed.push(id);
  await call("download_reveal", { id });
}

/** Opens a finished download with its default app (a program or script is shown in Finder instead). */
export async function openDownload(id: number) {
  if (!isTauri()) return void fakeDownloads.opened.push(id);
  await call("download_open", { id });
}

/** Kinds a browser tab shows itself (the same list as downloads.rs's `VIEWABLE`). */
const VIEWABLE = /\.(pdf|png|jpe?g|gif|webp|avif|heic|txt|mp4|m4v|mov|webm|mp3|m4a|wav|ogg)$/i;

/** The `file:` address of a finished download a browser tab can show (a PDF, a picture…), else null. */
export async function downloadFileUrl(id: number): Promise<string | null> {
  if (!isTauri()) {
    const d = fakeDownloads.list.find((x) => x.id === id);
    return d?.exists && VIEWABLE.test(d.name) ? `file:///Users/me/Downloads/${encodeURIComponent(d.name)}` : null;
  }
  return call<string | null>("download_file_url", { id });
}

/** Takes downloads off the list (the files stay): `ids`, or every finished one. */
export async function forgetDownloads(ids?: number[]) {
  if (!isTauri()) {
    fakeDownloads.list = ids ? fakeDownloads.list.filter((d) => !ids.includes(d.id)) : fakeDownloads.list.filter((d) => d.state === "started");
    return;
  }
  await call("downloads_forget", { ids: ids ?? null });
}
