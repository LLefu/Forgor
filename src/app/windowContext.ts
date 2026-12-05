import { createContext, useContext } from "react";

/**
 * The window a component is drawn in. Extra windows (app/windows.tsx) are
 * drawn by the main page into their own document, so `window` and `document`
 * in code are always the main window's: listeners, `requestAnimationFrame`,
 * `innerHeight` and portals that must reach what's on screen use this one.
 */
export interface OwnerWindow {
  /** "main" or the extra window's id (store.ts: AppWindow). */
  id: string;
  win: Window;
}

export const WindowContext = createContext<OwnerWindow>({ id: "main", win: typeof window === "undefined" ? (undefined as unknown as Window) : window });

export const useOwnerWindow = () => useContext(WindowContext);

/** The window an element is drawn in (for code outside React: editor plugins, listeners). */
export const windowOf = (node: Node | null | undefined): Window => node?.ownerDocument?.defaultView ?? window;

/** Where menus, popovers, tooltips and dialogs go in an extra window (undefined: <body> of the main window). */
export function usePortalBody(): HTMLElement | undefined {
  const { id, win } = useOwnerWindow();
  return id === "main" ? undefined : win.document.body;
}
