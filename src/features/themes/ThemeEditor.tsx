import { useLayoutEffect, useMemo, useState } from "react";
import { Copy, Moon, RotateCcw, Sun, Trash2, Wand2 } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ColorFields } from "@/components/ColorPicker";
import { confirmDialog } from "@/components/ConfirmDialog";
import { showError } from "@/components/Toasts";
import { useUI } from "@/app/store";
import { readThemeColors } from "@/app/themeColors";
import { AUTO_TOKENS } from "@/lib/builtinThemes";
import { isHex, luminance } from "@/lib/colors";
import { cn } from "@/lib/utils";
import type { CustomTheme } from "@/data/types";
import { THEME_TOKENS, customKey, presetTokens, type Appearance, type ThemeToken } from "@/plugins/themes";
import { entryTokens, tokensAsHex, type ThemeEntry } from "./catalog";
import { EditablePreview, TOKEN_GROUPS, TOKEN_LABELS } from "./ThemePreview";
import { Segmented } from "./Segmented";

type Mode = "light" | "dark";
type Colors = Partial<Record<ThemeToken, string>>;

export interface Draft {
  /** Set when editing an existing custom theme. */
  id?: string;
  name: string;
  appearance: Appearance;
  light: Colors;
  dark: Colors;
}

/**
 * A draft that starts from a theme: its colors as hex for both modes. Tokens
 * that follow others (accent from primary…) stay automatic unless the theme
 * sets them itself.
 */
export function draftFrom(entry: ThemeEntry, accentId: string, name: string, id?: string): Draft {
  const mode = (m: Mode): Colors => {
    const own = entry.kind === "forgor" ? {} : presetTokens({ key: entry.key, name: entry.name, light: entry.light, dark: entry.dark }, m);
    const hex = tokensAsHex(entryTokens(entry, m, accentId), m);
    const out: Colors = {};
    for (const t of THEME_TOKENS) if (hex[t] && (!AUTO_TOKENS.includes(t) || own[t] !== undefined)) out[t] = hex[t];
    return out;
  };
  return { id, name, appearance: entry.appearance, light: mode("light"), dark: mode("dark") };
}

/** Text tokens and the surface they sit on, for the contrast hint. */
const ON: Partial<Record<ThemeToken, ThemeToken>> = {
  foreground: "background",
  "muted-foreground": "background",
  "accent-foreground": "accent",
  "primary-foreground": "primary",
  destructive: "background",
  success: "background",
  warning: "background",
  p1: "background",
  p2: "background",
  p3: "background",
  p4: "background",
};

