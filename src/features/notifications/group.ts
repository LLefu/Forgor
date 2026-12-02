import type { HistoryEntry, NotificationTarget } from "@/app/notifications";

/** What a source plugin has, to read a notification's target (an older one may name a panel that is a page now). */
export interface TargetHost {
  hasPanel(name: string): boolean;
  hasPage(name: string): boolean;
}

/**
 * Where clicking it goes. Up to 1.4 Jira and Bitbucket sent tickets and PRs
 * to a panel (`{ page: "overview", panel: "issue", panelParam }`); those are
 * pages now, so a panel the plugin no longer has but has a page by that name
 * opens that page instead (the overview it named is left out).
 */
export function resolveTarget(t: NotificationTarget | undefined, host: TargetHost): NotificationTarget | null {
  if (!t) return null;
  if (t.panel && !host.hasPanel(t.panel) && host.hasPage(t.panel)) return { page: t.panel, ...(t.panelParam ? { pageParam: t.panelParam } : {}) };
  if (!t.page && !(t.panel && t.panelParam)) return null;
  return t;
}

/** Notifications about the same thing (one ticket, one PR), shown as one row. */
export interface NotificationRow {
  /** Newest first. */
  entries: HistoryEntry[];
  target: NotificationTarget | null;
  unread: number;
}

export interface NotificationGroup {
  source: string;
  rows: NotificationRow[];
  unread: number;
  /** Its newest notification (groups are sorted by it). */
  at: string;
}

const targetKey = (t: NotificationTarget) => JSON.stringify([t.page ?? "", t.pageParam ?? "", t.panel ?? "", t.panelParam ?? ""]);

/**
 * Rows for a list of entries (newest first). With `merge`, entries that open
 * the same thing become one row (three comments on one ticket); entries
 * without a target never merge.
 */
export function toRows(entries: HistoryEntry[], host: (source: string) => TargetHost, merge: boolean): NotificationRow[] {
  const rows: NotificationRow[] = [];
  const byKey = new Map<string, NotificationRow>();
  for (const e of entries) {
    const target = resolveTarget(e.open, host(e.source));
    const key = merge && target ? `${e.source}\n${targetKey(target)}` : null;
    const row = key ? byKey.get(key) : undefined;
    if (row) {
      row.entries.push(e);
      if (!e.read) row.unread++;
      continue;
    }
    const fresh = { entries: [e], target, unread: e.read ? 0 : 1 };
    rows.push(fresh);
    if (key) byKey.set(key, fresh);
  }
  return rows;
}

/** Grouped by source, the group with the newest notification first; repeats merged. */
export function groupBySource(entries: HistoryEntry[], host: (source: string) => TargetHost): NotificationGroup[] {
  const bySource = new Map<string, HistoryEntry[]>();
  for (const e of entries) bySource.set(e.source, [...(bySource.get(e.source) ?? []), e]);
  return [...bySource.entries()]
    .map(([source, list]) => {
      const rows = toRows(list, host, true);
      return { source, rows, unread: rows.reduce((n, r) => n + r.unread, 0), at: list.reduce((a, e) => (e.at > a ? e.at : a), "") };
    })
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}
