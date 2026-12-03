import { listFolders, listNotes } from "@/data/notes";
import { listTodos } from "@/data/todos";
import { listMeetings } from "@/data/meetings";
import { addDaysStr, toDateStr } from "@/lib/dates";
import type { Folder } from "@/data/types";
import { codeAgents } from "@/platform/codeView";
import { listItems } from "../items";

/**
 * What Forgor knows about a period, as markdown for Claude (saved as
 * forgor/context.md next to the skill): recorded meetings with their real
 * length, completed todos, edited notes, finished Jira tickets and pull
 * requests, T3 Code agents, and which folder belongs to which board or repo
 * (the skill's "Extra bronnen"). Facts with times only; Claude does the rest.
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

const ROLE = { assignee: "toegewezen aan mij", reviewer: "ik review", author: "van mij" } as const;

const clean = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200);

function folderName(folders: Map<string, Folder>, id: string | null | undefined): string {
  return (id && folders.get(id)?.path) || "geen map";
}

async function section(title: string, lines: () => Promise<string[]>): Promise<string> {
  try {
    const l = await lines();
    return `## ${title}\n\n${l.length ? l.join("\n") : "(niets)"}\n`;
  } catch (e) {
    return `## ${title}\n\n(niet beschikbaar: ${e instanceof Error ? e.message : String(e)})\n`;
  }
}

export async function forgorContext(from: string, to: string): Promise<string> {
  const folderList = await listFolders();
  const folders = new Map(folderList.map((f) => [f.id, f]));
  const parts = await Promise.all([
    section("Mappen en hun koppelingen", async () =>
      folderList
        .filter((f) => f.jiraBoards?.length || f.bitbucketRepos?.length)
        .map((f) => {
          const boards = (f.jiraBoards ?? []).map((b) => `${b.name}${b.projectKey ? ` (${b.projectKey})` : ""}${b.site ? ` op ${b.site}` : ""}`);
          const repos = (f.bitbucketRepos ?? []).map((r) => `${r.workspace}/${r.slug}`);
          return `- ${f.path}: ${[boards.length ? `Jira-borden ${boards.join(", ")}` : "", repos.length ? `repo's ${repos.join(", ")}` : ""].filter(Boolean).join("; ")}`;
        }),
    ),
    section("Opgenomen meetings (echte duur)", async () =>
      (await listMeetings())
        .filter((m) => inRange(m.startedAt, from, to))
        .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
        .map((m) => {
          const end = new Date(new Date(m.startedAt).getTime() + m.durationSec * 1000);
          const endTime = `${String(end.getHours()).padStart(2, "0")}:${String(end.getMinutes()).padStart(2, "0")}`;
          return `- ${time(m.startedAt)}–${endTime} (${Math.round(m.durationSec / 60)} min) · ${clean(m.note?.title ?? "Opname")} · map: ${folderName(folders, m.folderId)}`;
        }),
    ),
    section("Afgevinkte todos", async () =>
      (await listTodos())
        .filter((t) => inRange(t.completedAt, from, to))
        .sort((a, b) => a.completedAt!.localeCompare(b.completedAt!))
        .map((t) => `- ${time(t.completedAt!)} · ${clean(t.title)} · map: ${folderName(folders, t.folderId)}`),
    ),
    section("Notities, laatst bewerkt in deze periode", async () =>
      (await listNotes())
        .filter((n) => inRange(n.updatedAt, from, to))
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
        .slice(-60)
        .map((n) => `- ${time(n.updatedAt)} (laatste bewerking) · ${clean(n.title)} · map: ${folderName(folders, n.folderId)}`),
    ),
    section("Jira-tickets en pull requests", async () => {
      const { items } = await listItems();
      const done = items.filter((i) => i.done && inRange(i.doneAt, from, to)).map((i) => `- afgerond ${time(i.doneAt!)} · ${i.kind} · ${clean(i.title)} · map: ${folderName(folders, i.folderId)}`);
      const open = items
        .filter((i) => !i.done && (i.kind.toLowerCase().includes("jira") || i.kind.toLowerCase().includes("pull")))
        .slice(0, 40)
        .map((i) => `- open${i.role ? ` (${ROLE[i.role]})` : ""} · ${i.kind} · ${clean(i.title)} · map: ${folderName(folders, i.folderId)}`);
      return [...done, ...(open.length ? ["", "Nu open (zonder tijden, alleen ter herkenning):", ...open] : [])];
    }),
    section("T3 Code-agents (laatste run gestart in deze periode)", async () =>
      (await codeAgents())
        .filter((a) => inRange(a.startedAt, from, to))
        .sort((a, b) => (a.startedAt ?? "").localeCompare(b.startedAt ?? ""))
        .map((a) => `- ${time(a.startedAt!)} · project ${clean(a.project) || "?"} · ${clean(a.title)} · ${a.state}`),
    ),
  ]);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return [
    `# Wat Forgor weet over ${from === to ? from : `${from} t/m ${to}`}`,
    "",
    `Tijden in lokale tijd (${zone}). Een map hoort bij een klant of project; Jira-borden en repo's in een map horen bij die klant. Dit zijn feiten met tijdstippen, geen urenvoorstel.`,
    "",
    ...parts,
  ].join("\n");
}
