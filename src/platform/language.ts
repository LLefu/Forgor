import { isTauri } from "./env";

/**
 * Short answers from the local language model for plugins
 * (`api.models.language.complete`; Rust: src-tauri/src/plugin_model.rs).
 * Taking turns with the other AI work happens in app/aiTasks.ts. The browser
 * build answers with a fake.
 */

export interface CompleteOptions {
  /** Default 256, at most 1024. */
  maxTokens?: number;
  /** 0–1.5, default 0.2. */
  temperature?: number;
  /** Instead of Forgor's short "answer briefly" instruction. */
  system?: string;
  /** The answer is exactly one of these (2–50). */
  choices?: string[];
}

let lastId = 0;
/** Increasing across reloads too: the native side cancels "this id and everything before it". */
const nextId = () => (lastId = Math.max(lastId + 1, Date.now()));

export async function complete(prompt: string, options: CompleteOptions, signal: AbortSignal): Promise<string> {
  if (!isTauri()) return fakeComplete(prompt, options, signal);
  const { invoke } = await import("@tauri-apps/api/core");
  const id = nextId();
  const cancel = () => void invoke("model_cancel", { id });
  signal.addEventListener("abort", cancel);
  try {
    return await invoke<string>("model_complete", {
      request: { id, prompt, system: options.system, maxTokens: options.maxTokens, temperature: options.temperature, choices: options.choices },
    });
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

/** For e2e: how long the fake takes, and every prompt it got. */
export const fakeLanguage = { delayMs: 30, prompts: [] as string[] };

/** The choice named last in the prompt (else the first); free text echoes the start of the prompt. */
async function fakeComplete(prompt: string, options: CompleteOptions, signal: AbortSignal): Promise<string> {
  fakeLanguage.prompts.push(prompt);
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, fakeLanguage.delayMs);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new Error("Stopped"));
    });
  });
  if (options.choices?.length) {
    const lower = prompt.toLowerCase();
    const named = options.choices.map((c) => ({ c, at: lower.lastIndexOf(c.toLowerCase()) })).filter((x) => x.at >= 0);
    return named.sort((a, b) => b.at - a.at)[0]?.c ?? options.choices[0];
  }
  return `Suggestion: ${prompt.trim().split("\n")[0].slice(0, 60)}`;
}
