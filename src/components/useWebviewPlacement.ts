import { useEffect, type RefObject } from "react";
import { useUI } from "@/app/store";
import { showError } from "@/components/Toasts";
import { forgetWebviewSnapshot, setWebviewShown, snapshotWebview, type WebviewLabel } from "@/platform/snapshot";

/**
 * Things from the main page that must not end up behind a child webview (it
 * always draws on top of the page), and the drop zones of a dragged tab
 * (Workspace.tsx). Tooltips are left out: they'd make it flicker while
 * hovering the buttons above it.
 */
const OVERLAYS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]:not(:has([role="tooltip"])), [data-drop-overlay]';

/** How long a picture may take to arrive and draw before the webview is hidden anyway. */
const SNAPSHOT_WAIT = 400;
/** Extra time for the picture to reach the screen before the webview is hidden. */
const SWAP_MARGIN = 40;
/** Coming back: how long the webview is in place but invisible, drawing again, before it's shown over the picture. */
const REVEAL_WAIT = 80;

export type Rect = { x: number; y: number; width: number; height: number };

/**
 * Keeps a child webview (T3 Code, Slack, Gmail, Hubspot: src-tauri/src/*_view.rs)
 * over the element `ref` points at: placed on every resize, hidden while a
 * dialog/menu/popover overlaps it and when the page unmounts. While covered,
 * a picture of it (src-tauri/src/snapshot.rs, macOS) stands in its place, so
 * the page doesn't go blank behind the menu. `place` gets CSS pixels of this
 * page and the page zoom.
 */
export function useWebviewPlacement(ref: RefObject<HTMLElement | null>, place: (rect: Rect, zoom: number) => Promise<void>, hide: () => Promise<void>, label: WebviewLabel) {
  const zoom = useUI((s) => s.settings.zoom);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    let hidden = false;
    let shooting = false;
    let revealing = false;
    let shot: HTMLImageElement | null = null;
    let alive = true;
    const covered = () => {
      const r = el.getBoundingClientRect();
      return [...document.querySelectorAll(OVERLAYS)].some((o) => overlaps(o.getBoundingClientRect(), r));
    };
    const dropShot = () => {
      shot?.remove();
      shot = null;
      void forgetWebviewSnapshot(label).catch(() => {});
    };
    const showShot = async (src: string) => {
      const img = document.createElement("img");
      img.alt = "";
      img.draggable = false;
      img.dataset.webviewSnapshot = label;
      Object.assign(img.style, { position: "absolute", inset: "0", width: "100%", height: "100%", objectFit: "fill", pointerEvents: "none", zIndex: "1" });
      if (getComputedStyle(el).position === "static") el.style.position = "relative";
      img.src = src;
      await Promise.race([img.decode().catch(() => {}), new Promise((r) => setTimeout(r, SNAPSHOT_WAIT))]);
      shot?.remove();
      shot = img;
      el.appendChild(img);
      // Let the page draw the picture before the webview goes, or an empty frame flashes. The page is
      // drawn in another process, so frames alone sometimes weren't enough: a little time on top.
      await nextFrames(2);
      await new Promise((r) => setTimeout(r, SWAP_MARGIN));
    };
    const cover = async () => {
      if (hidden || shooting || revealing) return;
      shooting = true;
      try {
        const src = await Promise.race([snapshotWebview(label).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), SNAPSHOT_WAIT))]);
        if (!alive || !covered()) return;
        if (src) await showShot(src);
        if (!alive || !covered()) return dropShot();
        await hide();
        hidden = true;
      } finally {
        shooting = false;
      }
    };
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (covered()) return void cover().catch(showError);
        const r = el.getBoundingClientRect();
        const rect = { x: r.left, y: r.top, width: r.width, height: r.height };
        if (hidden && shot) return void (revealing || reveal(rect).catch(showError));
        void place(rect, zoom)
          .then(() => {
            hidden = false;
            if (shot) void nextFrames(3).then(() => !hidden && dropShot());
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
        await setWebviewShown(label, false);
        await place(rect, zoom);
        await nextFrames(2);
        await new Promise((r) => setTimeout(r, REVEAL_WAIT));
        if (alive) await setWebviewShown(label, true);
        else return;
        hidden = false;
      } catch (e) {
        await setWebviewShown(label, true).catch(() => {});
        throw e;
      } finally {
        revealing = false;
      }
      if (!alive) return;
      // A menu opened meanwhile: cover again. Else the picture can go once the webview is shown.
      if (covered()) update();
      else void nextFrames(2).then(() => !hidden && dropShot());
    };
    update();
    const resize = new ResizeObserver(update);
    resize.observe(el);
    window.addEventListener("resize", update);
    // Dialogs and menus portal into <body>: hide the webview while one covers it.
    const overlays = new MutationObserver((records) => {
      // Our own picture going in or out isn't a reason to look again.
      if (records.every((r) => [...r.addedNodes, ...r.removedNodes].every((n) => n instanceof HTMLElement && n.dataset.webviewSnapshot))) return;
      update();
    });
    overlays.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state", "style"] });
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      resize.disconnect();
      overlays.disconnect();
      window.removeEventListener("resize", update);
      dropShot();
      // Left mid-reveal it would stay invisible: hidden (parked) and shown again for next time.
      void hide()
        .then(() => (revealing ? setWebviewShown(label, true) : undefined))
        .catch(showError);
    };
  }, [ref, place, hide, zoom, label]);
}

const nextFrames = (n: number) => new Promise<void>((done) => {
  const step = (left: number) => (left ? requestAnimationFrame(() => step(left - 1)) : done());
  step(n);
});

function overlaps(a: DOMRect, b: DOMRect) {
  return a.width > 0 && a.height > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}
