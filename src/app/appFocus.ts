import { focusManager } from "@tanstack/react-query";
import { presence } from "@/platform/presence";
import { allDocuments, onAllWindows } from "./allWindows";

/**
 * Whether a Forgor window is the focused window, as TanStack Query's focus:
 * timed refetches (`refetchInterval`) pause while no Forgor window is focused,
 * and coming back refetches stale queries that ask for it
 * (`refetchOnWindowFocus`). TanStack's own signal is the page's visibility,
 * which stays "visible" while Forgor sits behind other apps (WebKit, with
 * background throttling off), so every remote list kept polling Jira and
 * Bitbucket in the background. The notification checks don't depend on this:
 * they run on their own timer and read with `fetchQuery`.
 *
 * A child webview (T3, Slack, Gmail…) taking focus blurs the page while its
 * window stays focused, so a blur asks Rust (`presence`), and the work log's
 * tick (every 15 s) reports what Rust says (`noteAppFocus`): coming back by
 * clicking straight into a child webview shows within that time.
 */

const pageFocused = () => allDocuments().some((d) => d.hasFocus());

let turn = 0;

function set(focused: boolean) {
  if (focusManager.isFocused() !== focused) focusManager.setFocused(focused);
}

/** What Rust (or the browser build's page) says: a Forgor window is focused, or not. */
export function noteAppFocus(focused: boolean) {
  turn++;
  set(focused || pageFocused());
}

/** A Forgor page lost focus: to another app, or to a child webview or another Forgor window (then Rust still says focused). */
async function blurred() {
  const mine = ++turn;
  const p = await presence().catch(() => null);
  if (mine !== turn) return; // a newer event decided meanwhile
  set(pageFocused() || !!p?.focused);
}

/** Installs it (main window, once); returns its removal. */
export function startAppFocus(): () => void {
  focusManager.setEventListener((setFocused) => {
    setFocused(pageFocused() || focusManager.isFocused());
    const stops = [
      onAllWindows("focus", () => {
        turn++;
        set(true);
      }),
      onAllWindows("blur", () => void blurred()),
    ];
    return () => stops.forEach((s) => s());
  });
  return () => {
    // Back to TanStack's own (page visibility).
    focusManager.setEventListener((handle) => {
      const listener = () => handle();
      window.addEventListener("visibilitychange", listener);
      return () => window.removeEventListener("visibilitychange", listener);
    });
    focusManager.setFocused(undefined);
  };
}
