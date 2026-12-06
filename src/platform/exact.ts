import { isTauri } from "./env";

/**
 * The Exact plugin's Claude Code runs (src-tauri/src/exact.rs): the user's
 * hours skill, run headless by Forgor with the user's claude.ai connectors.
 * The browser build has a fake that answers with a made-up proposal.
 */

export interface ExactStatus {
  /** Claude Code's `claude` command was found. */
  claude: boolean;
  /** This build has Bikkelhart's company IDs (the skill's references/company.md). */
  companyIds: boolean;
}

export interface ExactRunRequest {
  prompt: string;
  /** Continue this Claude session. */
  session: string | null;
  /** "draft" / "submit" only from the page's "Save as draft" / "Submit", after confirming. */
  mode: "propose" | "draft" | "submit";
  /** What Forgor knows about the period (markdown). */
  context: string;
  /** The skill's SKILL.md (Forgor's default or the user's edit), written to Claude's folder for the run. */
  skill: string;
  model: string | null;
}

async function call<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** The browser build's fake (and e2e's: `__wn.fakeExact`). */
export const fakeExact = {
  runs: [] as ExactRunRequest[],
  claude: true,
};

export async function exactStatus(): Promise<ExactStatus> {
  if (!isTauri()) return { claude: fakeExact.claude, companyIds: false };
  return call<ExactStatus>("exact_status");
}

/** One Claude run; each stream-json line goes to `onEvent`. Resolves when it's done. */
export async function runExact(request: ExactRunRequest, onEvent: (line: string) => void): Promise<void> {
  if (!isTauri()) return fakeRun(request, onEvent);
  const { Channel } = await import("@tauri-apps/api/core");
  const channel = new Channel<string>();
  channel.onmessage = onEvent;
  await call("exact_run", { request, onEvent: channel });
}

export async function cancelExact(): Promise<void> {
  if (!isTauri()) {
    fakeStop?.();
    return;
  }
  await call("exact_cancel");
}

let fakeStop: (() => void) | null = null;

async function fakeRun(request: ExactRunRequest, onEvent: (line: string) => void) {
  fakeExact.runs.push(request);
  const session = request.session ?? "00000000-0000-4000-8000-000000000001";
  const send = (e: unknown) => onEvent(JSON.stringify(e));
  let stopped = false;
  fakeStop = () => (stopped = true);
  send({
    type: "system",
    subtype: "init",
    session_id: session,
    mcp_servers: [
      { name: "claude.ai Bikkelhart Finance Power", status: "connected" },
      { name: "claude.ai Slack", status: "needs-auth" },
      { name: "claude.ai Google Calendar", status: "connected" },
      { name: "claude.ai Atlassian", status: "connected" },
    ],
  });
  const wait = () => new Promise((r) => setTimeout(r, 150));
  await wait();
  send({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "exact-hours" } }] } });
  await wait();
  send({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__claude_ai_Google_Calendar__list_events", input: {} }] } });
  await wait();
  if (stopped) {
    send({ type: "forgor_error", message: "Stopped." });
    return;
  }
  const text =
    request.mode === "draft"
      ? "Saved as drafts in Exact: 5 lines, 40.0 hours. Check them, then press Submit."
      : request.mode === "submit"
        ? "Submitted: 5 draft lines, 40.0 hours."
        : "| Project · activity | Hours | Based on |\n|---|---|---|\n| BH · Overig | 0.25 | Daily (calendar 9:00) |\n| Acme · Development | 6.0 | ACME-12 (Forgor: work log 10:00–15:30) |\n| Unknown | ±1.75 | See questions |\n\nTotal: 8.0\n\n1. Where does the afternoon from 15:30 to 17:00 belong?\n\n```forgor-settings\n{\"name\": \"Test Person\", \"rules\": [\"Daily → BH · Overig\"]}\n```\nI had your name and a rule saved.";
  send({ type: "assistant", message: { content: [{ type: "text", text }] } });
  send({ type: "result", subtype: "success", is_error: false, session_id: session, total_cost_usd: 0.12 });
}
