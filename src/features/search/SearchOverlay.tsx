import { useEffect } from "react";
import { useUI } from "@/app/store";
import { SearchPanel } from "./SearchView";
import { onAllWindows } from "@/app/allWindows";

/**
 * Ctrl/⌘+Shift+F: the search page as a floating panel over whatever is open.
 * Escape or a click outside closes it; opening a result closes it too.
 */
export function SearchOverlay() {
  const open = useUI((s) => s.searchOverlay);
  const setOpen = useUI((s) => s.setSearchOverlay);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // Let an open dropdown/date picker inside the panel handle Escape first.
      const inner = (e.target as HTMLElement).closest("[role=dialog], [role=listbox], [role=menu]");
      if (e.key === "Escape" && (!inner || inner.hasAttribute("data-search-dialog"))) {
        e.preventDefault();
        setOpen(false);
      }
    };
    // Opened from inside a webview (Slack, T3…): the keys come back to the page when it steps aside.
    const onFocus = () => window.dispatchEvent(new Event("focus-search"));
    const offFocus = onAllWindows("focus", onFocus);
    const offKey = onAllWindows("keydown", onKey, true);
    return () => {
      offFocus();
      offKey();
    };
  }, [open, setOpen]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-40 bg-black/25"
      onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}
      data-testid="search-overlay"
    >
      {/* A dialog: child webviews (Slack, T3, Gmail, Hubspot) are drawn over the page and step aside for dialogs. */}
      <div role="dialog" aria-modal="true" aria-label="Search" data-search-dialog className="mx-auto mt-[8vh] flex max-h-[76vh] w-[720px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded border bg-popover shadow-2xl">
        <div className="min-h-0 overflow-y-auto p-4">
          <SearchPanel onDone={() => setOpen(false)} />
        </div>
      </div>
    </div>
  );
}