function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export function ThemeEditor({ draft: initial, onClose }: { draft: Draft; onClose: () => void }) {
  const [draft, setDraft] = useState(initial);
  const [mode, setMode] = useState<Mode>(initial.appearance === "dark" ? "dark" : "light");
  const [token, setToken] = useState<ThemeToken>("background");
  const accentId = useUI((s) => s.settings.accent);
  // A state, not a ref: the dialog's portal attaches it after the first layout pass.
  const [previewEl, setPreviewEl] = useState<HTMLDivElement | null>(null);
  const [resolved, setResolved] = useState<Colors>({});

  const tokens = useMemo(() => entryTokens({ key: "draft", name: draft.name, light: draft.light, dark: draft.dark }, mode, accentId), [draft, mode, accentId]);
  // What the preview actually shows, as hex (automatic tokens too).
  useLayoutEffect(() => {
    if (previewEl) setResolved(readThemeColors(THEME_TOKENS, previewEl));
  }, [tokens, previewEl]);

  const colors = draft[mode];
  const value = colors[token] ?? resolved[token] ?? "#000000";
  const auto = AUTO_TOKENS.includes(token);
  const isAuto = auto && colors[token] === undefined;
  const on = ON[token];
  const ratio = on && isHex(value) && resolved[on] ? contrast(value, resolved[on]!) : null;
  const modes: Mode[] = draft.appearance === "both" ? ["light", "dark"] : [draft.appearance];

  const setColor = (t: ThemeToken, hex: string | undefined) =>
    setDraft((d) => {
      const next = { ...d[mode] };
      if (hex === undefined) delete next[t];
      else next[t] = hex;
      return { ...d, [mode]: next };
    });

  const setAppearance = (a: Appearance) => {
    setDraft((d) => ({ ...d, appearance: a }));
    if (a !== "both") setMode(a);
  };

  const toTheme = (): CustomTheme => ({
    id: draft.id ?? crypto.randomUUID().slice(0, 8),
    name: draft.name.trim() || "My theme",
    ...(modes.includes("light") ? { light: { ...draft.light } } : {}),
    ...(modes.includes("dark") ? { dark: { ...draft.dark } } : {}),
  });

  const save = async () => {
    const theme = toTheme();
    const { settings, updateSetting } = useUI.getState();
    const list = settings.customThemes.some((t) => t.id === theme.id)
      ? settings.customThemes.map((t) => (t.id === theme.id ? theme : t))
      : [...settings.customThemes, theme];
    await updateSetting("customThemes", list);
    await updateSetting("themePreset", customKey(theme.id));
    onClose();
  };

  const remove = async () => {
    if (!draft.id) return;
    const ok = await confirmDialog({ title: `Delete "${draft.name}"?`, message: "The theme is gone for good.", confirmLabel: "Delete", destructive: true });
    if (!ok) return;
    const { settings, updateSetting } = useUI.getState();
    if (settings.themePreset === customKey(draft.id)) await updateSetting("themePreset", null);
    await updateSetting("customThemes", settings.customThemes.filter((t) => t.id !== draft.id));
    onClose();
  };

  /** The theme in a plugin's `themes` format, so it can be shared as a plugin. */
  const copyJson = async () => {
    const t = toTheme();
    const slug = t.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "theme";
    try {
      await navigator.clipboard.writeText(JSON.stringify({ id: slug, name: t.name, light: t.light, dark: t.dark }, null, 2));
    } catch (e) {
      showError(e, "Couldn't copy the theme");
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title={draft.id ? "Edit theme" : "New theme"} className="top-[4%] max-h-[92vh] w-[960px] overflow-y-auto" data-testid="theme-editor">
        <div className="grid grid-cols-[1fr_280px] gap-5">
          <div className="min-w-0 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <Segmented<Mode>
                label="Editing"
                value={mode}
                onChange={setMode}
                options={[
                  { value: "light", label: "Light", icon: <Sun />, disabled: !modes.includes("light") },
                  { value: "dark", label: "Dark", icon: <Moon />, disabled: !modes.includes("dark") },
                ]}
                testId="theme-editor-mode"
              />
              <Segmented<Appearance>
                label="Comes in"
                value={draft.appearance}
                onChange={setAppearance}
                options={[
                  { value: "both", label: "Light & dark" },
                  { value: "light", label: "Light only" },
                  { value: "dark", label: "Dark only" },
                ]}
                testId="theme-editor-appearance"
              />
            </div>
            <EditablePreview ref={setPreviewEl} tokens={tokens} mode={mode} selected={token} onPick={setToken} />
            <p className="text-xs text-muted-foreground">Click any part of the preview to change its color, or pick one below.</p>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5" role="listbox" aria-label="Colors">
              {TOKEN_GROUPS.map((g) => (
                <div key={g.label}>
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{g.label}</div>
                  <div className="flex flex-wrap gap-1">
                    {g.tokens.map((t) => (
                      <button
                        key={t}
                        role="option"
                        aria-selected={t === token}
                        onClick={() => setToken(t)}
                        className={cn(
                          "flex items-center gap-1.5 rounded-sm border px-1.5 py-1 text-[11px]",
                          t === token ? "border-primary bg-accent text-accent-foreground" : "hover:bg-muted",
                        )}
                        data-testid={`theme-token-${t}`}
                      >
                        <span className="size-3 rounded-full border border-black/10" style={{ background: colors[t] ?? resolved[t] }} />
                        {TOKEN_LABELS[t]}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">Name</span>
              <Input value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} placeholder="My theme" data-testid="theme-editor-name" autoFocus />
            </label>

            <div className="space-y-3 rounded border p-3" data-testid="theme-editor-color">
              <div className="flex items-center gap-2">
                <span className="size-5 shrink-0 rounded-full border" style={{ background: value }} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{TOKEN_LABELS[token]}</div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    {mode} · {isAuto ? "automatic" : value}
                  </div>
                </div>
                {auto && !isAuto && (
                  <Button variant="ghost" size="icon-sm" title="Back to automatic" aria-label="Back to automatic" onClick={() => setColor(token, undefined)}>
                    <RotateCcw />
                  </Button>
                )}
              </div>
              {isAuto && (
                <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                  <Wand2 className="mt-px size-3 shrink-0" />
                  Follows the highlight color. Pick a color to set it yourself.
                </p>
              )}
              <ColorFields key={`${mode}:${token}`} value={value} onChange={(hex) => setColor(token, hex)} layout="compact" />
              {ratio !== null && (
                <p className={cn("text-[11px]", ratio < 3 ? "text-warning" : "text-muted-foreground")} data-testid="theme-editor-contrast">
                  Contrast on {TOKEN_LABELS[on!].toLowerCase()}: {ratio.toFixed(1)}:1{ratio >= 4.5 ? " · easy to read" : ratio >= 3 ? " · fine for large text" : " · hard to read"}
                </p>
              )}
            </div>

            <div className="mt-auto flex flex-wrap gap-1.5">
              <Button variant="ghost" size="sm" onClick={() => void copyJson()} title="Copy in a plugin's `themes` format">
                <Copy /> Copy as plugin theme
              </Button>
              {draft.id && (
                <Button variant="ghost" size="sm" className="text-destructive" onClick={() => void remove()} data-testid="theme-editor-delete">
                  <Trash2 /> Delete
                </Button>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={() => void save()} data-testid="theme-editor-save">
                Save theme
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
