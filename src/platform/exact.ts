import { isTauri } from "./env";

/**
 * The Exact plugin's Claude Code runs (src-tauri/src/exact.rs): the user's
 * hours skill, run headless by Forgor with the user's claude.ai connectors.
 * The browser build has a fake that answers with a made-up proposal.
 */

export interface ExactStatus {
  /** Claude Code's `claude` command was found. */
  claude: boolean;
  /** The imported skill's name. */
  skill: string | null;
}

export interface ExactRunRequest {
  prompt: string;
  /** Continue this Claude session. */
  session: string | null;
  /** "draft" / "submit" only from the page's "Save as draft" / "Submit", after confirming. */
  mode: "propose" | "draft" | "submit";
  /** What Forgor knows about the period (markdown). */
  context: string;
  model: string | null;
}

async function call<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** The browser build's fake (and e2e's: `__wn.fakeExact`). */
export const fakeExact = {
  skill: null as { name: string; files: Record<string, string> } | null,
  runs: [] as ExactRunRequest[],
  /** What "Import skill…" picks next (the browser build has no file dialog). */
  nextPick: null as { name: string; text: string } | null,
};

export async function exactStatus(): Promise<ExactStatus> {
  if (!isTauri()) return { claude: true, skill: fakeExact.skill?.name ?? null };
  return call<ExactStatus>("exact_status");
}

/** Asks for the skill file; null when cancelled. */
export async function pickSkillFile(): Promise<{ name: string; bytes: Uint8Array } | null> {
  if (!isTauri()) {
    const p = fakeExact.nextPick;
    return p && { name: p.name, bytes: new TextEncoder().encode(p.text) };
  }
  const picked = await call<{ name: string; bytes: number[] } | null>("exact_pick_skill");
  return picked && { name: picked.name, bytes: new Uint8Array(picked.bytes) };
}

export async function installSkill(name: string, files: Record<string, string>): Promise<void> {
  if (!isTauri()) {
    fakeExact.skill = { name, files };
    return;
  }
  await call("exact_install_skill", { name, files });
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
  send({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: fakeExact.skill?.name ?? "uren" } }] } });
  await wait();
  send({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__claude_ai_Google_Calendar__list_events", input: {} }] } });
  await wait();
  if (stopped) {
    send({ type: "forgor_error", message: "Stopped." });
    return;
  }
  const text =
    request.mode === "draft"
      ? "Als concept in Exact gezet: 5 regels, 40,0 uur. Kijk ze na en druk dan op Indienen."
      : request.mode === "submit"
        ? "Ingediend: 5 conceptregels, 40,0 uur."
        : "| Project · activiteit | Uren | Waarop gebaseerd |\n|---|---|---|\n| BH · Overig | 0,25 | Daily (agenda 9:00) |\n| Acme · Development | 6,0 | ACME-12 (Forgor: T3 Code 10:00–15:30) |\n| Onbekend | ±1,75 | Zie vragen |\n\nTotaal: 8,0\n\n1. Waar hoort de middag van 15:30 tot 17:00 bij?\n\n```forgor-instellingen\n{\"naam\": \"Test Persoon\", \"regels\": [\"Daily → BH · Overig\"]}\n```\nIk heb je naam en een regel laten opslaan.";
  send({ type: "assistant", message: { content: [{ type: "text", text }] } });
  send({ type: "result", subtype: "success", is_error: false, session_id: session, total_cost_usd: 0.12 });
}
