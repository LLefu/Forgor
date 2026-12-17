import { isTauri } from "./env";
import { onTauriEvent } from "./events";

/** The child webviews a picture can be taken of (src-tauri/src/snapshot.rs). */
export type WebviewLabel = "code" | "slack" | "gmail" | "hubspot" | "calendar" | "meet" | "proton" | `browser-${string}` | `keeper-${string}`;

async function invoke<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/**
 * A picture of a child webview, to show while a menu covers it: an address on
 * Forgor's own scheme the page can show in an <img> but not read. Null where
 * there's none (browser build, Windows/Linux for now).
 */
export const snapshotWebview = (label: WebviewLabel): Promise<string | null> => (isTauri() ? invoke<string | null>("webview_snapshot", { label }) : Promise.resolve(null));

export const forgetWebviewSnapshot = (label: WebviewLabel): Promise<void> => (isTauri() ? invoke("webview_snapshot_forget", { label }) : Promise.resolve());

/** Shows or hides a child webview where it is (macOS: its alpha), so it can come back invisible and appear once drawn. */
export const setWebviewShown = (label: WebviewLabel, shown: boolean): Promise<void> => (isTauri() ? invoke("webview_shown", { label, shown }) : Promise.resolve());

/** Whether a child webview has the keyboard (macOS; false elsewhere). */
export const webviewHasFocus = (label: WebviewLabel): Promise<boolean> => (isTauri() ? invoke<boolean>("webview_has_focus", { label }) : Promise.resolve(false));

/** Gives the keyboard back to a child webview (after a menu or notice covered it). */
export const focusWebviewBack = (label: WebviewLabel): Promise<void> => (isTauri() ? invoke("webview_focus_back", { label }) : Promise.resolve());

/** A hole cut out of a child webview (src-tauri/src/holes.rs): window points (CSS px × zoom) from the page's top left. */
export type WebviewHole = { x: number; y: number; width: number; height: number; radius: number };

/** Cuts the page's popups out of a child webview so they show through it, live (macOS; [] = whole again). */
export const setWebviewHoles = (label: WebviewLabel, holes: WebviewHole[], viewport: number, dark: boolean | null): Promise<void> =>
  isTauri() ? invoke("webview_holes", { label, holes, viewport, dark }) : Promise.resolve();

/** Gives the keyboard to the page of the window that child webview is in (a menu over it). */
export const focusWebviewPage = (label: WebviewLabel): Promise<void> => (isTauri() ? invoke("webview_focus_page", { label }) : Promise.resolve());

/** A click on a holed child webview outside its holes (macOS): the page's popups over it should close. */
export const onWebviewOutsideClick = (cb: (label: string) => void): (() => void) => (isTauri() ? onTauriEvent<string>("webview://outside-click", cb) : () => {});
