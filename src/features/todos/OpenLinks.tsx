import { useMemo } from "react";
import { ExternalLink } from "lucide-react";
import { openLinks, todoLinks } from "@/app/links";
import { showError } from "@/components/Toasts";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { Todo } from "@/data/types";

/**
 * "Open N links" for a todo with several web links (title, description, where
 * it came from): together in one new browser window, Slack and Gmail links in
 * Forgor's tabs. Nothing for a todo with one link or none.
 */
export function OpenLinksButton({ todo, className, label }: { todo: Pick<Todo, "title" | "description" | "source">; className?: string; label?: boolean }) {
  const links = useMemo(() => todoLinks(todo), [todo]);
  if (links.length < 2) return null;
  const text = `Open ${links.length} links`;
  return (
    <Tooltip content={label ? "Together in a new browser window (Slack and Gmail links in Forgor)" : text}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          void openLinks(links).catch(showError);
        }}
        onKeyDown={(e) => e.stopPropagation()}
        aria-label={text}
        className={cn("flex shrink-0 items-center gap-1 rounded px-1 text-xs text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground [&_svg]:size-3", className)}
        data-testid="open-links"
      >
        <ExternalLink /> {label ? text : links.length}
      </button>
    </Tooltip>
  );
}
