import { cn } from "@/lib/utils";

/**
 * Tab strips inside a page (Settings, Plugins, a pull request, the Jira board):
 * a row of grey pills, the chosen one filled. Not the tab bar above the pages.
 */
export const tabStripClass = "flex gap-0.5";

export function tabClass(active: boolean, className?: string) {
  return cn(
    "flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
    active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
    className,
  );
}
