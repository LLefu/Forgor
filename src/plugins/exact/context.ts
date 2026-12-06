import { listFolders, listNotes } from "@/data/notes";
import { listTodos } from "@/data/todos";
import { listMeetings } from "@/data/meetings";
import { addDaysStr, toDateStr } from "@/lib/dates";
import type { Folder } from "@/data/types";
import { codeAgents } from "@/platform/codeView";
import { listItems } from "../items";
import { listWorkLog } from "@/app/workLog";
import { formatMinutes, minutesOf, minutesPerFolder, workBlocks, type WorkEntry } from "@/lib/workLog";

/**
 * What Forgor knows about a period, as markdown for Claude (saved as
 * forgor/context.md next to the skill): recorded meetings with their real
 * length, completed todos, edited notes, finished Jira tickets and pull
 * requests, T3 Code agents, and which folder belongs to which board or repo
 * (the extra sources). Facts with times only; Claude does the rest.
 */

/** Monday–Friday of the week `date` is in. */
export function workWeek(date: string): { from: string; to: string } {
  const d = new Date(`${date}T12:00:00`);
  const monday = addDaysStr(date, -((d.getDay() + 6) % 7));
  return { from: monday, to: addDaysStr(monday, 4) };
}

/** ISO week number ("2026-W49"). */
export function isoWeek(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  const thursday = new Date(d);
  thursday.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 3);
  const firstThursday = new Date(thursday.getFullYear(), 0, 4);
  const week = 1 + Math.round(((thursday.getTime() - firstThursday.getTime()) / 86400000 - 3 + ((firstThursday.getDay() + 6) % 7)) / 7);
  return `${thursday.getFullYear()}-W${String(week).padStart(2, "0")}`;
}

const inRange = (iso: string | null | undefined, from: string, to: string) => {
  if (!iso) return false;
  const day = toDateStr(new Date(iso));
  return day >= from && day <= to;
};

const time = (iso: string) => {
  const d = new Date(iso);
  return `${toDateStr(d)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const ROLE = { assignee: "assigned to me", reviewer: "I review", author: "mine" } as const;

const clean = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200);

function folderName(folders: Map<string, Folder>, id: string | null | undefined): string {
  return (id && folders.get(id)?.path) || "no folder";
}

async function section(title: string, lines: () => Promise<string[]>): Promise<string> {
  try {
    const l = await lines();
    return `## ${title}\n\n${l.length ? l.join("\n") : "(nothing)"}\n`;
  } catch (e) {
    return `## ${title}\n\n(not available: ${e instanceof Error ? e.message : String(e)})\n`;
  }
}

const hm = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * The work log (app/workLog.ts) per day: blocks per folder with what was open
 * and for how long, the total per folder, and work that ran by itself (agents,
 * scripts) apart, not counted.
 */
export function workLogLines(entries: WorkEntry[], folders: Map<string, Folder>, from: string, to: string): string[] {
  const lines: string[] = [];
  for (let day = from; day <= to; day = addDaysStr(day, 1)) {
    const ofDay = entries.filter((e) => toDateStr(new Date(e.start)) === day);
    if (!ofDay.length) continue;
    const per = minutesPerFolder(ofDay);
    const total = per.reduce((n, f) => n + f.minutes, 0);
    const d = new Date(`${day}T12:00:00`);
    lines.push(`### ${DAY_NAMES[d.getDay()]} ${day} (active ${formatMinutes(total)})`, "");
    if (per.length) lines.push(`Per folder: ${per.map((f) => `${folderName(folders, f.folderId)} ${formatMinutes(f.minutes)}`).join(", ")}`, "");
    for (const b of workBlocks(ofDay)) {
      const what = b.subjects.slice(0, 8).map((s) => `${clean(s.kind === "meeting" ? `meeting ${s.title}` : s.title)} (${formatMinutes(s.minutes)})`);
      const more = b.subjects.length > 8 ? `, +${b.subjects.length - 8} more` : "";
      lines.push(`- ${hm(b.start)}–${hm(b.end)} (${formatMinutes(b.minutes)}) · folder: ${folderName(folders, b.folderId)} · ${what.join(", ")}${more}`);
    }
    const background = ofDay.filter((e) => !e.attended);
    if (background.length) {
      lines.push("", "Ran by itself (agents, scripts; not the user's own time):");
      for (const e of background) {
        const project = typeof e.detail?.project === "string" && e.detail.project ? ` · project ${clean(e.detail.project)}` : "";
        lines.push(`- ${hm(e.start)}–${hm(e.end)} (${formatMinutes(minutesOf(e))}) · ${clean(e.title)}${project} · folder: ${folderName(folders, e.folderId)}`);
      }
    }
    lines.push("");
  }
  return lines;
}

