/**
 * Claude Code's stream-json lines as the page's conversation. Pure, so it's
 * tested without Claude.
 */

export type Entry =
  | { kind: "user"; text: string }
  | { kind: "text"; text: string }
  | { kind: "tool"; label: string }
  | { kind: "error"; text: string }
  /** A new proposal starts here (a new Claude session). */
  | { kind: "divider"; text: string };

export interface Connector {
  name: string;
  status: string;
}

export interface RunInfo {
  session?: string;
  connectors?: Connector[];
  /** What the run cost, as Claude Code reports it (dollars; covered by a subscription). */
  cost?: number;
  /** The run ended in an error Claude reported. */
  failed?: boolean;
}

/** "mcp__claude_ai_Google_Calendar__list_events" → "Google Calendar · list events". */
export function toolLabel(name: string, input: Record<string, unknown> = {}): string {
  const mcp = /^mcp__(?:claude_ai_)?(.+?)__(.+)$/.exec(name);
  if (mcp) return `${mcp[1].replace(/_/g, " ")} · ${mcp[2].replace(/_/g, " ")}`;
  const file = typeof input.file_path === "string" ? input.file_path.split(/[\\/]/).pop() : null;
  switch (name) {
    case "Skill":
      return "Reading the skill";
    case "Read":
      return file ? `Reading ${file}` : "Reading a file";
    case "Write":
    case "Edit":
      return file ? `Writing ${file}` : "Writing a file";
    case "Bash":
      return typeof input.command === "string" && input.command.startsWith("sleep") ? "Waiting for Exact's request budget" : "Running a command";
    case "TodoWrite":
      return "Planning";
    case "ToolSearch":
      return "Looking up tools";
    default:
      return name;
  }
}

export function applyEvent(entries: Entry[], line: string): { entries: Entry[]; info: RunInfo } {
  let e: Record<string, unknown>;
  try {
    e = JSON.parse(line);
  } catch {
    return { entries, info: {} };
  }
  const out = [...entries];
  const info: RunInfo = {};
  if (typeof e.session_id === "string") info.session = e.session_id;
  switch (e.type) {
    case "system":
      if (e.subtype === "init" && Array.isArray(e.mcp_servers)) {
        info.connectors = (e.mcp_servers as Connector[]).filter((s) => typeof s?.name === "string" && typeof s?.status === "string").map((s) => ({ name: s.name, status: s.status }));
      }
      break;
    case "assistant": {
      const content = (e.message as { content?: unknown })?.content;
      if (!Array.isArray(content)) break;
      for (const c of content as Array<Record<string, unknown>>) {
        if (c.type === "text" && typeof c.text === "string" && c.text.trim()) {
          const last = out[out.length - 1];
          if (last?.kind === "text") out[out.length - 1] = { kind: "text", text: `${last.text}\n\n${c.text}` };
          else out.push({ kind: "text", text: c.text });
        } else if (c.type === "tool_use" && typeof c.name === "string") {
          out.push({ kind: "tool", label: toolLabel(c.name, (c.input as Record<string, unknown>) ?? {}) });
        }
      }
      break;
    }
    case "result":
      if (typeof e.total_cost_usd === "number") info.cost = e.total_cost_usd;
      if (e.is_error === true) {
        info.failed = true;
        const why = typeof e.result === "string" && e.result ? e.result : String(e.subtype ?? "error");
        out.push({ kind: "error", text: `Claude stopped: ${why}` });
      }
      break;
    case "forgor_error":
      if (typeof e.message === "string") out.push({ kind: "error", text: e.message });
      break;
  }
  return { entries: out, info };
}

/** The connectors the skill uses, connected or not (several Atlassian ones count as one). */
export function skillConnectors(list: Connector[]): { label: string; ok: boolean }[] {
  const wanted: [string, (n: string) => boolean][] = [
    ["Exact (Finance Power)", (n) => /finance power$/i.test(n)],
    ["Google Calendar", (n) => /google calendar$/i.test(n)],
    ["Slack", (n) => /^claude\.ai slack$/i.test(n)],
    ["Gmail", (n) => /^claude\.ai gmail$/i.test(n)],
    ["Google Drive", (n) => /^claude\.ai google drive$/i.test(n)],
    ["Atlassian", (n) => /^claude\.ai atlassian/i.test(n)],
  ];
  return wanted.map(([label, match]) => {
    const found = list.filter((c) => match(c.name));
    return { label, ok: found.some((c) => c.status === "connected") };
  });
}

/** Consecutive tool entries are shown as one line; this groups them. */
export function groupEntries(entries: Entry[]): Array<Entry | { kind: "tools"; labels: string[] }> {
  const out: Array<Entry | { kind: "tools"; labels: string[] }> = [];
  for (const e of entries) {
    const last = out[out.length - 1];
    if (e.kind === "tool") {
      if (last?.kind === "tools") last.labels.push(e.label);
      else out.push({ kind: "tools", labels: [e.label] });
    } else out.push(e);
  }
  return out;
}
