import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Scroll positions per tab (2.1.1), in memory only: switching tabs unmounts
 * the page, so coming back started at the top. Remembers the split view's
 * own scroll (`main`) and any element marked `data-remember-scroll="<name>"`
 * (a note's own scroller, a board's columns) and puts them back when the tab
 * shows again, retrying while the page is still loading its content, until
 * the user scrolls or clicks.
 */

const saved = new Map<string, Record<string, number>>();
const RETRY_MS = 1500;

const nameOf = (el: Element, root: Element) => (el === root ? "main" : el.getAttribute("data-remember-scroll"));

function find(root: HTMLElement, name: string): HTMLElement | null {
  if (name === "main") return root;
  return root.querySelector<HTMLElement>(`[data-remember-scroll="${CSS.escape(name)}"]`);
}

export function useScrollMemory(root: RefObject<HTMLElement | null>, tabId: string | null) {
  const current = useRef(tabId);
  const restoring = useRef(false);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onScroll = (e: Event) => {
      const target = e.target as Element;
      const tab = current.current;
      if (!tab || restoring.current || !(target instanceof Element)) return;
      const name = nameOf(target, el);
      if (!name) return;
      saved.set(tab, { ...(saved.get(tab) ?? {}), [name]: target.scrollTop });
    };
    el.addEventListener("scroll", onScroll, true);
    return () => el.removeEventListener("scroll", onScroll, true);
  }, [root]);

  useLayoutEffect(() => {
    current.current = tabId;
    const el = root.current;
    const want = tabId ? saved.get(tabId) : undefined;
    if (!el || !want) return;
    const win = el.ownerDocument.defaultView ?? window;
    restoring.current = true;
    const started = Date.now();
    let frame = 0;
    const stop = () => {
      restoring.current = false;
      win.cancelAnimationFrame(frame);
      for (const ev of ["wheel", "pointerdown", "keydown", "touchstart"]) el.removeEventListener(ev, stop, true);
    };
    for (const ev of ["wheel", "pointerdown", "keydown", "touchstart"]) el.addEventListener(ev, stop, true);
    const step = () => {
      let done = true;
      for (const [name, top] of Object.entries(want)) {
        const box = find(el, name);
        if (!box) {
          done = false;
          continue;
        }
        if (Math.abs(box.scrollTop - top) > 1) box.scrollTop = top;
        if (Math.abs(box.scrollTop - top) > 1) done = false;
      }
      if (done || Date.now() - started > RETRY_MS) stop();
      else frame = win.requestAnimationFrame(step);
    };
    step();
    return stop;
  }, [root, tabId]);
}
