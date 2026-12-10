import { useEffect } from "react";
import { onIncomingLinks, openLinkElsewhere, takeIncomingLinks } from "@/platform/defaultBrowser";
import { showError } from "@/components/Toasts";
import { linkOpenerFor, openLinkInNewTab } from "./links";
import { useUI } from "./store";

/** Right after start the Browser plugin's link opener may not be registered yet: wait this long for it. */
const OPENER_WAIT = 4000;
const STEP = 200;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A link another app opened with Forgor (Forgor is the default browser): a tab for it in
 * Forgor (Slack/Gmail links in their tabs, the rest in a browser tab, shown), else the browser
 * that was the default before Forgor. Never `openExternal`: that is Forgor itself now, a loop.
 */
async function openIncoming(url: string) {
  const how = { newTab: true };
  const started = Date.now();
  while (!linkOpenerFor(url, how) && useUI.getState().settings.plugins?.browser && Date.now() - started < OPENER_WAIT) await sleep(STEP);
  if (linkOpenerFor(url, how)) return openLinkInNewTab(url, { background: false });
  return openLinkElsewhere(url);
}

/** Main window: opens the links other apps hand to Forgor (Rust `default_browser.rs`). */
export function useIncomingLinks(): void {
  useEffect(() => {
    let busy = Promise.resolve();
    const take = () => {
      busy = busy.then(async () => {
        for (const url of await takeIncomingLinks()) await openIncoming(url).catch((e) => showError(e, "Couldn't open the link"));
      });
    };
    const stop = onIncomingLinks(take);
    take();
    return stop;
  }, []);
}
