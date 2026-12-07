import { isTauri } from "./env";

/** A file a child webview (Slack, Gmail, T3 Code, Hubspot) downloads to the Downloads folder: src-tauri/src/downloads.rs. */
export interface DownloadEvent {
  id: number;
  source: string;
  name: string;
  state: "started" | "done" | "failed";
}

type Handler = (e: DownloadEvent) => void;
const fakeHandlers = new Set<Handler>();

/** The browser build has no webviews: e2e sends downloads by hand (`__wn.fakeDownloads`). */
export const fakeDownloads = {
  revealed: [] as number[],
  send(e: DownloadEvent) {
    fakeHandlers.forEach((h) => h(e));
  },
};

export async function onDownload(handler: Handler): Promise<() => void> {
  if (!isTauri()) {
    fakeHandlers.add(handler);
    return () => fakeHandlers.delete(handler);
  }
  const { listen } = await import("@tauri-apps/api/event");
  return listen<DownloadEvent>("download://event", (e) => handler(e.payload));
}

/** Shows a finished download in Finder / Explorer (by id: the page never names a path). */
export async function revealDownload(id: number) {
  if (!isTauri()) return void fakeDownloads.revealed.push(id);
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("download_reveal", { id });
}
