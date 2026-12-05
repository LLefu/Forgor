import { useEffect, useMemo } from "react";
import { useUI } from "@/app/store";
import { onAllWindows } from "@/app/allWindows";
import { APP_SHORTCUTS, FIXED_ACTIONS, keysOf, usedBy, type Shortcut } from "@/app/shortcuts";
import { showError } from "@/components/Toasts";
import { isUsableCombo, matches, reservedReason } from "@/lib/keys";
import { useEnabledPlugins } from "@/plugins/registry";
import type { Plugin } from "@/plugins/types";

/**
 * The app's shortcuts, then each enabled plugin's (id "<plugin>:<id>", under
 * its name). A plugin's default combo that's taken already (or not allowed)
 * is dropped; the user can still give it one in Settings.
 */
export function collectShortcuts(plugins: Plugin[], overrides: Record<string, string[]>): Shortcut[] {
  const all = [...APP_SHORTCUTS];
  for (const p of plugins) {
    for (const s of p.shortcuts ?? []) {
      const id = `${p.id}:${s.id}`;
      const keys = (s.keys ?? []).filter((k) => isUsableCombo(k) && !reservedReason(k) && !usedBy(k, all, overrides, id));
      all.push({ id, label: s.label, group: p.name, keys, run: s.run });
    }
  }
  return all;
}

export function useAllShortcuts(): Shortcut[] {
  const plugins = useEnabledPlugins();
  const overrides = useUI((s) => s.settings.shortcuts);
  return useMemo(() => collectShortcuts(plugins, overrides), [plugins, overrides]);
}

/**
 * Keys a text editor uses itself (bold): while typing in one they stay its own,
 * even where it doesn't act on them (a code block), instead of e.g. hiding the sidebar.
 */
const EDITOR_KEYS = ["Mod+B"];

/** The listener's handler while it's mounted (see `runShortcutKey`). */
let handler: ((e: KeyboardEvent) => boolean) | null = null;

/**
 * Runs the shortcut this key press is, if any (true when one ran). For widgets
 * that take keys for themselves before they reach the window (the explorer's
 * tree takes ⌃Tab, ⌘A, arrows with modifiers…): they ask here first.
 */
export function runShortcutKey(e: KeyboardEvent): boolean {
  return handler?.(e) ?? false;
}

/** The one keyboard listener for every shortcut (in every window). */
export function useShortcuts() {
  const all = useAllShortcuts();
  const overrides = useUI((s) => s.settings.shortcuts);
  // Keys the user picked win over another shortcut's default with the same keys.
  const shortcuts = useMemo(() => [...all.filter((s) => overrides[s.id]), ...all.filter((s) => !overrides[s.id])], [all, overrides]);
  useEffect(() => {
    /** Runs the matching shortcut; true when the key was one (also when a dialog keeps it from running). */
    const run = (e: KeyboardEvent): boolean => {
      const target = e.target as HTMLElement;
      if (target.isContentEditable && EDITOR_KEYS.some((k) => matches(e, k))) return false;
      const inDialog = !!target.closest?.("[role=dialog]");
      const fixed = FIXED_ACTIONS.find((a) => matches(e, a.combo));
      if (fixed) {
        if (inDialog) return false;
        e.preventDefault();
        fixed.run();
        return true;
      }
      for (const s of shortcuts) {
        if (!keysOf(s, overrides).some((k) => matches(e, k))) continue;
        // In a dialog only the overview toggles (the rest would act behind it).
        if (inDialog && s.id !== "shortcuts-help") return false;
        e.preventDefault();
        Promise.resolve()
          .then(s.run)
          .catch((err) => showError(err, s.label));
        return true;
      }
      return false;
    };
    const onKey = (e: KeyboardEvent) => {
      // Handled already (the editor's own ⌘B…), or typing with an input method.
      if (e.defaultPrevented || e.isComposing) return;
      const target = e.target as HTMLElement;
      if (e.key === "Escape") {
        // Close the right-hand panel: the todo first (it sits on top of a folder), then the folder.
        if (!target.closest("input, textarea, [role=dialog], [role=menu]")) useUI.getState().closePanel();
        return;
      }
      run(e);
    };
    handler = (e) => !e.defaultPrevented && !e.isComposing && e.key !== "Escape" && run(e);
    // Every window (tabs can be in a window of their own: app/windows.tsx).
    const stop = onAllWindows("keydown", onKey);
    return () => {
      handler = null;
      stop();
    };
  }, [shortcuts, overrides]);
}
