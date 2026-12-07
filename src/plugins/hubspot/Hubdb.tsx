import { useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, Loader2, Settings2, Table2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { hubdbTables, type HubdbTable, type HubProject } from "@/platform/hubspot";
import { openUrl, setHubdbTables, useHubspot } from "./state";
import { appUrl, hubdbTableUrl } from "./links";

/**
 * The bar's HubDB button: a menu with the tables picked for this account
 * (none until picked: the gear opens the picker) and HubSpot's HubDB page.
 */
export function HubdbMenu({ portal, base, project, className }: { portal: number; base: string; project: HubProject | null; className: string }) {
  const picked = useHubspot((s) => s.hubdb[portal]) ?? NONE;
  const [choosing, setChoosing] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className={cn(className, "flex items-center gap-0.5")} data-testid="hubspot-place-hubdb">
            HubDB <ChevronDown className="size-3 opacity-60" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-56" data-testid="hubspot-hubdb-menu">
          <div className="flex items-center justify-between py-0.5 pl-2 pr-0.5">
            <span className="text-xs font-medium text-muted-foreground">HubDB tables</span>
            <DropdownMenuItem
              className="size-6 justify-center p-0"
              onSelect={() => setChoosing(true)}
              disabled={!project}
              aria-label="Choose the tables in this menu"
              title={project ? "Choose the tables in this menu" : "Pick a project first (its HubSpot login lists the tables)"}
              data-testid="hubspot-hubdb-choose"
            >
              <Settings2 className="size-3.5" />
            </DropdownMenuItem>
          </div>
          {picked.map((t) => (
            <DropdownMenuItem key={t.id} onSelect={() => openUrl(hubdbTableUrl(portal, t.id, base))} data-testid="hubspot-hubdb-table">
              <Table2 className="size-3.5 text-muted-foreground" /> {t.label}
            </DropdownMenuItem>
          ))}
          {!picked.length && (
            <p className="px-2 py-1.5 text-xs text-muted-foreground" data-testid="hubspot-hubdb-empty">
              No tables here yet: the gear picks which ones.
            </p>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => openUrl(appUrl(portal, "hubdb", base))} data-testid="hubspot-hubdb-all">
            All HubDB tables
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {project && (
        <Dialog open={choosing} onOpenChange={setChoosing}>
          <DialogContent title="HubDB tables in the menu" className="top-1/2 w-[420px] -translate-y-1/2" data-testid="hubspot-hubdb-picker">
            {choosing && <HubdbPicker portal={portal} project={project} onDone={() => setChoosing(false)} />}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

const NONE: { id: string; label: string }[] = [];

function HubdbPicker({ portal, project, onDone }: { portal: number; project: HubProject; onDone: () => void }) {
  const saved = useHubspot((s) => s.hubdb[portal]) ?? NONE;
  const [tables, setTables] = useState<HubdbTable[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>(() => saved.map((t) => t.id));
  const [query, setQuery] = useState("");
  useEffect(() => {
    let live = true;
    hubdbTables(project.path, portal).then(
      (t) => live && setTables(t),
      (e) => live && setError(String((e as Error)?.message ?? e)),
    );
    return () => {
      live = false;
    };
  }, [project.path, portal]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (tables ?? []).filter((t) => !q || t.label.toLowerCase().includes(q) || t.name.toLowerCase().includes(q));
  }, [tables, query]);
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const save = async () => {
    // Keep the order they were picked in; a table that's gone from HubSpot keeps its old label.
    const byId = new Map([...saved, ...(tables ?? [])].map((t) => [t.id, t]));
    await setHubdbTables(
      portal,
      chosen.flatMap((id) => (byId.has(id) ? [{ id, label: byId.get(id)!.label }] : [])),
    );
    onDone();
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">The HubDB menu lists these for account {portal}; a click opens the table.</p>
      {error ? (
        <p className="text-sm text-destructive" data-testid="hubspot-hubdb-error">
          {error}
        </p>
      ) : !tables ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Asking HubSpot…
        </p>
      ) : (
        <>
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tables…" autoFocus />
          <div className="max-h-72 space-y-px overflow-y-auto" role="listbox" aria-multiselectable>
            {shown.map((t) => {
              const on = chosen.includes(t.id);
              return (
                <button
                  key={t.id}
                  role="option"
                  aria-selected={on}
                  onClick={() => toggle(t.id)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-foreground/[0.04]"
                  data-testid="hubspot-hubdb-option"
                >
                  <span className={cn("flex size-4 shrink-0 items-center justify-center rounded border", on && "border-primary bg-primary text-primary-foreground")}>{on && <Check className="size-3" />}</span>
                  <span className="min-w-0 flex-1 truncate">{t.label}</span>
                  {t.name !== t.label && <span className="truncate font-mono text-[11px] text-muted-foreground">{t.name}</span>}
                </button>
              );
            })}
            {!shown.length && <p className="px-2 py-1.5 text-sm text-muted-foreground">{tables.length ? "No table matches." : "This account has no HubDB tables."}</p>}
          </div>
        </>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button onClick={() => void save()} disabled={!tables} data-testid="hubspot-hubdb-save">
          Save
        </Button>
      </div>
    </div>
  );
}
