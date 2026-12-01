import { create } from "zustand";
import { useUI } from "@/app/store";
import { track } from "@/app/aiTasks";
import { codeAgents, type CodeAgent } from "@/platform/codeView";
import { pluginView } from "../host";

/**
 * What the coding agents in T3 Code are doing, every few seconds (a local
 * request; see code_view.rs `code_agents`): working ones are listed in the AI
 * activity list (agents waiting for an approval or answer as "needs you").
 * The sidebar item shows the counts (needing you: a pulsing badge).
 * No notifications: the user found them too much (left out on purpose).
 */

const EVERY = 4000;

/** How many agents work and how many wait for the user, for the sidebar item. */
export const useAgentCounts = create<{ working: number; needsYou: number }>(() => ({ working: 0, needsYou: 0 }));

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

async function check() {
  let agents: CodeAgent[];
  try {
    agents = await codeAgents();
    warned = false;
  } catch (e) {
    // T3's internal API changed, or T3 is restarting: nothing to show, no toasts.
    if (!warned) console.warn("T3 Code: couldn't read the agents", e);
    warned = true;
    agents = [];
  }
  syncActivity(agents);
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
    useAgentCounts.setState({ working: 0, needsYou: 0 });
  };
}
