/**
 * The work log's shape and the pure parts: checking what plugins send,
 * turning a period into instants, and grouping entries into blocks per
 * folder for the day view and the Exact context. The recorder is
 * app/workLog.ts, the table data/workLog.ts.
 */

export type WorkDetail = Record<string, string | number | boolean | null>;

export interface WorkEntry {
  id: string;
  /** Who recorded it: "forgor" (the open tab, a meeting) or a plugin's id. */
  source: string;
  /** What sort of work: "note", "page", "jira-issue", "agent", "script", "meeting"… */
  kind: string;
  title: string;
  /** What it was about, stable across entries ("note:<id>", "jira:NZP-41"); null when there's nothing to point at. */
  ref: string | null;
  /** The folder (client, project) it belongs to; null when unknown. */
  folderId: string | null;
  /** ISO. */
  start: string;
  /** ISO; for work still going on, the last time it was seen. */
  end: string;
  /** The user's own attention (true) or work that ran by itself while they did something else (false: agents, scripts). */
  attended: boolean;
  detail: WorkDetail | null;
}

/** What plugins (and the app) pass in; `source` and `id` are set by the app. */
export interface WorkInput {
  kind: string;
  title: string;
  ref?: string | null;
  folderId?: string | null;
  /** ISO or ms; default now. */
  start?: string | number;
  /** ISO or ms; default = start (a moment). */
  end?: string | number;
  attended?: boolean;
  detail?: WorkDetail | null;
}

const MAX_SPAN = 24 * 60 * 60 * 1000;

const text = (v: unknown, name: string, max: number, required: boolean): string | null => {
  if (v === undefined || v === null || v === "") {
    if (required) throw new Error(`Work log: "${name}" is required`);
    return null;
  }
  if (typeof v !== "string") throw new Error(`Work log: "${name}" must be text`);
  const t = v.replace(/\s+/g, " ").trim();
  if (required && !t) throw new Error(`Work log: "${name}" is required`);
  return t.slice(0, max) || null;
};

export function toMs(v: string | number | undefined, name: string, fallback: number): number {
  if (v === undefined) return fallback;
  const ms = typeof v === "number" ? v : Date.parse(v);
  if (!Number.isFinite(ms)) throw new Error(`Work log: "${name}" isn't a valid time`);
  return ms;
}

function cleanDetail(d: unknown): WorkDetail | null {
  if (d === undefined || d === null) return null;
  if (typeof d !== "object" || Array.isArray(d)) throw new Error('Work log: "detail" must be an object');
  const out: WorkDetail = {};
  for (const [k, v] of Object.entries(d as Record<string, unknown>).slice(0, 20)) {
    if (v === null || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) out[k.slice(0, 40)] = v as WorkDetail[string];
    else if (typeof v === "string") out[k.slice(0, 40)] = v.slice(0, 500);
    else throw new Error(`Work log: detail "${k}" must be text, a number, true/false or null`);
  }
  return Object.keys(out).length ? out : null;
}

/** Checks and tidies an entry (throws a message for the plugin's author when it's wrong). */
export function cleanWorkInput(input: WorkInput, now = Date.now()): Omit<WorkEntry, "id" | "source"> {
  if (!input || typeof input !== "object") throw new Error("Work log: pass an object");
  const start = toMs(input.start, "start", now);
  const end = toMs(input.end, "end", start);
  if (end < start) throw new Error('Work log: "end" is before "start"');
  if (end - start > MAX_SPAN) throw new Error("Work log: an entry can't be longer than 24 hours");
  if (end > now + 60_000) throw new Error("Work log: an entry can't end in the future");
  if (input.attended !== undefined && typeof input.attended !== "boolean") throw new Error('Work log: "attended" must be true or false');
  return {
    kind: text(input.kind, "kind", 40, true)!,
    title: text(input.title, "title", 200, true)!,
    ref: text(input.ref, "ref", 200, false),
    folderId: text(input.folderId, "folderId", 100, false),
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
    attended: input.attended ?? true,
    detail: cleanDetail(input.detail),
  };
}

/** A period as instants: "YYYY-MM-DD" is a local day (from its start, to its end), anything else an ISO time. */
export function periodBounds(from: string, to: string = from): { from: string; to: string } {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const start = day.test(from) ? new Date(`${from}T00:00:00`) : new Date(from);
  const end = day.test(to) ? new Date(new Date(`${to}T00:00:00`).getTime() + 24 * 60 * 60 * 1000 - 1) : new Date(to);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) throw new Error("Work log: from/to must be YYYY-MM-DD or ISO times");
  return { from: start.toISOString(), to: end.toISOString() };
}

export const minutesOf = (e: Pick<WorkEntry, "start" | "end">) => Math.max(0, (Date.parse(e.end) - Date.parse(e.start)) / 60_000);

/** One stretch of work on one folder: entries in a row with the same folder, gaps under `gapMin`. */
export interface WorkBlock {
  folderId: string | null;
  start: string;
  end: string;
  /** Attended minutes in it (gaps don't count). */
  minutes: number;
  /** What was worked on, most time first. */
  subjects: { key: string; title: string; kind: string; ref: string | null; minutes: number }[];
}

