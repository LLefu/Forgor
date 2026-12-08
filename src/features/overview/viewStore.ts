import { create } from "zustand";
import type { Column, ColumnSort, Group } from "./work";

/** What the Overview shows: kept in localStorage, shared so a shortcut can open it on the work log. */
export interface OverviewView {
  client: string | null;
  group: Group;
  /** Only these sources; empty = all. */
  sources: string[];
  showDone: boolean;
  /** Everything, only what waits on the user, or the work log (since 2.0 here instead of a page of its own). */
  mode: "all" | "waiting" | "worklog";
  /** "due" (the default order) or "plugin:<id>": a plugin's own priority (`overviewPriority`), offered only while one is on. */
  sort: string;
  /** A column picked in the label row (2.1.1): sorts within the groups, over `sort`; null = the default order. */
  column: ColumnSort | null;
}

const STORE = "forgor.overview.v2";
const DEFAULT_VIEW: OverviewView = { client: null, group: "client", sources: [], showDone: false, mode: "all", sort: "due", column: null };
const COLUMNS: Column[] = ["key", "title", "rank", "client", "status", "estimate", "due"];
const MODES = ["all", "waiting", "worklog"];

function loadView(): OverviewView {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "null") as Partial<OverviewView> | null;
    const view = { ...DEFAULT_VIEW, ...(v && typeof v === "object" ? v : {}) };
    return {
      ...view,
      mode: MODES.includes(view.mode) ? view.mode : "all",
      sort: typeof view.sort === "string" ? view.sort : "due",
      column: view.column && COLUMNS.includes(view.column.by) ? { by: view.column.by, desc: view.column.desc === true } : null,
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
