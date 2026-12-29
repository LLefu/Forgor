import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MAIN_WINDOW, onWindowReveal, useUI, type AppWindow } from "./store";
import { WindowContext } from "./windowContext";
import { allDocuments, joinWindow, onAllWindows } from "./allWindows";
import { showError } from "@/components/Toasts";
import { isTauri } from "@/platform/env";
import { closeWindow, focusWindow, listenWindowEvents, openWindow, pointerOutsideWindows, setWindowZoom, watchDragRelease } from "@/platform/windows";

/**
 * Forgor's extra windows (tabs on a second monitor, like VS Code's): each is
 * an empty document the main page opens (platform/windows.ts) and draws into
 * with a portal, so it shares the app's state, plugins and database. Its
 * content (split views + right-hand panel) is `children(id)` from the Shell.
 * The store (store.ts: `windows`) decides which windows exist; this keeps
 * the real windows in step with it.
 */
export function AppWindows({ children }: { children: (id: string) => ReactNode }) {
  const ids = useUI((s) => s.windows.map((w) => w.id).join(" "));
  useWindowEvents();
  return (
    <>
      {ids
        .split(" ")
        .filter(Boolean)
        .map((id) => (
          <AppWindowHost key={id} id={id}>
            {children(id)}
          </AppWindowHost>
        ))}
    </>
  );
}

interface Mounted {
  win: Window;
  root: HTMLElement;
}

function AppWindowHost({ id, children }: { id: string; children: ReactNode }) {
  const [mounted, setMounted] = useState<Mounted | null>(null);
  useEffect(() => {
    let alive = true;
    const win = useUI.getState().windows.find((w) => w.id === id);
    if (!win) return;
    acquire(win, (m) => alive && setMounted(m)).catch((e) => {
      showError(e);
      // Its tabs go back to the main window.
      useUI.getState().closeWindow(id);
    });
    return () => {
      alive = false;
      release(id);
    };
  }, [id]);
  if (!mounted) return null;
  return createPortal(<WindowContext.Provider value={{ id, win: mounted.win }}>{children}</WindowContext.Provider>, mounted.root);
}

// ---------------------------------------------------------------- the real windows

interface Native {
  refs: number;
  win: Window | null;
  ready: Promise<void>;
  /** Called with the document's root, again if the document was replaced. */
  show: (m: Mounted) => void;
  closeTimer?: ReturnType<typeof setTimeout>;
  detach?: () => void;
}

/** Open windows by id. A window outlives a remount of the Shell (plugins changed, StrictMode): closing waits a moment. */
const natives = new Map<string, Native>();
/** The main page is going away: its windows close without giving their tabs back (they're opened again next time). */
let unloading = false;
/** Where a tab was dropped outside every window (screen pixels), for the browser build's new window. */
let dropPoint: { screenX: number; screenY: number } | null = null;
export const setDropPoint = (p: { screenX: number; screenY: number } | null) => (dropPoint = p);

if (typeof window !== "undefined")
  window.addEventListener("pagehide", () => {
    unloading = true;
    // The browser build's popups (the desktop app's are closed by Rust when the page loads again).
    if (!isTauri()) for (const n of natives.values()) n.win?.close();
  });

function acquire(w: AppWindow, show: (m: Mounted) => void): Promise<void> {
  const existing = natives.get(w.id);
  if (existing) {
    existing.refs++;
    clearTimeout(existing.closeTimer);
    existing.show = show;
    if (existing.win) {
      const root = existing.win.document.getElementById("root");
      if (root) show({ win: existing.win, root });
    }
    return existing.ready;
  }
  const n: Native = { refs: 1, win: null, show, ready: Promise.resolve() };
  natives.set(w.id, n);
  n.ready = open(w, n);
  return n.ready;
}

function release(id: string) {
  const n = natives.get(id);
  if (!n || --n.refs > 0) return;
  n.closeTimer = setTimeout(() => {
    natives.delete(id);
    n.detach?.();
    void closeWindow(id, n.win).catch(showError);
  }, 250);
}

async function open(w: AppWindow, n: Native) {
  const at = w.atCursor ? { atCursor: dropPoint ?? { screenX: window.screenX + 80, screenY: window.screenY + 80 } } : { bounds: w.bounds };
  const win = await openWindow(w.id, at);
  if (!win) throw new Error("Couldn't open a new window (were popups blocked?). The tab stays here.");
  n.win = win;
  // The new webview may still load its blank page over the first document: let it.
  await new Promise((r) => setTimeout(r, 60));
  // Closed again meanwhile (the tab moved back before the window was up).
  if (natives.get(w.id) !== n) return void closeWindow(w.id, win).catch(() => {});
  n.detach = attach(w.id, win, n);
}

/**
 * Makes the window's document Forgor's: the main page's styles and <html>
 * attributes (theme, dark mode) mirrored, a root to draw into, and the
 * window's listeners. Returns their removal.
 */
