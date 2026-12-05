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
