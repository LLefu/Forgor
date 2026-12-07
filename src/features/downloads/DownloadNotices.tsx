import { useEffect } from "react";
import { dismissNotice, showError, showNotice } from "@/components/Toasts";
import { onDownload, revealDownload } from "@/platform/downloads";
import { isMac } from "@/lib/keys";

/**
 * Says when a file downloaded in a child webview (Slack, Gmail, T3 Code,
 * Hubspot) starts, is saved (with "Show in Finder"), or fails. Mounted once,
 * in the main page (src-tauri/src/downloads.rs sends to it).
 */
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
