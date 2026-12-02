import { useUI } from "./store";

/**
 * Click handlers for anything that opens a note: a click opens it in a
 * preview tab (double-click keeps it), a middle click in a tab of its own (an
 * already open tab is reused).
 */
export function noteLinkProps(noteId: string, after?: () => void) {
  const open = (preview: boolean) => {
    useUI.getState().setView({ kind: "note", id: noteId }, { preview });
    after?.();
  };
  return {
    onClick: () => open(true),
    onDoubleClick: () => useUI.getState().pinView({ kind: "note", id: noteId }),
    // Stop the browser's middle-click auto-scroll.
    onMouseDown: (e: React.MouseEvent) => e.button === 1 && e.preventDefault(),
    onAuxClick: (e: React.MouseEvent) => {
      if (e.button !== 1) return;
      e.preventDefault();
      open(false);
    },
  };
}
