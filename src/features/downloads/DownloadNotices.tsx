import { useEffect } from "react";
import { dismissNotice, showError, showNotice } from "@/components/Toasts";
import { onDownload, revealDownload, type DownloadEvent } from "@/platform/downloads";
import { isMac } from "@/lib/keys";

/**
 * Says when a file downloaded in a child webview (Slack, Gmail, T3 Code,
 * Hubspot) starts, is saved (with "Show in Finder"), or fails. Mounted once,
 * in the main page (src-tauri/src/downloads.rs sends to it).
 */
/** Who shows a download instead of a notice (the Browser: its toolbar's popout, for a tab on screen). */
const claims = new Set<(e: DownloadEvent) => boolean>();

/** Shows downloads another way: `claim` returns true for a download it shows itself (no notice then). Not plugin API. */
export function claimDownloadNotices(claim: (e: DownloadEvent) => boolean): () => void {
  claims.add(claim);
  return () => claims.delete(claim);
}

/** A download still going after this long gets a "Downloading…" notice. */
const STARTED_AFTER = 1500;

export function DownloadNotices() {
  useEffect(() => {
    // "Downloading…" only for downloads that take a while: while a notice shows over Slack, Gmail… their page is a still picture (macOS).
    const slow = new Map<number, number>();
    const stop = onDownload((e) => {
      const key = `download-${e.id}`;
      const file = e.name ? `“${e.name}”` : "The file";
      window.clearTimeout(slow.get(e.id));
      slow.delete(e.id);
      if ([...claims].some((claim) => claim(e))) return dismissNotice(key);
      if (e.state === "started") {
        slow.set(
          e.id,
          window.setTimeout(() => showNotice(e.source, `Downloading ${e.name ? `“${e.name}”` : "a file"}…`, { key, duration: 60_000 }), STARTED_AFTER),
        );
      } else if (e.state === "done")
        showNotice(e.source, `${file} is in Downloads.`, { key, duration: 6_000, action: { label: isMac ? "Show in Finder" : "Show in folder", run: () => revealDownload(e.id) } });
      else {
        dismissNotice(key);
        showError(new Error(`${file} didn't download.`), e.source);
      }
    });
    return () => {
      slow.forEach((t) => window.clearTimeout(t));
      void stop.then((f) => f());
    };
  }, []);
  return null;
}
