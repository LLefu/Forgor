import { create } from "zustand";
import type { Group } from "./work";

/** What the Overview shows: kept in localStorage, shared so a shortcut can open it on the work log. */
export interface OverviewView {
  client: string | null;
  group: Group;
  /** Only these sources; empty = all. */
  sources: string[];
  showDone: boolean;
  /** Everything, only what waits on the user, or the work log (since 1.10 here instead of a page of its own). */
  mode: "all" | "waiting" | "worklog";
}

const STORE = "forgor.overview.v2";
const DEFAULT_VIEW: OverviewView = { client: null, group: "client", sources: [], showDone: false, mode: "all" };
const MODES = ["all", "waiting", "worklog"];

function loadView(): OverviewView {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "null") as Partial<OverviewView> | null;
    const view = { ...DEFAULT_VIEW, ...(v && typeof v === "object" ? v : {}) };
    return {
      ...view,
      mode: MODES.includes(view.mode) ? view.mode : "all",
      sources: Array.isArray(view.sources) ? view.sources.filter((x) => typeof x === "string") : [],
    };
  } catch {
    return DEFAULT_VIEW;
  }
}

export const useOverviewView = create<{ view: OverviewView; set: (patch: Partial<OverviewView>) => void }>((set) => ({
  view: loadView(),
  set: (patch) =>
    set((s) => {
      const view = { ...s.view, ...patch };
      try {
        localStorage.setItem(STORE, JSON.stringify(view));
      } catch {
        // Not kept (private window): the page still works.
      }
      return { view };
    }),
}));
