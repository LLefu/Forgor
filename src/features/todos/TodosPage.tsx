import { useState } from "react";
import { useFold } from "@/app/folds";
import { Plus, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export function PageHeader({ title, subtitle, icon, children }: { title: string; subtitle?: string; icon?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 px-8 pb-3 pt-7">
      <div className="min-w-0">
        <h1 className="flex items-center gap-2 text-lg font-semibold tracking-[-0.015em]">
          {icon}
          <span className="truncate">{title}</span>
        </h1>
        {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
      </div>
      {children}
    </header>
  );
}

export function Section({
  title,
  count,
  tone,
  children,
  collapsible,
  heading,
  foldId,
}: {
  title: string;
  /** Custom heading content (e.g. a colored folder label); replaces `title` visually. */
  heading?: React.ReactNode;
  count?: number;
  tone?: "danger";
  children: React.ReactNode;
  collapsible?: boolean;
  /** Keeps its folding across tabs and restarts (2.1.1, app/folds.ts) under this id; without one it's only for now. */
  foldId?: string;
}) {
  const [here, setHere] = useState(true);
  const [folded, setFolded] = useFold("section", foldId ?? "");
  const open = foldId ? !folded : here;
  const setOpen = (o: boolean) => (foldId ? setFolded(!o) : setHere(o));
  return (
    <section className="mb-5">
      <button
        className={cn("mb-0.5 flex w-full items-center gap-1.5 rounded-md bg-foreground/[0.03] px-2 py-1 text-left text-xs font-medium", tone === "danger" ? "text-destructive" : "text-foreground/80")}
        onClick={() => collapsible && setOpen(!open)}
        disabled={!collapsible}
      >
        {collapsible && <ChevronDown className={cn("size-3.5 transition-transform", !open && "-rotate-90")} />}
        {heading ?? title}
        {count !== undefined && <span className="font-normal text-muted-foreground">{count}</span>}
      </button>
      {open && children}
    </section>
  );
}

export function AddTodoButton({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground hover:text-primary">
      <Plus className="size-4" /> Add todo
    </button>
  );
}
