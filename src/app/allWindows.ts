/**
 * Listeners that belong on every Forgor window, not only the main one:
 * keyboard shortcuts, zoom keys, the mouse's back/forward buttons. Extra
 * windows (app/windows.tsx) are separate documents whose events never reach
 * the main `window`; they join here while they're open.
 */

type Entry = { type: string; fn: EventListener; capture: boolean };

const windows = new Set<Window>(typeof window === "undefined" ? [] : [window]);
const listeners = new Set<Entry>();

/** Adds the listener to every open window (and windows that open later); returns its removal. */
export function onAllWindows<K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void, capture = false): () => void {
  const entry: Entry = { type, fn: fn as EventListener, capture };
  listeners.add(entry);
  for (const w of windows) w.addEventListener(type, entry.fn, capture);
  return () => {
    listeners.delete(entry);
    for (const w of windows) w.removeEventListener(type, entry.fn, capture);
  };
}

/** An extra window joins (its listeners are added); returns its leaving. */
export function joinWindow(w: Window): () => void {
  windows.add(w);
  for (const l of listeners) w.addEventListener(l.type, l.fn, l.capture);
  return () => {
    windows.delete(w);
    for (const l of listeners) {
      try {
        w.removeEventListener(l.type, l.fn, l.capture);
      } catch {
        // closed already
      }
    }
  };
}

/** Every open window's document (the main one first). */
export function allDocuments(): Document[] {
  return [...windows].flatMap((w) => {
    try {
      return w.closed ? [] : [w.document];
    } catch {
      return [];
    }
  });
}

/**
 * `x instanceof Node` (Element, HTMLElement…) for nodes of the extra windows too. Each extra window is a
 * JS realm of its own (a `window.open` document the main page draws into), so its nodes aren't instances
 * of the main window's DOM classes, and libraries that check (Radix's outside-click: `target instanceof
 * Node`) ignored them: a menu in a window of its own never closed on a click outside it (Dec 2026). The
 * check falls back to the same-named class of the node's own window, only for Forgor's open windows.
 */
export function shareDomClasses(): void {
  if (typeof Node === "undefined") return;
  const native = Function.prototype[Symbol.hasInstance];
  Object.defineProperty(Node, Symbol.hasInstance, {
    configurable: true,
    value(this: { name: string }, v: unknown): boolean {
      if (native.call(this, v)) return true;
      if (windows.size < 2 || !v || typeof v !== "object") return false;
      const node = v as Partial<Node> & { defaultView?: unknown };
      const doc = node.nodeType === 9 ? (v as Document) : node.ownerDocument;
      const w = doc?.defaultView;
      if (!w || w === window || !windows.has(w)) return false;
      const theirs = (w as unknown as Record<string, unknown>)[this.name];
      return typeof theirs === "function" && native.call(theirs, v);
    },
  });
}