function attach(id: string, win: Window, n: Native): () => void {
  const stops: (() => void)[] = [];
  let doc: Document | null = null;
  let stopDoc: (() => void) | null = null;
  const focus = () => useUI.getState().focusWindow(id);
  // Again after each new document: writing one (`standards`) takes the window's listeners off.
  const listen = () => {
    const leave = joinWindow(win);
    win.addEventListener("pointerdown", focus, true);
    win.addEventListener("focus", focus);
    return () => {
      leave();
      win.removeEventListener("pointerdown", focus, true);
      win.removeEventListener("focus", focus);
    };
  };
  const prepare = () => {
    if (doc === win.document && win.document.getElementById("root")) return;
    stopDoc?.();
    standards(win.document);
    doc = win.document;
    const stopFilling = prepareDocument(doc);
    const stopListening = listen();
    stopDoc = () => {
      stopFilling();
      stopListening();
    };
    n.show({ win, root: doc.getElementById("root")! });
  };
  prepare();
  // The first moments: a page load replacing the document gets everything again.
  const watch = setInterval(() => !win.closed && prepare(), 100);
  const stopWatch = setTimeout(() => clearInterval(watch), 3000);
  stops.push(() => {
    clearInterval(watch);
    clearTimeout(stopWatch);
    stopDoc?.();
  });

  // The page zoom, like the main window's.
  void setWindowZoom(id, useUI.getState().settings.zoom).catch(() => {});
  stops.push(useUI.subscribe((s, prev) => s.settings.zoom !== prev.settings.zoom && void setWindowZoom(id, s.settings.zoom).catch(() => {})));

  if (!isTauri()) {
    // The browser build: a popup closed by the user gives its tabs back; where it is is saved.
    const gone = () => {
      if (unloading || !natives.has(id)) return;
      useUI.getState().closeWindow(id);
    };
    const bounds = () => {
      if (win.closed) return gone();
      useUI.getState().setWindowBounds(id, { x: win.screenX, y: win.screenY, width: win.innerWidth, height: win.innerHeight });
    };
    const poll = setInterval(bounds, 1000);
    win.addEventListener("pagehide", gone);
    stops.push(() => {
      clearInterval(poll);
      win.removeEventListener("pagehide", gone);
    });
  }
  return () => stops.forEach((s) => s());
}

/**
 * A blank window has no doctype, so it's laid out by the browser's old rules ("quirks"), unlike the main one. In WebKit
 * `height: 100%` then means another height: Crinkle's cards were as high as their whole list and the pictures in them out of
 * sight (29 Dec 2026). Only writing the document gives it one.
 */
function standards(doc: Document) {
  if (doc.compatMode === "CSS1Compat") return;
  doc.open();
  doc.write("<!doctype html><html><head></head><body></body></html>");
  doc.close();
}

/** Fills an empty document with what the main page's has, and keeps it in step; returns the stop. */
function prepareDocument(doc: Document): () => void {
  doc.title = "Forgor";
  const base = doc.createElement("base");
  base.href = document.baseURI;
  const meta = doc.createElement("meta");
  meta.setAttribute("charset", "utf-8");
  doc.head.replaceChildren(meta, base);
  const root = doc.createElement("div");
  root.id = "root";
  doc.body.replaceChildren(root);

  // Styles: copies of the main page's <style>/<link> (Vite adds and changes them while developing; Radix adds some).
  const copies = new Map<Element, Element>();
  const syncStyles = () => {
    const originals = [...document.head.querySelectorAll("style, link[rel=stylesheet]")];
    const keep = new Set(originals);
    for (const [orig, copy] of copies)
      if (!keep.has(orig)) {
        copy.remove();
        copies.delete(orig);
      }
    let prev: Element = base;
    for (const orig of originals) {
      let copy = copies.get(orig);
      if (!copy) {
        copy = doc.importNode(orig, true) as Element;
        if (copy.tagName === "LINK") copy.setAttribute("href", (orig as HTMLLinkElement).href);
        copies.set(orig, copy);
      } else if (orig.tagName === "STYLE" && copy.textContent !== orig.textContent) copy.textContent = orig.textContent;
      if (prev.nextSibling !== copy) prev.after(copy);
      prev = copy;
    }
  };
  // <html> and <body>: the theme's class, inline tokens and data attributes.
  const syncAttributes = () => {
    for (const [from, to] of [
      [document.documentElement, doc.documentElement],
      [document.body, doc.body],
    ] as const) {
      for (const a of [...to.attributes]) if (!from.hasAttribute(a.name)) to.removeAttribute(a.name);
      for (const a of [...from.attributes]) if (to.getAttribute(a.name) !== a.value) to.setAttribute(a.name, a.value);
    }
  };
  syncStyles();
  syncAttributes();
  const styles = new MutationObserver(syncStyles);
  styles.observe(document.head, { childList: true, subtree: true, characterData: true });
  const attrs = new MutationObserver(syncAttributes);
  attrs.observe(document.documentElement, { attributes: true });
  attrs.observe(document.body, { attributes: true });
  return () => {
    styles.disconnect();
    attrs.disconnect();
  };
}

// ---------------------------------------------------------------- events

