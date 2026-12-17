import { create } from "zustand";
import { findWork, insertWork, listWork, pruneWork, updateWork } from "@/data/workLog";
import { cleanWorkInput, periodBounds, type WorkDetail, type WorkEntry, type WorkInput } from "@/lib/workLog";
import { presence } from "@/platform/presence";
import { noteAppFocus } from "./appFocus";
import { queryClient } from "./queries";

/**
 * The work log (2.0): what the user worked on and when, kept on this
 * computer (table `work_log`, data/workLog.ts). Not tied to one feature: the
 * Exact plugin hands it to Claude for hours, plugins read it and add to it
 * (`api.workLog`).
 *
 * - Attention: the tab in front (`setFocusSubject`, from
 *   features/workLog/FocusProbe.tsx: a note, a page, a plugin page and what
 *   its `useWorkSubject` says it's about) is logged while a Forgor window is
 *   focused and the user isn't idle (`IDLE_AFTER` without input anywhere on
 *   the computer: platform/presence.ts). Visits under `MIN_VISIT` aren't kept;
 *   coming back to the same thing within `JOIN_GAP` continues its entry.
 * - Work that runs by itself (agents, scripts): `beginWork` / `recordWork`
 *   with `attended: false`.
 * Runs in the main window only (`startWorkLog`, Shell).
 */

const TICK = 15_000;
/** Seconds without any input on the computer before the user counts as away. */
export const IDLE_AFTER = 10 * 60;
const MIN_VISIT = 10_000;
const JOIN_GAP = 2 * 60_000;
/** No tick for this long: the computer was asleep (timers don't run then). */
const SLEPT_AFTER = 60_000;
/** Entries are kept this long. */
const KEEP_DAYS = 400;

/** What the tab in front is about (FocusProbe sets it). */
export interface WorkSubject {
  source: string;
  kind: string;
  title: string;
  ref?: string | null;
  folderId?: string | null;
  detail?: WorkDetail | null;
}

/** The subject being logged right now (null: away, another app in front, nothing open). */
export const useWorkNow = create<{ subject: WorkSubject | null; since: number | null }>(() => ({ subject: null, since: null }));

interface Visit {
  key: string;
  subject: WorkSubject;
  start: number;
  end: number;
  id: string | null;
  savedTitle: string | null;
}

let subject: WorkSubject | null = null;
let current: Visit | null = null;
let lastClosed: Visit | null = null;
let running = false;
let chain: Promise<void> = Promise.resolve();

const keyOf = (s: WorkSubject) => `${s.source}|${s.kind}|${s.ref ?? s.title}|${s.folderId ?? ""}`;

/** Every write goes through here, one after another. */
function inTurn(fn: () => Promise<void>): Promise<void> {
  chain = chain.then(fn).catch((e) => console.warn("Work log:", e));
  return chain;
}

let refreshTimer: ReturnType<typeof setTimeout> | null = null;
/** Refreshes open work-log views (at most every few seconds). */
function changed() {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    void queryClient.invalidateQueries({ queryKey: ["work-log"] });
  }, 2000);
}

async function save(v: Visit) {
  const end = new Date(v.end).toISOString();
  if (v.id) {
    await updateWork(v.id, { end, ...(v.subject.title !== v.savedTitle ? { title: v.subject.title, detail: v.subject.detail ?? null } : {}) });
    v.savedTitle = v.subject.title;
    changed();
  } else if (v.end - v.start >= MIN_VISIT) {
    const s = v.subject;
    v.id = await insertWork({
      source: s.source,
      kind: s.kind,
      title: s.title,
      ref: s.ref ?? null,
      folderId: s.folderId ?? null,
      start: new Date(v.start).toISOString(),
      end,
      attended: true,
      detail: s.detail ?? null,
    });
    v.savedTitle = s.title;
    changed();
  }
}

async function tick() {
  if (!running) return;
  const p = await presence().catch(() => ({ idleSec: null, focused: document.hasFocus() }));
  noteAppFocus(p.focused); // remote lists pause their timed refreshes while no Forgor window is focused (app/appFocus.ts)
  const now = Date.now();
  const idle = p.idleSec ?? 0;
  const away = idle >= IDLE_AFTER;
  const key = subject && p.focused && !away ? keyOf(subject) : null;

  // The computer slept (no ticks for a while): the visit ended at the last tick, not across the night.
  if (current && now - current.end > SLEPT_AFTER) {
    await save(current);
    current = null;
  }

  if (current && current.key === key) {
    current.subject = subject!; // same thing, maybe a newer title
    current.end = now;
    await save(current);
  } else {
    if (current) {
      // Away: it ended with the last input, not now.
      current.end = Math.max(current.start, away ? now - idle * 1000 : now);
      await save(current);
      // A dropped glance doesn't count: coming back from it continues the entry before it.
      if (current.id) lastClosed = current;
    }
    current = null;
    if (key && subject) {
      const back = lastClosed && lastClosed.key === key && lastClosed.id && now - lastClosed.end < JOIN_GAP ? lastClosed : null;
      current = back ? { ...back, subject, end: now } : { key, subject, start: now, end: now, id: null, savedTitle: null };
    }
  }
  const now2 = useWorkNow.getState();
  const since = current?.start ?? null;
  if (now2.subject !== (current?.subject ?? null) || now2.since !== since) useWorkNow.setState({ subject: current?.subject ?? null, since });
  await heartbeat(now);
}

