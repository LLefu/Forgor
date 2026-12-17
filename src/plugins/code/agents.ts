import { create } from "zustand";
import { useUI } from "@/app/store";
import { track } from "@/app/aiTasks";
import { useQuery } from "@tanstack/react-query";
import { codeAgents, codeViewThread, type CodeAgent } from "@/platform/codeView";
import type { WorkSubjectInfo } from "../types";
import { pluginView } from "../host";
import { beginWork, type WorkHandle } from "@/app/workLog";
import { queryClient } from "@/app/queries";
import { listFolders } from "@/data/notes";
import { getPluginValue } from "@/data/pluginStorage";
import { folderForName, folderForPath } from "@/lib/workLog";

/**
 * What the coding agents in T3 Code are doing, every few seconds (a local
 * request; see code_view.rs `code_agents`): working ones are listed in the AI
 * activity list (agents waiting for an approval or answer as "needs you").
 * The sidebar item shows the counts (needing you: a pulsing badge).
 * No notifications: the user found them too much (left out on purpose).
 */

const EVERY = 4000;

/** How many agents work and how many wait for the user, for the sidebar item. `known`: the last read worked. */
export const useAgentCounts = create<{ working: number; needsYou: number; known: boolean }>(() => ({ working: 0, needsYou: 0, known: false }));

/** Every agent T3 lists, with the folder it belongs to (for the work log: runs, and time in the T3 tab). */
export const useAgentList = create<{ agents: (CodeAgent & { folderId: string | null })[] }>(() => ({ agents: [] }));

/** A thread to show once the Code page's webview is there (from the activity list or a notification). */
export const useCodeNav = create<{ thread: string | null }>(() => ({ thread: null }));

export function openAgent(thread: string) {
  useCodeNav.setState({ thread });
  useUI.getState().setView(pluginView("code", "main"));
}

const tracked = new Map<string, { sig: string; untrack: () => void }>();
let warned = false;

function syncActivity(agents: CodeAgent[]) {
  const active = agents.filter((a) => a.state === "working" || a.state === "needsYou");
  const working = active.filter((a) => a.state === "working").length;
  const needsYou = active.length - working;
  const counts = useAgentCounts.getState();
  if (counts.working !== working || counts.needsYou !== needsYou) useAgentCounts.setState({ working, needsYou });
  for (const [id, t] of tracked) {
    if (!active.some((a) => a.id === id)) {
      t.untrack();
      tracked.delete(id);
    }
  }
  for (const a of active) {
    const sig = `${a.state}|${a.title}|${a.project}|${a.startedAt}`;
    const old = tracked.get(a.id);
    if (old?.sig === sig) continue;
    old?.untrack();
    const started = a.startedAt ? Date.parse(a.startedAt) : NaN;
    tracked.set(a.id, {
      sig,
      untrack: track({
        label: a.title,
        source: a.project ? `T3 Code · ${a.project}` : "T3 Code",
        attention: a.state === "needsYou",
        startedAt: Number.isFinite(started) ? started : undefined,
        open: () => openAgent(a.id),
      }),
    });
  }
}

/** Agent runs in the work log (work that ran by itself), one entry per run: keyed by thread and run start. */
const runs = new Map<string, WorkHandle>();

/**
 * The folder of each agent's project: the one a Hubspot project at the same path is linked to (by the Hubspot
 * plugin's storage, no import), else the folder whose name is in the project's (T3 projects are named after the
 * client: the user's choice).
 */
async function withFolders(agents: CodeAgent[]) {
  if (!agents.length) return [];
  const [links, folders] = await Promise.all([
    getPluginValue<Record<string, string[]>>("hubspot", "links", {}).catch(() => ({})),
    queryClient.fetchQuery({ queryKey: ["folders"], queryFn: listFolders }).catch(() => []),
  ]);
  return agents.map((a) => ({
    ...a,
    folderId: (a.projectPath && folderForPath(a.projectPath, links)) || (a.project && folderForName(a.project, folders)?.id) || null,
  }));
}

