import { useEffect, useMemo, type RefObject } from "react";
import { MAIN_WINDOW, useUI } from "@/app/store";
import { showError } from "@/components/Toasts";
import { focusWebviewBack, focusWebviewPage, forgetWebviewSnapshot, onWebviewOutsideClick, setWebviewHoles, setWebviewShown, snapshotWebview, webviewHasFocus, type WebviewHole, type WebviewLabel } from "@/platform/snapshot";
import { isTauri } from "@/platform/env";
import { isMac } from "@/lib/keys";

/**
 * Things from the main page that must not end up behind a child webview (it
 * always draws on top of the page), and the drop zones of a dragged tab
 * (Workspace.tsx).
 */
const OVERLAYS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]:not(:has([role="tooltip"])), [data-drop-overlay]';
/**
 * Tooltips count too where a picture of the webview stands in (macOS), so a
 * tooltip of the rail or a toolbar button shows over it. Elsewhere hiding the
 * webview leaves it blank, which flickered while hovering the buttons above it.
 */
const TOOLTIPS = '[data-radix-popper-content-wrapper]:has([role="tooltip"])';
/** Toasts and notices (bottom right) too, on macOS only for the same reason: under a webview they were never seen (a download's notice). */
const TOASTS = "[data-toasts]";
const coveringSelector = () => (isTauri() && isMac ? `${OVERLAYS}, ${TOOLTIPS}, ${TOASTS}` : OVERLAYS);

/**
 * Holes (spike, macOS): menus, popovers, suggestion lists, tooltips and notices over a child webview
 * are cut out of it (src-tauri/src/holes.rs) instead of parking it behind a picture: it stays live and
 * the page's popup, drawn beneath it, shows through. Dialogs, the search popup and tab drop zones
 * (`FULL_COVERS`) keep the picture. False = the picture for everything, as before.
 */
const HOLES = true;
/** Dev only: `window.__forgorHoles = false` compares with the picture path; `__forgorCoverLog` collects timings. */
type CoverDebug = { __forgorHoles?: boolean; __forgorHoleMargin?: number; __forgorHoleShadow?: boolean; __forgorCoverLog?: { label: string; path: string; ms: number }[] };
const debug = () => window as unknown as CoverDebug;
const holesOn = () => HOLES && isTauri() && isMac && debug().__forgorHoles !== false;
/** Dev timing: since the first cover appeared, how long until it showed (holes cut, or the picture in and the webview parked). */
let coverSince = 0;
let uncoverSince = 0;
const logCover = (label: string, path: string) => {
  const log = debug().__forgorCoverLog;
  const since = path.startsWith("un") || path === "reveal" ? uncoverSince : coverSince;
  if (log && since) log.push({ label, path, ms: Math.round(performance.now() - since) });
};
/** Covers that keep the picture: dialogs (not a popover's role="dialog", which sits in a popper wrapper) and drop zones. */
const isFullCover = (o: Element) => !!o.closest("[data-drop-overlay]") || (o.matches('[role="dialog"], [role="alertdialog"]') && !o.closest("[data-radix-popper-content-wrapper]"));
/** Covers someone types into or moves through with keys: the keyboard goes to Forgor's page while they're up. */
const KEYED = '[role="menu"], [role="listbox"], [role="dialog"], input, textarea, [contenteditable="true"]';
/** Points around a popup that are cut out too: its 1px ring (`--float-shadow`), which lies outside its box. */
const HOLE_MARGIN = 1;

/** How long a picture may take to arrive and draw before the webview is hidden anyway. */
const SNAPSHOT_WAIT = 400;
/** Extra time for the picture to reach the screen before the webview is hidden. */
const SWAP_MARGIN = 40;
/** Uncovered: how long to wait before showing the webview again, so moving from one tooltip to the next doesn't swap it back and forth. */
const UNCOVER_WAIT = 150;
/** Coming back: how long the webview is in place but invisible, drawing again, before it's shown over the picture. */
const REVEAL_WAIT = 80;

/** Where a child webview goes: CSS pixels of the page it's on, that page's height, and its window ("main" or an extra window's id). */
export type Rect = { x: number; y: number; width: number; height: number; viewport: number; window: string };

