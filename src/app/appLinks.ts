import { useEffect } from "react";
import { chooseDialog } from "@/components/ConfirmDialog";
import { showNotice } from "@/components/Toasts";
import { answerAppLink, onAppLinkEvent, pendingAppLinks, type AppLinkAsk, type AppLinkEvent } from "@/platform/appLinks";
import { useUI } from "./store";

/**
 * A page in one of Forgor's own webviews (Slack, Gmail, Calendar, Meet, T3 Code,
 * Hubspot, Proton Pass, Keeper) wants to open another app's link (Rust
 * `app_links.rs`). They have no address bar to ask in, so Forgor's page asks:
 * Open, Cancel, or Always allow that site (`settings.appLinksAllowed`: site →
 * schemes; a site allowed is answered at once). Browser tabs ask in their own bar
 * (the Browser plugin, `ask.tab` set). Removed in Settings → General.
 */

/** Who a webview is, for the question ("app.slack.com in Slack wants to open …"). */
export function webviewName(label: string): string {
  if (label === "slack" || label.startsWith("slack-pop-out-")) return "Slack";
  if (label === "gmail") return "Gmail";
  if (label === "calendar") return "Google Calendar";
  if (label === "meet") return "Google Meet";
  if (label === "code") return "T3 Code";
  if (label === "hubspot") return "Hubspot";
  if (label === "proton") return "Proton Pass";
  if (label.startsWith("keeper-")) return "Keeper";
  return "Forgor";
}

export function appLinkAllowed(site: string, scheme: string): boolean {
  return !!site && !!useUI.getState().settings.appLinksAllowed?.[site]?.includes(scheme);
}

/** "Always allow": `site` may open `scheme` links without asking from now on (null = ask again). */
export function setAppLinkAllowed(site: string, scheme: string, allow: boolean): Promise<void> {
  const all = { ...useUI.getState().settings.appLinksAllowed };
  const schemes = (all[site] ?? []).filter((s) => s !== scheme);
  if (allow) schemes.push(scheme);
  if (schemes.length) all[site] = schemes;
  else delete all[site];
  return useUI.getState().updateSetting("appLinksAllowed", all);
}

/** The newest request per webview: an older one still queued was replaced in Rust. */
const latest = new Map<string, number>();
const seen = new Set<number>();
let queue = Promise.resolve();

async function ask(a: AppLinkAsk) {
  if (latest.get(a.from) !== a.id) return;
  if (appLinkAllowed(a.site, a.scheme)) return answer(a, true);
  const where = webviewName(a.from);
  const who = a.site ? `${a.site} (in ${where})` : where;
  const choice = await chooseDialog({
    title: `Open ${a.app}?`,
    message: `${who} wants to open ${a.app}.`,
    choices: [...(a.site ? [{ id: "always", label: `Always allow ${a.site}` }] : []), { id: "open", label: `Open ${a.app}` }],
  });
  if (choice === "always") await setAppLinkAllowed(a.site, a.scheme, true).catch(() => {});
  await answer(a, choice === "always" || choice === "open");
}

async function answer(a: AppLinkAsk, open: boolean) {
  // Expired or replaced meanwhile: nothing to do.
  await answerAppLink(a.id, open).catch((e) => console.warn("App link:", e));
}

function onEvent(e: AppLinkEvent) {
  if (e.kind === "missing") {
    // A browser tab's page says so in that tab too, but nobody would see it there: one note for all.
    showNotice("No app for this link", `No app on this computer opens ${e.scheme} links${e.site ? ` (${e.site} asked)` : ""}.`, { key: `app-link-missing:${e.scheme}` });
    return;
  }
  const a = e.ask;
  if (a.tab !== null || seen.has(a.id)) return;
  seen.add(a.id);
  latest.set(a.from, a.id);
  queue = queue.then(() => ask(a)).catch(() => {});
}

/** Main window: asks about the app links of Forgor's own webviews (browser tabs ask in their bar). */
export function useAppLinks(): void {
  useEffect(() => {
    const stop = onAppLinkEvent(onEvent);
    // Asked before this page loaded (again).
    void pendingAppLinks()
      .then((asks) => asks.forEach((ask) => onEvent({ kind: "ask", ask })))
      .catch(() => {});
    return stop;
  }, []);
}