/** The tab in front changed (or what it's about did). */
export function setFocusSubject(next: WorkSubject | null) {
  if (next && subject && keyOf(next) === keyOf(subject) && next.title === subject.title) return;
  subject = next;
  if (running) void inTurn(tick);
}

// ---------------------------------------------------------------- work that runs by itself

interface Open {
  id: Promise<string | null>;
  ended: boolean;
}
const open = new Set<Open>();
let lastBeat = 0;

/** Moves the end of every open `beginWork` entry to now, every minute (so a quit loses at most a minute). */
async function heartbeat(now: number) {
  if (now - lastBeat < 60_000 || !open.size) return;
  lastBeat = now;
  const end = new Date(now).toISOString();
  for (const o of open) {
    const id = await o.id;
    if (id && !o.ended) await updateWork(id, { end });
  }
  changed();
}

export interface WorkHandle {
  /** Change what it's about while it goes on. */
  update(patch: Partial<Pick<WorkInput, "title" | "ref" | "folderId" | "detail">>): void;
  /** It's over (at `at`, default now). */
  end(at?: string | number): void;
}

/** Starts an entry for work that goes on (an agent run, a script): its end follows until `end()`. */
export function beginWork(source: string, input: WorkInput): WorkHandle {
  const entry = cleanWorkInput({ ...input, end: undefined });
  const o: Open = { id: Promise.resolve(null), ended: false };
  o.id = new Promise((resolve) => {
    void inTurn(async () => {
      try {
        // The same work begun again (the page reloaded while an agent kept running) continues its row.
        const before = entry.ref ? await findWork(source, entry.ref, entry.start) : null;
        if (before) await updateWork(before, { title: entry.title, folderId: entry.folderId, detail: entry.detail });
        resolve(before ?? (await insertWork({ ...entry, source })));
        changed();
      } catch (e) {
        resolve(null);
        throw e;
      }
    });
  });
  open.add(o);
  return {
    update(patch) {
      if (o.ended) return;
      const next = cleanWorkInput({ kind: entry.kind, title: patch.title ?? entry.title, ref: patch.ref, folderId: patch.folderId, detail: patch.detail });
      void inTurn(async () => {
        const id = await o.id;
        if (!id) return;
        await updateWork(id, {
          title: next.title,
          ...(patch.ref !== undefined ? { ref: next.ref } : {}),
          ...(patch.folderId !== undefined ? { folderId: next.folderId } : {}),
          ...(patch.detail !== undefined ? { detail: next.detail } : {}),
        });
        changed();
      });
    },
    end(at) {
      if (o.ended) return;
      o.ended = true;
      open.delete(o);
      const startMs = Date.parse(entry.start);
      const endMs = Math.max(startMs, Math.min(Date.now(), at === undefined ? Date.now() : typeof at === "number" ? at : Date.parse(at) || Date.now()));
      void inTurn(async () => {
        const id = await o.id;
        if (!id) return;
        await updateWork(id, { end: new Date(endMs).toISOString() });
        changed();
      });
    },
  };
}

/** Adds a finished entry (or a moment, without `end`). */
export async function recordWork(source: string, input: WorkInput): Promise<string> {
  const entry = cleanWorkInput(input);
  let id = "";
  await inTurn(async () => {
    id = await insertWork({ ...entry, source });
    changed();
  });
  if (!id) throw new Error("Work log: couldn't save the entry");
  return id;
}

/** Entries in a period: "YYYY-MM-DD" (local days, both included) or ISO times. */
export async function listWorkLog(from: string, to: string = from): Promise<WorkEntry[]> {
  const b = periodBounds(from, to);
  return listWork(b.from, b.to);
}

/** Starts the recorder (main window); returns how to stop. */
export function startWorkLog(): () => void {
  running = true;
  const timer = setInterval(() => void inTurn(tick), TICK);
  // A focus change shows at once (the page loses focus to a child webview too: then Rust still says focused).
  const onFocus = () => void inTurn(tick);
  window.addEventListener("focus", onFocus);
  window.addEventListener("blur", onFocus);
  void inTurn(tick);
  void pruneWork(new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString()).catch((e) => console.warn("Work log: couldn't forget old entries", e));
  return () => {
    running = false;
    clearInterval(timer);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("blur", onFocus);
    void inTurn(async () => {
      if (current) {
        current.end = Date.now();
        await save(current);
      }
      current = null;
      lastClosed = null;
      useWorkNow.setState({ subject: null, since: null });
    });
  };
}

/** Resolves once every write asked for so far is done (tests). */
export const workLogSettled = () => chain;
