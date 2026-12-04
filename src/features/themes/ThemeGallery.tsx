import { useMemo, useState } from "react";
import { Check, ChevronDown, ChevronUp, Copy, Monitor, Moon, MoreHorizontal, Pencil, Plus, Sun, SunMoon, Trash2 } from "lucide-react";
import { useUI } from "@/app/store";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { confirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Settings } from "@/data/types";
import { customKey, type Appearance } from "@/plugins/themes";
import { entryMode, entryTokens, pickTheme, useSelectedThemeKey, useThemeCatalog, useWantDark, type ThemeEntry } from "./catalog";
import { MiniPreview } from "./ThemePreview";
import { ThemeEditor, draftFrom, type Draft } from "./ThemeEditor";
import { Segmented } from "./Segmented";

/** Cards shown before "Show all": two rows of three with the New theme card. */
const COLLAPSED = 5;

const APPEARANCE: Record<Appearance, { icon: typeof Sun; label: string }> = {
  both: { icon: SunMoon, label: "Light & dark" },
  light: { icon: Sun, label: "Light only" },
  dark: { icon: Moon, label: "Dark only" },
};

/**
 * Settings → Appearance: the theme cards (Forgor's, plugins', the user's own),
 * light/dark, and the editor for custom themes.
 */
export function ThemeSettings() {
  const catalog = useThemeCatalog();
  const selectedKey = useSelectedThemeKey();
  const wantDark = useWantDark();
  const accent = useUI((s) => s.settings.accent);
  const theme = useUI((s) => s.settings.theme);
  const update = useUI((s) => s.updateSetting);
  const [filter, setFilter] = useState<"all" | "light" | "dark">("all");
  const [editing, setEditing] = useState<Draft | null>(null);
  const [expanded, setExpanded] = useState(false);

  const selected = catalog.find((e) => e.key === selectedKey) ?? catalog[0];
  const only = selected.appearance === "both" ? null : selected.appearance;
  const matching = useMemo(() => catalog.filter((e) => filter === "all" || e.appearance === "both" || e.appearance === filter), [catalog, filter]);
  // Collapsed: the first few, and the one in use always (in its place among them, else last).
  const shown = useMemo(() => {
    if (expanded || matching.length <= COLLAPSED) return matching;
    const first = matching.slice(0, COLLAPSED);
    const current = matching.find((e) => e.key === selectedKey);
    return current && !first.includes(current) ? [...first.slice(0, COLLAPSED - 1), current] : first;
  }, [matching, expanded, selectedKey]);
  const hidden = matching.length - shown.length;
  const hasMore = catalog.length > 2;

  const customize = (entry: ThemeEntry) =>
    setEditing(draftFrom(entry, accent, entry.kind === "custom" ? `${entry.name} copy` : entry.kind === "forgor" ? "My theme" : `My ${entry.name}`));
  const edit = (entry: ThemeEntry) => setEditing(draftFrom(entry, accent, entry.name, entry.custom!.id));
  const remove = async (entry: ThemeEntry) => {
    if (!(await confirmDialog({ title: `Delete "${entry.name}"?`, message: "The theme is gone for good.", confirmLabel: "Delete", destructive: true }))) return;
    const { settings } = useUI.getState();
    if (settings.themePreset === entry.key) await update("themePreset", null);
    await update("customThemes", settings.customThemes.filter((t) => customKey(t.id) !== entry.key));
  };

  return (
    <div className="space-y-4 border-b pb-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <div className="text-sm font-medium">Theme</div>
          <p className="mt-1 text-xs text-muted-foreground">
            {only ? `${selected.name} only comes in ${only}.` : "Each theme follows light and dark below, unless it only comes in one."}
          </p>
        </div>
        <Segmented<Settings["theme"]>
          label="Mode"
          value={only ?? theme}
          disabled={!!only}
          onChange={(v) => void update("theme", v)}
          options={[
            { value: "system", label: "System", icon: <Monitor /> },
            { value: "light", label: "Light", icon: <Sun /> },
            { value: "dark", label: "Dark", icon: <Moon /> },
          ]}
          testId="theme-mode"
        />
      </div>

      {hasMore && (
        <Segmented
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
          testId="theme-filter"
        />
      )}

      <div className="grid grid-cols-3 gap-3" role="radiogroup" aria-label="Theme" data-testid="theme-gallery">
        {shown.map((entry) => {
          const mode = entryMode(entry, wantDark);
          const Icon = APPEARANCE[entry.appearance].icon;
          const active = entry.key === selected.key;
          return (
            <div key={entry.key} className="group relative">
              <button
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={entry.name}
                onClick={() => void pickTheme(entry)}
                onDoubleClick={() => (entry.kind === "custom" ? edit(entry) : undefined)}
                className={cn(
                  "w-full rounded-md border p-1.5 text-left transition-colors",
                  active ? "border-primary ring-2 ring-primary/30" : "hover:border-foreground/25",
                )}
                data-testid={`theme-card-${entry.key}`}
              >
                <MiniPreview tokens={entryTokens(entry, mode, accent)} mode={mode} />
                <div className="flex items-center gap-1.5 px-0.5 pt-1.5">
                  <span className="min-w-0 flex-1 truncate text-xs font-medium">{entry.name}</span>
                  {active && <Check className="size-3.5 shrink-0 text-primary" strokeWidth={2.5} />}
                </div>
                <div className="flex items-center gap-1 px-0.5 text-[11px] text-muted-foreground">
                  <Icon className="size-3 shrink-0" aria-label={APPEARANCE[entry.appearance].label} />
                  <span className="truncate">{entry.source}</span>
                </div>
              </button>
              {entry.kind === "custom" && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    className="absolute right-2.5 top-2.5 flex size-6 items-center justify-center rounded-sm border bg-popover/90 text-muted-foreground opacity-0 shadow-sm hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
                    aria-label={`${entry.name} options`}
                    data-testid={`theme-card-menu-${entry.key}`}
                  >
                    <MoreHorizontal className="size-3.5" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => edit(entry)} data-testid="theme-edit">
                      <Pencil /> Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => customize(entry)}>
                      <Copy /> Duplicate
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem destructive onSelect={() => void remove(entry)} data-testid="theme-delete">
                      <Trash2 /> Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => customize(selected)}
          className="flex min-h-[120px] flex-col items-center justify-center gap-1.5 rounded-md border border-dashed border-muted-foreground/40 text-xs text-muted-foreground hover:border-foreground/50 hover:text-foreground"
          data-testid="theme-new"
        >
          <Plus className="size-4" />
          New theme
          <span className="text-[11px] opacity-70">from {selected.name}</span>
        </button>
      </div>

      {(hidden > 0 || (expanded && matching.length > COLLAPSED)) && (
        <div className="flex justify-center">
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setExpanded(!expanded)} data-testid="theme-show-more">
            {expanded ? (
              <>
                <ChevronUp /> Show fewer
              </>
            ) : (
              <>
                <ChevronDown /> Show {hidden} more
              </>
            )}
          </Button>
        </div>
      )}

      {editing && <ThemeEditor draft={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