/** Rust's window events, and bringing a window to the front when a view that's open there is opened again. */
function useWindowEvents() {
  useEffect(
    () =>
      listenWindowEvents({
        close: (id) => {
          const ui = useUI.getState();
          if (ui.windows.some((w) => w.id === id)) ui.closeWindow(id);
          // Not one the page knows (any more): just close it.
          else void closeWindow(id, null).catch(showError);
        },
        bounds: (id, b) => useUI.getState().setWindowBounds(id, b),
      }),
    [],
  );
  // Something was shown in another window than the one in use (store.ts `onWindowReveal`): bring it to the front.
  // Not only when it lacks focus by the page's account: a window behind another one could still say it has it.
  useEffect(
    () =>
      onWindowReveal((id) => {
        const win = id === MAIN_WINDOW ? window : natives.get(id)?.win;
        if (!win || win.closed) return;
        void focusWindow(id, win).catch(() => {});
      }),
    [],
  );
}

/** The window's document has a dialog open (a dialog stays in the window it opened in). */
const hasDialog = (doc: Document) => !!doc.querySelector('[role="dialog"], [role="alertdialog"]');

/**
 * The window dialogs, toasts and the quick open show in: the one last clicked
 * or focused, but not while a dialog is open in the one they're in.
 */
export function useHostWindow(): string {
  const current = useUI((s) => s.currentWindow);
  const alive = useUI((s) => s.windows.map((w) => w.id).join(" "));
  const [host, setHost] = useState(current);
  useEffect(() => {
    if (current === host) return;
    const docOf = (id: string) => (id === MAIN_WINDOW ? document : natives.get(id)?.win?.document);
    const check = () => {
      const doc = docOf(host);
      if (!doc || !alive.split(" ").concat(MAIN_WINDOW).includes(host) || !hasDialog(doc)) setHost(current);
    };
    check();
    const timer = setInterval(check, 300);
    return () => clearInterval(timer);
  }, [current, host, alive]);
  return host;
}

/** The tab drag whose release is watched (desktop macOS): moved to a new window at the release, before `dragend`. */
let tabDrag: { tabIds: string[]; moved: boolean; dropped: boolean; stop: (() => void) | null; offDrop: () => void } | null = null;

/**
 * How long a release outside every window waits for a drop before the tabs get a window of their own.
 * The release comes from Rust (its watcher sees the button go up) and the page's `drop` at about the
 * same moment, in either order; a drop means the pointer was over a Forgor window after all.
 */
export const DROP_GRACE = 150;

/** Whether a watched tab drag's release makes a new window (pure, windows.test.ts). */
export function releaseMakesWindow(r: { outside: boolean; dropped: boolean; current: boolean; tabsOpen: boolean }): boolean {
  return r.outside && !r.dropped && r.current && r.tabsOpen;
}

/** Starts watching a drag of tabs (one, or a whole tab group) for its release outside every window (see `watchDragRelease`). */
export function watchTabDrag(tabIds: string[], onMoved?: () => void) {
  tabDrag?.stop?.();
  tabDrag?.offDrop();
  // A drop anywhere in Forgor (capture: some drop targets stop the event) means it landed in a window.
  const offDrop = onAllWindows("drop", () => (drag.dropped = true), true);
  const drag = { tabIds, moved: false, dropped: false, stop: null as (() => void) | null, offDrop };
  tabDrag = drag;
  const decide = (outside: boolean) => {
    offDrop();
    const ok = releaseMakesWindow({ outside, dropped: drag.dropped, current: tabDrag === drag, tabsOpen: useUI.getState().tabs.some((t) => tabIds.includes(t.id)) });
    if (!ok) return;
    drag.moved = true;
    useUI.getState().moveTabsToNewWindow(tabIds, { atCursor: true });
    // The dragged tab left its bar, so its dragend never reaches a window listener.
    onMoved?.();
  };
  void watchDragRelease((outside) => (outside ? setTimeout(() => decide(outside), DROP_GRACE) : decide(false)))
    .then((stop) => {
      if (tabDrag === drag) drag.stop = stop;
      else stop?.();
      // Not watched here (browser build, Windows): `dragend` decides.
      if (!stop) offDrop();
    })
    .catch((e) => {
      offDrop();
      showError(e);
    });
}

/** The drag ended (`dragend`): whether its release already moved the tabs. */
export function endTabDrag(tabIds: string[]): boolean {
  const drag = tabDrag;
  if (!drag || drag.tabIds[0] !== tabIds[0]) return false;
  tabDrag = null;
  // The release event may still be on its way when something took the drop: stop listening.
  if (!drag.moved) drag.stop?.();
  drag.offDrop();
  return drag.moved;
}

/** Whether the pointer at (screenX, screenY) is outside every Forgor window (the desktop app asks Rust where the pointer is). */
export async function outsideEveryWindow(screenX: number, screenY: number): Promise<boolean> {
  if (isTauri()) return pointerOutsideWindows();
  return allDocuments().every((d) => {
    const w = d.defaultView!;
    return screenX < w.screenX || screenX > w.screenX + w.outerWidth || screenY < w.screenY || screenY > w.screenY + w.outerHeight;
  });
}
