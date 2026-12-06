import { isTauri } from "./env";
import type { Bounds } from "@/app/store";

/**
 * Forgor's extra windows (app/windows.tsx). The main page opens them with
 * `window.open("")` and draws into them itself, so they share its state. In
 * the desktop app Rust makes the window (src-tauri/src/windows.rs) once the
 * page has announced it; in the browser build it's a popup window.
 */

async function call<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** How a window is placed when it opens. */
export interface OpenAt {
  bounds?: Bounds;
  /** Under the pointer (a tab dragged out of a window). */
  atCursor?: { screenX: number; screenY: number };
}

/** Desktop: one window at a time, so each `window.open` meets its own announcement (Rust keeps only the last). */
let opening: Promise<unknown> = Promise.resolve();

/** Opens an empty window to draw into; null when the browser refused (popup blocker). */
export async function openWindow(id: string, at: OpenAt): Promise<Window | null> {
  if (isTauri()) {
    const next = opening.then(async () => {
      await call("app_window_prepare", { id, bounds: at.bounds ?? null, atCursor: !!at.atCursor });
      // "about:blank", not "": wry reads the request's URL and has none for "". (The page that loads replaces
      // the first empty document; app/windows.tsx fills it again when it does.)
      return window.open("about:blank", `forgor-${id}-${Date.now()}`);
    });
    opening = next.catch(() => {});
    return next;
  }
  const b = at.bounds;
  const size = b ? `width=${Math.round(b.width)},height=${Math.round(b.height)}` : "width=960,height=720";
  const place = b ? `,left=${Math.round(b.x)},top=${Math.round(b.y)}` : at.atCursor ? `,left=${Math.round(at.atCursor.screenX - 120)},top=${Math.round(at.atCursor.screenY - 16)}` : "";
  return window.open("", `forgor-${id}-${Date.now()}`, `popup=yes,${size}${place}`);
}

export async function closeWindow(id: string, win: Window | null) {
  if (isTauri()) await call("app_window_close", { id });
  else win?.close();
}

/** Brings a window to the front ("main" for the main window). */
export async function focusWindow(id: string, win: Window | null) {
  if (isTauri()) await call("app_window_focus", { id });
  else win?.focus();
}

/** Moves a window with the mouse (pressed on the page's top bar, macOS). */
export async function dragWindow(id: string) {
  if (isTauri()) await call("app_window_drag", { id });
}

/** A double click on the page's top bar: zoom the window, as a title bar does. */
export async function toggleWindowZoom(id: string) {
  if (isTauri()) await call("app_window_toggle_zoom", { id });
}

/** The pointer is outside every Forgor window (where a dragged tab was let go). */
export async function pointerOutsideWindows(): Promise<boolean> {
  return isTauri() ? call<boolean>("app_window_pointer_outside") : false;
}

export async function setWindowZoom(id: string, zoom: number) {
  if (isTauri()) await call("app_window_zoom", { id, zoom });
}

/**
 * Window events from Rust: a close asked for (the red button; the page moves
 * the tabs back first) and the window's new place on screen. Desktop only.
 */
export function listenWindowEvents(on: { close: (id: string) => void; bounds: (id: string, bounds: Bounds) => void }): () => void {
  if (!isTauri()) return () => {};
  let stop = false;
  const unlisten: (() => void)[] = [];
  void import("@tauri-apps/api/event").then(async ({ listen }) => {
    const a = await listen<string>("app-window://close", (e) => on.close(e.payload));
    const b = await listen<{ id: string } & Bounds>("app-window://bounds", (e) => {
      const { id, x, y, width, height } = e.payload;
      on.bounds(id, { x, y, width, height });
    });
    if (stop) {
      a();
      b();
    } else unlisten.push(a, b);
  });
  return () => {
    stop = true;
    for (const u of unlisten) u();
  };
}

/**
 * Watches a tab drag's mouse release (macOS desktop app): `onRelease(outside)` comes as soon as the
 * button goes up, before macOS slides the drag picture back. Resolves to a stop function, or null where
 * nothing watches (browser build, Windows): there the page waits for `dragend`.
 */
export async function watchDragRelease(onRelease: (outside: boolean) => void): Promise<(() => void) | null> {
  if (!isTauri()) return null;
  const { listen } = await import("@tauri-apps/api/event");
  // Once only: Tauri's unlisten throws when called twice.
  let done = false;
  const off = await listen<boolean>("app-window://drag-released", (e) => {
    unlisten();
    onRelease(e.payload);
  });
  const unlisten = () => {
    if (done) return;
    done = true;
    off();
  };
  const watching = await call<boolean>("app_window_watch_drag").catch(() => false);
  if (!watching) {
    unlisten();
    return null;
  }
  return unlisten;
}