/**
 * The window an element is drawn in: "main" or an extra window's id (Shell marks their workspace).
 * Popovers and menus are portalled to the window's body, outside that mark: then the mark in the
 * same document (the main window has none). Up to Dec 2026 a toolbar panel (Proton Pass, Keeper)
 * opened in a window of its own put its webview in the main window.
 */
function windowIdOf(el: Element): string {
  const mark = el.closest<HTMLElement>("[data-window]") ?? el.ownerDocument.querySelector<HTMLElement>("[data-window]");
  return mark?.dataset.window ?? MAIN_WINDOW;
}

/**
 * One call at a time per webview: a tab moved to another window unmounts its
 * page (hide) and mounts it there (place) in one go, and Rust runs commands
 * side by side, so the hide could land after the place and park it.
 */
const turns = new Map<string, Promise<unknown>>();
function inTurn<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const run = (turns.get(label) ?? Promise.resolve()).then(fn, fn);
  turns.set(label, run.catch(() => {}));
  return run;
}

export type PlacementOptions = {
  /**
   * Places it again this often (ms) even when nothing moved: T3's place notices a server that changed under the
   * page and loads it again (code_view.rs `LOADED_FROM`), which used to ride on the page's every change.
   */
  refreshEvery?: number;
};

/** The element's rectangle, as a child webview's place (`place` functions in src/platform). */
export function placedRect(el: HTMLElement): Rect {
  const r = el.getBoundingClientRect();
  const win = el.ownerDocument.defaultView ?? window;
  return { x: r.left, y: r.top, width: r.width, height: r.height, viewport: win.innerHeight, window: windowIdOf(el) };
}

/**
 * Keeps a child webview (T3 Code, Slack, Gmail, Hubspot: src-tauri/src/*_view.rs)
 * over the element `ref` points at: placed on every resize, hidden while a
 * dialog/menu/popover overlaps it and when the page unmounts. While covered,
 * a picture of it (src-tauri/src/snapshot.rs, macOS) stands in its place, so
 * the page doesn't go blank behind the menu. `place` gets CSS pixels of this
 * page and the page zoom.
 */
