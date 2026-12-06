import { ctx } from "./context";
import type { SqlValue } from "@/platform/types";
import { listMeetings } from "./meetings";
import { newId } from "@/lib/utils";
import type { WorkDetail, WorkEntry } from "@/lib/workLog";

/**
 * The work log's table (`work_log`, schema v12). Writes don't call
 * emitChange: the recorder writes every few seconds and that would refresh
 * every query in the app. app/workLog.ts refreshes the ["work-log"] queries.
 * Recorded meetings are read from their own table (their folder can change
 * after the recording), so they're never written here.
 */

interface Row {
  id: string;
  source: string;
  kind: string;
  title: string;
  ref: string | null;
  folder_id: string | null;
  started_at: string;
  ended_at: string;
  attended: number;
  detail: string | null;
}

function parseDetail(json: string | null): WorkDetail | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as WorkDetail;
  } catch {
    return null;
  }
}

const toEntry = (r: Row): WorkEntry => ({
  id: r.id,
  source: r.source,
  kind: r.kind,
  title: r.title,
  ref: r.ref,
  folderId: r.folder_id,
  start: r.started_at,
  end: r.ended_at,
  attended: !!r.attended,
  detail: parseDetail(r.detail),
});

export async function insertWork(e: Omit<WorkEntry, "id"> & { id?: string }): Promise<string> {
  const id = e.id ?? newId();
  await ctx().sql.execute(
    `INSERT INTO work_log (id, source, kind, title, ref, folder_id, started_at, ended_at, attended, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, e.source, e.kind, e.title, e.ref, e.folderId, e.start, e.end, e.attended ? 1 : 0, e.detail ? JSON.stringify(e.detail) : null],
  );
  return id;
}

/** A row of the same work started before (same source, ref and start): `beginWork` continues it after a reload. */
export async function findWork(source: string, ref: string, start: string): Promise<string | null> {
  const rows = await ctx().sql.select<{ id: string }>(`SELECT id FROM work_log WHERE source = ? AND ref = ? AND started_at = ? LIMIT 1`, [source, ref, start]);
  return rows[0]?.id ?? null;
}

export async function updateWork(id: string, patch: Partial<Pick<WorkEntry, "title" | "ref" | "folderId" | "end" | "detail">>): Promise<void> {
  const cols: string[] = [];
  const args: SqlValue[] = [];
  const add = (col: string, v: SqlValue) => {
    cols.push(`${col} = ?`);
    args.push(v);
  };
  if (patch.title !== undefined) add("title", patch.title);
  if (patch.ref !== undefined) add("ref", patch.ref);
  if (patch.folderId !== undefined) add("folder_id", patch.folderId);
  if (patch.end !== undefined) add("ended_at", patch.end);
  if (patch.detail !== undefined) add("detail", patch.detail ? JSON.stringify(patch.detail) : null);
  if (!cols.length) return;
  await ctx().sql.execute(`UPDATE work_log SET ${cols.join(", ")} WHERE id = ?`, [...args, id]);
}

/** Entries that overlap [from, to] (ISO), meetings included, in time order. */
export async function listWork(from: string, to: string): Promise<WorkEntry[]> {
  const [rows, meetings] = await Promise.all([
    ctx().sql.select<Row>(`SELECT * FROM work_log WHERE started_at <= ? AND ended_at >= ? ORDER BY started_at`, [to, from]),
    listMeetings().catch(() => []),
  ]);
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  const meetingEntries: WorkEntry[] = meetings
    .map((m) => {
      const start = Date.parse(m.startedAt);
      return {
        id: `meeting:${m.id}`,
        source: "forgor",
        kind: "meeting",
        title: m.note?.title ?? "Recording",
        ref: m.noteId ? `note:${m.noteId}` : `meeting:${m.id}`,
        folderId: m.folderId,
        start: new Date(start).toISOString(),
        end: new Date(start + m.durationSec * 1000).toISOString(),
        attended: true,
        detail: null,
      };
    })
    .filter((m) => Date.parse(m.start) <= toMs && Date.parse(m.end) >= fromMs);
  return [...rows.map(toEntry), ...meetingEntries].sort((a, b) => a.start.localeCompare(b.start));
}

/** Forgets entries that ended before `before` (ISO). */
export async function pruneWork(before: string): Promise<void> {
  await ctx().sql.execute(`DELETE FROM work_log WHERE ended_at < ?`, [before]);
}