export async function forgorContext(from: string, to: string): Promise<string> {
  const folderList = await listFolders();
  const folders = new Map(folderList.map((f) => [f.id, f]));
  const parts = await Promise.all([
    section("Worked in Forgor (work log)", async () => {
      const lines = workLogLines(await listWorkLog(from, to), folders, from, to);
      return lines.length
        ? [
            "What was open in Forgor while the user was at the computer (5 min without input = away), as blocks per folder (a folder is a client or project). The best source for how long the user worked for which client. Time without a folder (Slack, mail, general pages) is its own block: find out from Slack and mail what it was about.",
            "",
            ...lines,
          ]
        : [];
    }),
    section("Folders and what's linked to them", async () =>
      folderList
        .filter((f) => f.jiraBoards?.length || f.bitbucketRepos?.length)
        .map((f) => {
          const boards = (f.jiraBoards ?? []).map((b) => `${b.name}${b.projectKey ? ` (${b.projectKey})` : ""}${b.site ? ` on ${b.site}` : ""}`);
          const repos = (f.bitbucketRepos ?? []).map((r) => `${r.workspace}/${r.slug}`);
          return `- ${f.path}: ${[boards.length ? `Jira boards ${boards.join(", ")}` : "", repos.length ? `repositories ${repos.join(", ")}` : ""].filter(Boolean).join("; ")}`;
        }),
    ),
    section("Recorded meetings (real length)", async () =>
      (await listMeetings())
        .filter((m) => inRange(m.startedAt, from, to))
        .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
        .map((m) => {
          const end = new Date(new Date(m.startedAt).getTime() + m.durationSec * 1000);
          const endTime = `${String(end.getHours()).padStart(2, "0")}:${String(end.getMinutes()).padStart(2, "0")}`;
          return `- ${time(m.startedAt)}–${endTime} (${Math.round(m.durationSec / 60)} min) · ${clean(m.note?.title ?? "Recording")} · folder: ${folderName(folders, m.folderId)}`;
        }),
    ),
    section("Completed todos", async () =>
      (await listTodos())
        .filter((t) => inRange(t.completedAt, from, to))
        .sort((a, b) => a.completedAt!.localeCompare(b.completedAt!))
        .map((t) => `- ${time(t.completedAt!)} · ${clean(t.title)} · folder: ${folderName(folders, t.folderId)}`),
    ),
    section("Notes last edited in this period", async () =>
      (await listNotes())
        .filter((n) => inRange(n.updatedAt, from, to))
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
        .slice(-60)
        .map((n) => `- ${time(n.updatedAt)} (last edit) · ${clean(n.title)} · folder: ${folderName(folders, n.folderId)}`),
    ),
    section("Jira tickets and pull requests", async () => {
      const { items } = await listItems();
      const done = items.filter((i) => i.done && inRange(i.doneAt, from, to)).map((i) => `- finished ${time(i.doneAt!)} · ${i.kind} · ${clean(i.title)} · folder: ${folderName(folders, i.folderId)}`);
      const open = items
        .filter((i) => !i.done && (i.kind.toLowerCase().includes("jira") || i.kind.toLowerCase().includes("pull")))
        .slice(0, 40)
        .map((i) => `- open${i.role ? ` (${ROLE[i.role]})` : ""} · ${i.kind} · ${clean(i.title)} · folder: ${folderName(folders, i.folderId)}`);
      return [...done, ...(open.length ? ["", "Open now (no times, only to recognise them):", ...open] : [])];
    }),
    section("T3 Code agents (last run started in this period)", async () =>
      (await codeAgents())
        .filter((a) => inRange(a.startedAt, from, to))
        .sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? ""))
        .map((a) => `- ${time(a.startedAt!)} · project ${clean(a.project) || "?"} · ${clean(a.title)} · ${a.state}`),
    ),
  ]);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return [
    `# What Forgor knows about ${from === to ? from : `${from} through ${to}`}`,
    "",
    `Times are local (${zone}). A folder is a client or project; Jira boards and repositories in a folder belong to that client. These are facts with times, not an hours proposal.`,
    "",
    ...parts,
  ].join("\n");
}