export function useWebviewPlacement(
  ref: RefObject<HTMLElement | null>,
  place: (rect: Rect, zoom: number) => Promise<void>,
  hide: () => Promise<void>,
  label: WebviewLabel,
  opts: PlacementOptions = {},
) {
  const { refreshEvery } = opts;
  const zoom = useUI((s) => s.settings.zoom);
  const placeNow = useMemo(() => (rect: Rect, z: number) => inTurn(label, () => place(rect, z)), [place, label]);
  // `restore`: a reveal left it invisible (alpha 0), so it's shown again once parked, for next time.
  const hideNow = useMemo(
    () => (restore?: () => boolean) =>
      inTurn(label, async () => {
        await hide();
        if (restore?.()) await setWebviewShown(label, true);
      }),
    [hide, label],
  );
  const shownNow = useMemo(() => (shown: boolean) => inTurn(label, () => setWebviewShown(label, shown)), [label]);
  useEffect(() => {
    const place = placeNow;
    const hide = hideNow;
    const setShown = shownNow;
    const el = ref.current;
    if (!el) return;
    // The window the page is in (a tab can be in a window of their own): its document, frames and size.
    const doc = el.ownerDocument;
    const win = doc.defaultView ?? window;
    const selector = coveringSelector();
    let frame = 0;
    let uncover = 0;
    let hidden = false;
    let shooting = false;
    let revealing = false;
    // The webview's alpha was set to 0 by reveal() and not back to 1 yet.
    let alphaOff = false;
    let shot: HTMLImageElement | null = null;
    let alive = true;
    // The keyboard: hiding the webview gives it to Forgor's page (Rust `focus_page`). It goes back when the
    // cover ends if the webview had it, unless the person clicked into the page (not the menu) meanwhile or
    // something there took it (a field). Up to Dec 2026 it never came back.
    let refocus = false;
    let clickedSince = false;
    // Holes: what was last sent, and whether the keyboard was moved to the page for a keyed popup.
    let lastHoles = "[]";
    let keyedOpen = false;
    const watched = new Set<Element>();
    let activeAtCover: Element | null = null;
    const giveFocusBack = () => {
      const wanted = refocus && !clickedSince;
      refocus = false;
      const active = doc.activeElement;
      const field = active instanceof HTMLElement && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName));
      if (wanted && alive && !field && (active === activeAtCover || active === doc.body || !active)) void focusWebviewBack(label).catch(() => {});
    };
    const clickedPage = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      // The menu itself, or the picture standing in for the webview, isn't the page.
      if (!target?.closest(selector) && !el.contains(target)) clickedSince = true;
    };
    // What the last place sent (or is sending): the same again is skipped. The page's body changes about
    // 27 times a minute (a sidebar's animation, toasts), and every change sent a whole place before Dec 2026.
    // Null = the next one goes whatever it is: after a hide, a failed place, a window focus or resize.
    let lastPlaced: string | null = null;
    const placedKey = (rect: Rect) => {
      // Hubspot's and the browser's place also send the area around a device width (a docked inspector goes there).
      const around = el.closest("[data-inspector-area]")?.getBoundingClientRect();
      return JSON.stringify([rect, zoom, around?.left, around?.width]);
    };
    const placeOnce = async (rect: Rect, force = false) => {
      const key = placedKey(rect);
      if (!force && key === lastPlaced) return;
      lastPlaced = key;
      try {
        await place(rect, zoom);
      } catch (e) {
        lastPlaced = null;
        throw e;
      }
    };
    // Everything over the webview's area. A popover holding the webview's own area (Proton Pass under the
    // browser's toolbar) doesn't cover it; nor does one already closing (Radix keeps it for its exit).
    const covers = () => {
      const r = el.getBoundingClientRect();
      return [...doc.querySelectorAll(selector)].filter((o) => !o.contains(el) && o.getAttribute("data-state") !== "closed" && overlaps(o.getBoundingClientRect(), r));
    };
    // With holes only full covers (dialogs, drop zones) park it behind a picture.
    const covered = () => (holesOn() ? covers().some(isFullCover) : covers().length > 0);
    /** The popups to cut out (outermost only: a menu inside its popper wrapper is one hole), in window points. */
    const holesNow = (): { holes: WebviewHole[]; keyed: boolean } => {
      const all = covers();
      if (!holesOn() || hidden || all.some(isFullCover)) return { holes: [], keyed: false };
      const outer = all.filter((o) => !all.some((p) => p !== o && p.contains(o)));
      const boxes = outer.flatMap((o) => (o.matches(TOASTS) ? [...o.children] : [o]));
      const holes = boxes
        .map((b) => {
          const r = b.getBoundingClientRect();
          // The rounded box itself: the popper wrapper is square, its content (`popup`) has the radius.
          const shaped = [b, b.firstElementChild].find((x) => x instanceof HTMLElement && parseFloat(win.getComputedStyle(x).borderTopLeftRadius) > 0) as HTMLElement | undefined;
          const radius = shaped ? parseFloat(win.getComputedStyle(shaped).borderTopLeftRadius) : 0;
          const m = debug().__forgorHoleMargin ?? HOLE_MARGIN;
          return { x: (r.left - m) * zoom, y: (r.top - m) * zoom, width: (r.width + 2 * m) * zoom, height: (r.height + 2 * m) * zoom, radius: (radius + m) * zoom };
        })
        .filter((h) => h.width > 0 && h.height > 0);
      for (const b of outer) {
        if (!watched.has(b)) {
          watched.add(b);
          holeResize.observe(b);
          for (const kid of b.children) holeResize.observe(kid);
        }
      }
      return { holes, keyed: outer.some((o) => o.matches(KEYED) || !!o.querySelector(KEYED)) };
    };
    const syncHoles = () => {
      if (!holesOn()) return;
      const { holes, keyed } = holesNow();
      const key = JSON.stringify(holes);
      if (key !== lastHoles) {
        lastHoles = key;
        const dark = debug().__forgorHoleShadow === false ? null : doc.documentElement.classList.contains("dark");
        void inTurn(label, () => setWebviewHoles(label, holes, win.innerHeight * zoom, dark))
          .then(() => logCover(label, holes.length ? `holes(${holes.length})` : "unholed"))
          .catch(showError);
      }
      // The keyboard: a menu or a popover with a field needs it; tooltips and notices never take it.
      if (keyed && !keyedOpen) {
        keyedOpen = true;
        activeAtCover = doc.activeElement;
        clickedSince = false;
        void webviewHasFocus(label)
          .then((had) => {
            refocus = had;
            if (had && keyedOpen) return focusWebviewPage(label);
          })
          .catch(() => {});
      } else if (!keyed && keyedOpen) {
        keyedOpen = false;
        if (!hidden) giveFocusBack();
      }
      if (!holes.length) {
        for (const b of watched) if (!b.isConnected) watched.delete(b);
      }
    };
    // A popup that changes size without a style change (a list filtering) moves its hole.
    const holeResize = new ResizeObserver(() => update());
    // A click on the live webview outside the popup never reaches this page, so Radix doesn't see it as
    // outside: Rust notices it (holes.rs) and a click on this page's body stands for it. Up to Dec 2026 the
    // page losing the keyboard stood for it, which missed windows of their own.
    const clickedOutside = (on: string) => {
      if (on !== label || !holesOn() || lastHoles === "[]") return;
      doc.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      doc.body.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    };
    const dropShot = () => {
      shot?.remove();
      shot = null;
      void forgetWebviewSnapshot(label).catch(() => {});
    };
    const showShot = async (src: string) => {
      const img = doc.createElement("img");
      img.alt = "";
      img.draggable = false;
      img.dataset.webviewSnapshot = label;
      Object.assign(img.style, { position: "absolute", inset: "0", width: "100%", height: "100%", objectFit: "fill", pointerEvents: "none", zIndex: "1" });
      if (win.getComputedStyle(el).position === "static") el.style.position = "relative";
      img.src = src;
      await Promise.race([img.decode().catch(() => {}), new Promise((r) => setTimeout(r, SNAPSHOT_WAIT))]);
      shot?.remove();
      shot = img;
      el.appendChild(img);
      // Let the page draw the picture before the webview goes, or an empty frame flashes. The page is
      // drawn in another process, so frames alone sometimes weren't enough: a little time on top.
      await nextFrames(win, 2);
      await new Promise((r) => setTimeout(r, SWAP_MARGIN));
    };
    const cover = async () => {
      if (hidden || shooting || revealing) return;
      shooting = true;
      try {
        const hadFocus = webviewHasFocus(label).catch(() => false);
        activeAtCover = doc.activeElement;
        clickedSince = false;
        const src = await Promise.race([snapshotWebview(label).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), SNAPSHOT_WAIT))]);
        if (!alive || !covered()) return;
        if (src) await showShot(src);
        if (!alive || !covered()) return dropShot();
        // Asked before the hide moves the keyboard to the page.
        refocus = await hadFocus;
        lastPlaced = null;
        if (lastHoles !== "[]") {
          lastHoles = "[]";
          await inTurn(label, () => setWebviewHoles(label, [], 0, false)).catch(() => {});
        }
        await hide();
        hidden = true;
        logCover(label, "snapshot");
      } finally {
        shooting = false;
      }
    };
    const update = () => {
      win.cancelAnimationFrame(frame);
      frame = win.requestAnimationFrame(() => {
        const any = covers().length > 0;
        if (any && !coverSince) coverSince = performance.now();
        else if (!any && coverSince) {
          coverSince = 0;
          uncoverSince = performance.now();
        }
        syncHoles();
        if (covered()) {
          win.clearTimeout(uncover);
          uncover = 0;
          return void cover().catch(showError);
        }
        // Only one wait at a time: restarting it on every change of the page (a terminal's output, a toast)
        // kept the picture up for as long as the page kept changing. It checks again when it runs out.
        if (hidden && shot) {
          if (!revealing && !uncover)
            uncover = win.setTimeout(() => {
              uncover = 0;
              if (alive && hidden && !revealing && !covered()) void reveal(placedRect(el)).catch(showError);
            }, UNCOVER_WAIT);
          return;
        }
        win.clearTimeout(uncover);
        uncover = 0;
        const rect = placedRect(el);
        void placeOnce(rect, hidden)
          .then(() => {
            hidden = false;
            if (shot) void nextFrames(win, 3).then(() => !hidden && dropShot());
          })
          .catch(showError);
      });
    };
    /**
     * Back from a menu: moved out of the window, WebKit stopped drawing the webview, and put straight back on
     * top it showed an empty frame over the picture. So it comes back invisible, draws, then shows.
     */
    const reveal = async (rect: Rect) => {
      revealing = true;
      try {
        // Unmounted during any of these waits: stop, the cleanup parks it and puts its alpha back.
        // Placing it anyway put it back over other tabs with no page left to park it (Dec 2026).
        alphaOff = true;
        await setShown(false);
        if (!alive) return;
        await placeOnce(rect, true);
        if (!alive) return;
        await nextFrames(win, 2);
        await new Promise((r) => setTimeout(r, REVEAL_WAIT));
        if (!alive) return;
        await setShown(true);
        alphaOff = false;
        hidden = false;
        logCover(label, "reveal");
        if (!covered()) giveFocusBack();
      } catch (e) {
        await setShown(true).catch(() => {});
        alphaOff = false;
        throw e;
      } finally {
        revealing = false;
      }
      if (!alive) return;
      // A menu opened meanwhile: cover again. Else the picture can go once the webview is shown.
      if (covered()) update();
      else void nextFrames(win, 2).then(() => !hidden && dropShot());
    };
    // Placed again whatever the rectangle: the window's size or screen changed under the same page pixels.
    const placeAgain = () => {
      lastPlaced = null;
      update();
    };
    update();
    const resize = new ResizeObserver(update);
    resize.observe(el);
    // A narrower element centred in its parent (Hubspot's phone/tablet widths) moves without resizing.
    if (el.parentElement) resize.observe(el.parentElement);
    win.addEventListener("resize", placeAgain);
    win.addEventListener("focus", placeAgain);
    const stopOutside = onWebviewOutsideClick(clickedOutside);
    doc.addEventListener("pointerdown", clickedPage, true);
    const refresh = refreshEvery ? win.setInterval(placeAgain, refreshEvery) : 0;
    // Dialogs and menus portal into <body>: hide the webview while one covers it.
    // Our own picture going in or out isn't a reason to look again, nor are attribute changes outside overlays
    // (React's inline styles). An attribute record has no nodes, so up to Dec 2026 every one was skipped, and an
    // overlay closed by its data-state/style alone was only noticed at the page's next unrelated change.
    const matters = (r: MutationRecord) =>
      r.type === "childList" ? [...r.addedNodes, ...r.removedNodes].some((n) => !(n as HTMLElement).dataset?.webviewSnapshot) : !!(r.target as Element).closest?.(selector);
    const overlays = new MutationObserver((records) => {
      if (records.some(matters)) update();
    });
    overlays.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state", "style"] });
    return () => {
      alive = false;
      win.cancelAnimationFrame(frame);
      win.clearTimeout(uncover);
      win.clearInterval(refresh);
      resize.disconnect();
      overlays.disconnect();
      win.removeEventListener("resize", placeAgain);
      win.removeEventListener("focus", placeAgain);
      stopOutside();
      holeResize.disconnect();
      if (lastHoles !== "[]") void inTurn(label, () => setWebviewHoles(label, [], 0, false)).catch(() => {});
      doc.removeEventListener("pointerdown", clickedPage, true);
      dropShot();
      // Left mid-reveal it would stay invisible: hidden (parked) and shown again for next time, in its turn.
      void hide(() => alphaOff).catch(showError);
    };
  }, [ref, placeNow, hideNow, shownNow, zoom, label, refreshEvery]);
}

const nextFrames = (win: Window, n: number) => new Promise<void>((done) => {
  const step = (left: number) => (left ? win.requestAnimationFrame(() => step(left - 1)) : done());
  step(n);
});

function overlaps(a: DOMRect, b: DOMRect) {
  return a.width > 0 && a.height > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}