/**
 * Attended entries as blocks per folder, in time order: entries in a row with the same folder and gaps under
 * `gapMin`. Time without a folder is never put in a folder's block, however short (a Slack glance between two
 * stretches on one client is a block of its own): only what's known to belong to a folder counts for it.
 */
export function workBlocks(entries: WorkEntry[], { gapMin = 5 } = {}): WorkBlock[] {
  const list = entries.filter((e) => e.attended).sort((a, b) => a.start.localeCompare(b.start));
  const blocks: (WorkBlock & { entries: WorkEntry[] })[] = [];
  for (const e of list) {
    const last = blocks[blocks.length - 1];
    const gap = last ? (Date.parse(e.start) - Date.parse(last.end)) / 60_000 : Infinity;
    if (last && gap <= gapMin && last.folderId === e.folderId) {
      last.entries.push(e);
      if (e.end > last.end) last.end = e.end;
    } else blocks.push({ folderId: e.folderId, start: e.start, end: e.end, minutes: 0, subjects: [], entries: [e] });
  }
  return blocks.map(({ entries: es, ...b }) => {
    const subjects = new Map<string, WorkBlock["subjects"][number]>();
    for (const e of es) {
      const key = `${e.source}|${e.kind}|${e.ref ?? e.title}`;
      const s = subjects.get(key) ?? { key, title: e.title, kind: e.kind, ref: e.ref, minutes: 0 };
      s.minutes += minutesOf(e);
      s.title = e.title; // the latest title (a ticket's summary arrives after its key)
      subjects.set(key, s);
    }
    const list = [...subjects.values()].sort((a, b) => b.minutes - a.minutes);
    return { ...b, minutes: list.reduce((n, s) => n + s.minutes, 0), subjects: list };
  });
}

/** Attended minutes per folder (null = none), most first. */
export function minutesPerFolder(entries: WorkEntry[]): { folderId: string | null; minutes: number }[] {
  const per = new Map<string | null, number>();
  for (const e of entries) if (e.attended) per.set(e.folderId, (per.get(e.folderId) ?? 0) + minutesOf(e));
  return [...per].map(([folderId, minutes]) => ({ folderId, minutes })).sort((a, b) => b.minutes - a.minutes);
}

/** "1h 05m", "25m", "<1m". */
export interface WorkTotal {
  key: string;
  source: string;
  kind: string;
  title: string;
  ref: string | null;
  /** The folder of its latest entry. */
  folderId: string | null;
  minutes: number;
  /** How many separate stretches (an agent's runs, visits). */
  count: number;
  /** ISO end of its latest entry. */
  last: string;
}

/**
 * Time per thing worked on (one line each, however often you went back to it),
 * most first: the user's own time (`attended`) or what ran by itself. Things
 * are told apart by source, kind and ref (else the title, for an agent's runs).
 */
export function totalsBySubject(entries: WorkEntry[], attended: boolean): WorkTotal[] {
  const per = new Map<string, WorkTotal>();
  for (const e of entries) {
    if (e.attended !== attended) continue;
    const key = `${e.source}|${e.kind}|${e.ref ?? e.title}`;
    const t = per.get(key) ?? { key, source: e.source, kind: e.kind, title: e.title, ref: e.ref, folderId: e.folderId, minutes: 0, count: 0, last: e.end };
    t.minutes += minutesOf(e);
    t.count++;
    if (e.end >= t.last) {
      t.last = e.end;
      t.title = e.title;
      t.folderId = e.folderId;
    }
    per.set(key, t);
  }
  return [...per.values()].sort((a, b) => b.minutes - a.minutes || a.title.localeCompare(b.title));
}

export function formatMinutes(min: number): string {
  const m = Math.round(min);
  if (m < 1) return "<1m";
  const h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`;
}

/**
 * The folder a project name (a repository, "lucanet-website") most likely
 * belongs to: the folder whose own name is in it, the longest such name
 * winning (so "Acme Shop" beats "Acme"). Names under 3 letters never match.
 * Only for T3 Code projects and Meet calls (the user's choice: those are
 * named after the client); everything else gets a folder only when it's certain.
 */
export function folderForName<F extends { id: string; path: string }>(name: string, folders: F[]): F | null {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const target = norm(name);
  if (!target) return null;
  let best: F | null = null;
  let bestLen = 0;
  for (const f of folders) {
    const own = norm(f.path.split("/").pop() ?? "");
    if (own.length >= 3 && target.includes(own) && own.length > bestLen) {
      best = f;
      bestLen = own.length;
    }
  }
  return best;
}

/** The folder whose linked project path is `path` or contains it (a path inside the project), from `links` (folder id → paths). */
export function folderForPath(path: string, links: Record<string, string[]>): string | null {
  const norm = (p: string) => p.replace(/[\\/]+$/, "");
  const target = norm(path);
  if (!target) return null;
  let best: { id: string; len: number } | null = null;
  for (const [id, paths] of Object.entries(links)) {
    for (const raw of Array.isArray(paths) ? paths : []) {
      const p = norm(String(raw));
      if (p && (target === p || target.startsWith(`${p}/`) || target.startsWith(`${p}\\`)) && (!best || p.length > best.len)) best = { id, len: p.length };
    }
  }
  return best?.id ?? null;
}