function logRuns(agents: CodeAgent[]) {
  const active = agents.filter((a) => a.state === "working" || a.state === "needsYou");
  const keyOf = (a: CodeAgent) => `${a.id}|${a.startedAt ?? ""}`;
  const keys = new Set(active.map(keyOf));
  for (const [key, run] of runs) {
    if (keys.has(key)) continue;
    const a = agents.find((x) => keyOf(x) === key);
    if (a) run.update({ detail: { project: a.project, state: a.state } });
    run.end();
    runs.delete(key);
  }
  const folderOf = new Map(useAgentList.getState().agents.map((a) => [a.id, a.folderId]));
  const fresh = active.filter((a) => !runs.has(keyOf(a)));
  for (const a of fresh) {
    if (runs.has(keyOf(a))) continue;
    const folderId = folderOf.get(a.id) ?? null;
    const started = a.startedAt ? Date.parse(a.startedAt) : NaN;
    try {
      runs.set(
        keyOf(a),
        beginWork("code", {
          kind: "agent",
          title: a.title || "Agent",
          ref: `t3:${a.id}`,
          folderId,
          start: Number.isFinite(started) && Date.now() - started < 86_400_000 ? Math.min(started, Date.now()) : Date.now(),
          attended: false,
          detail: { project: a.project || null },
        }),
      );
    } catch (e) {
      console.warn("T3 Code: couldn't log the agent run", e);
    }
  }
}

async function check() {
  let agents: CodeAgent[];
  try {
    agents = await codeAgents();
    warned = false;
    if (!useAgentCounts.getState().known) useAgentCounts.setState({ known: true });
  } catch (e) {
    if (useAgentCounts.getState().known) useAgentCounts.setState({ known: false });
    // T3's internal API changed, or T3 is restarting: nothing to show, no toasts.
    if (!warned) console.warn("T3 Code: couldn't read the agents", e);
    warned = true;
    agents = [];
  }
  syncActivity(agents);
  const listed = await withFolders(agents);
  // T3 lists every thread (~200) every few seconds: a new array only when something in it changed.
  if (!sameAgents(useAgentList.getState().agents, listed)) useAgentList.setState({ agents: listed });
  logRuns(agents);
}

type ListedAgent = CodeAgent & { folderId: string | null };

/** Every field of a listed agent (add new ones here). */
const AGENT_FIELDS = ["id", "title", "project", "projectPath", "state", "startedAt", "run", "error", "folderId"] as const satisfies readonly (keyof ListedAgent)[];

function sameAgents(a: ListedAgent[], b: ListedAgent[]): boolean {
  return a.length === b.length && a.every((x, i) => AGENT_FIELDS.every((k) => x[k] === b[i][k]));
}

/** The plugin's `start` (main window, while enabled). */
export function startAgentWatch(): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const loop = async () => {
    await check().catch((e) => console.warn("T3 Code: agent check failed", e));
    if (!stopped) timer = setTimeout(() => void loop(), EVERY);
  };
  void loop();
  return () => {
    stopped = true;
    clearTimeout(timer);
    for (const t of tracked.values()) t.untrack();
    tracked.clear();
    for (const run of runs.values()) run.end();
    runs.clear();
    useAgentList.setState({ agents: [] });
    useAgentCounts.setState({ working: 0, needsYou: 0, known: false });
  };
}

/**
 * The T3 Code tab's work subject: the thread open in its webview, with its project's folder (same rule as the
 * runs). T3 moves between threads without loading pages, so the address is asked for every few seconds.
 */
export function useCodeWorkSubject(): WorkSubjectInfo | null {
  const { data: thread } = useQuery({ queryKey: ["code", "open-thread"], queryFn: codeViewThread, refetchInterval: 5000 });
  const agent = useAgentList((s) => (thread ? s.agents.find((a) => a.id === thread) : undefined));
  if (!thread) return null;
  const title = ["T3 Code", agent?.project, agent?.title].filter(Boolean).join(" · ");
  return { kind: "thread", ref: `t3:${thread}`, title, folderId: agent?.folderId ?? null };
}
