import { ArrowLeft } from "lucide-react";
import { sameView, useUI, type View } from "@/app/store";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";

/** What the tab showing `view` goes back to (`openInTab` pushed it), or null. */
export function useTabBackTarget(view: View): View | null {
  return useUI((s) => s.tabs.find((t) => sameView(t.view, view))?.back?.at(-1) ?? null);
}

/**
 * The arrow on a page that was opened in place of another one in the same tab
 * (a ticket from the Jira overview). Hidden when there's nothing to go back
 * to, unless a `fallback` is given (a board page always leads to its overview).
 */
export function TabBackButton({ view, fallback, label = "Back" }: { view: View; fallback?: View; label?: string }) {
  const target = useTabBackTarget(view);
  if (!target && !fallback) return null;
  return (
    <Tooltip content={label}>
      <Button size="icon" variant="ghost" className="-ml-2 shrink-0" onClick={() => useUI.getState().tabBack(view, fallback)} aria-label={label} data-testid="tab-back">
        <ArrowLeft />
      </Button>
    </Tooltip>
  );
}
