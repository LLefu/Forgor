import { create } from "zustand";
import { useQuery } from "@tanstack/react-query";
import { queryClient } from "@/app/queries";
import { useUI } from "@/app/store";
import { showError } from "@/components/Toasts";
import { claimDownloadNotices } from "@/features/downloads/DownloadNotices";
import { downloadFileUrl, forgetDownloads, listDownloads, onDownload, openDownload, revealDownload, type Download } from "@/platform/downloads";
import { isBrowserView, newTab } from "./state";

/**
 * Downloads, Chrome's way: every file any web tab downloaded (browser tabs, Slack, Gmail…; the list is
 * kept by src-tauri/src/downloads.rs), in the toolbar's popout (newest `POPOUT_COUNT`) and the library's
 * Downloads page. A download starting in a browser tab that's on screen opens that tab's popout instead
 * of a notice.
 */

export const POPOUT_COUNT = 10;
const KEY = ["downloads"];

export const useDownloads = () => useQuery({ queryKey: KEY, queryFn: listDownloads });

const downloadsChanged = () => void queryClient.invalidateQueries({ queryKey: KEY });

/** Which browser tab's downloads popout is open (null: none). */
export const useDownloadsPopout = create<{ tab: string | null }>(() => ({ tab: null }));
export const setDownloadsPopout = (tab: string | null) => useDownloadsPopout.setState({ tab });

/** The browser tab is the one shown in its split view (in any window). */
function onScreen(tab: string): boolean {
  const { groups } = useUI.getState();
  return groups.some((g) => {
    const shown = g.tabs.find((t) => t.id === g.activeTab);
    return !!shown && isBrowserView(shown.view) && shown.view.param === tab;
  });
}

export function startDownloads(): () => void {
  const stopClaim = claimDownloadNotices((e) => !!e.tab && onScreen(e.tab));
  const stop = onDownload((e) => {
    downloadsChanged();
    if (e.tab && e.state === "started" && onScreen(e.tab)) setDownloadsPopout(e.tab);
  });
  return () => {
    stopClaim();
    void stop.then((f) => f());
  };
}

/** Opens a download: a PDF, picture, video or text in a browser tab of its own (like Chrome), anything else in its app. */
export const open = (d: Download) =>
  void downloadFileUrl(d.id)
    .then((url) => (url ? void newTab(url) : openDownload(d.id)))
    .catch(showError);
export const reveal = (d: Download) => void revealDownload(d.id).catch(showError);
export const forget = (ids?: number[]) => void forgetDownloads(ids).then(downloadsChanged, showError);

/** "1.2 MB" */
export function sizeText(bytes: number | null): string {
  if (bytes == null) return "";
  if (bytes < 1000) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let n = bytes / 1000;
  let i = 0;
  while (n >= 1000 && i < units.length - 1) {
    n /= 1000;
    i++;
  }
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

/** What's said under a download's name: its state, size and where it came from. */
export function statusText(d: Download): string {
  const from = d.source === "Browser" ? hostOfUrl(d.url) : d.source;
  const what = d.state === "started" ? "Downloading…" : d.state === "failed" ? "Failed" : !d.exists ? "Deleted" : sizeText(d.size);
  return [what, from].filter(Boolean).join(" · ");
}

function hostOfUrl(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Downloads (or visits) grouped by day, newest first: Today, Yesterday, Monday 7 December… */
export function byDay<T extends { at: number }>(items: T[], now = new Date()): { label: string; items: T[] }[] {
  const out: { label: string; items: T[] }[] = [];
  for (const item of items) {
    const label = dayLabel(item.at, now);
    if (out[out.length - 1]?.label !== label) out.push({ label, items: [] });
    out[out.length - 1].items.push(item);
  }
  return out;
}

export function dayLabel(at: number, now = new Date()): string {
  const d = new Date(at);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

/** Search on the Downloads page: name, source or address. */
export const matchesDownload = (d: Download, q: string) => !q || `${d.name} ${d.source} ${d.url}`.toLowerCase().includes(q.toLowerCase());
