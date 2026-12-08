import { create } from "zustand";

/**
 * Folded sections that stay folded (2.1.1): a page's groups, sprints,
 * subtasks… keep how the user left them when the tab is shown again, also
 * after a restart. Per `scope` (a kind of section: "overview-group",
 * "jira-sprint"…) a map of key → folded, holding only what differs from the
 * section's default, newest last (`LIMIT` per scope).
 */

const STORE = "forgor.folds";
const LIMIT = 300;

type Folds = Record<string, Record<string, boolean>>;

function load(): Folds {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "null") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Folds) : {};
  } catch {
    return {};
  }
}

export const useFolds = create<{ folds: Folds; set: (scope: string, key: string, folded: boolean, byDefault: boolean) => void }>((set) => ({
  folds: load(),
  set: (scope, key, folded, byDefault) =>
    set((s) => {
      const own = { ...(s.folds[scope] ?? {}) };
      delete own[key];
      if (folded !== byDefault) own[key] = folded;
      const keys = Object.keys(own);
      for (const k of keys.slice(0, Math.max(0, keys.length - LIMIT))) delete own[k];
      const folds = { ...s.folds, [scope]: own };
      try {
        localStorage.setItem(STORE, JSON.stringify(folds));
      } catch {
        // Not kept (private window): folding still works until a reload.
      }
      return { folds };
    }),
}));

/** Whether a section is folded, and how to change it (`toggle()` flips it). */
export function useFold(scope: string, key: string, byDefault = false): [boolean, (folded?: boolean) => void] {
  const stored = useFolds((s) => s.folds[scope]?.[key]);
  const folded = stored ?? byDefault;
  return [folded, (next = !folded) => useFolds.getState().set(scope, key, next, byDefault)];
}

/** The same outside a hook (for lists that fold many keys at once). */
export function isFolded(scope: string, key: string, byDefault = false): boolean {
  return useFolds.getState().folds[scope]?.[key] ?? byDefault;
}
