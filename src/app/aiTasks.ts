import { create } from "zustand";

/**
 * Everything the local AI models are doing, for the activity list in the
 * sidebar (`features/ai/AIActivity.tsx`). Language model work (writing tools,
 * chat answers, plugins' `api.models.language`) takes turns: first come,
 * first served, one at a time, since they share one model. The list can stop
 * a task (waiting or running) and move waiting ones up or down. Work that
 * runs on its own schedule (meeting recordings have their own queue) is
 * listed with `track` but doesn't take a turn, and so are coding agents
 * working in T3 Code (the Code plugin), which can be opened from the list.
 */

export interface AITask {
  id: string;
  /** What it does: "Rewrite selection", "Answer: which PRs…". */
  label: string;
  /** Who asked: "Writing tools", a plugin's name. */
  source: string;
  state: "waiting" | "running";
  /** Takes a turn with the language model (false: only listed). */
  turn: boolean;
  /** Someone is waiting for it (a click): goes ahead of waiting background work. */
  interactive: boolean;
  startedAt: number | null;
  /** Missing: it can't be stopped. */
  stop?: () => void;
  /** Clicking it in the list opens where it happens (a coding agent's thread). */
  open?: () => void;
  /** It waits for the user (an agent asking for approval): shown as such instead of a spinner. */
  attention?: boolean;
}

interface AITasksState {
  tasks: AITask[];
}

export const useAITasks = create<AITasksState>(() => ({ tasks: [] }));

const waiters = new Map<string, () => void>();
let nextId = 1;

const set = (fn: (tasks: AITask[]) => AITask[]) => useAITasks.setState((s) => ({ tasks: fn(s.tasks) }));

/** Start the first waiting task when nothing holds the model. */
function pump() {
  const { tasks } = useAITasks.getState();
  if (tasks.some((t) => t.turn && t.state === "running")) return;
  const next = tasks.find((t) => t.turn && t.state === "waiting");
  if (!next) return;
  set((ts) => ts.map((t) => (t.id === next.id ? { ...t, state: "running", startedAt: Date.now() } : t)));
  waiters.get(next.id)?.();
  waiters.delete(next.id);
}

function remove(id: string) {
  waiters.delete(id);
  set((ts) => ts.filter((t) => t.id !== id));
  pump();
}

/** Stopped (by the caller's signal or from the activity list): named AbortError, like an aborted fetch. */
export class StoppedError extends Error {
  constructor(message = "Stopped") {
    super(message);
    this.name = "AbortError";
  }
}

export const isStopped = (e: unknown) => (e as Error)?.name === "AbortError";

type Meta = { label: string; source: string; interactive?: boolean };

export interface AISlot {
  /** Aborts when the task is stopped from the list or the caller's signal aborts. */
  signal: AbortSignal;
  /** Stopped from the activity list (not by the caller). */
  stoppedByUser: () => boolean;
  /** The work is over: the next task's turn. */
  done: () => void;
}

/**
 * Wait for the language model's turn. Rejects with StoppedError when the task
 * is stopped while waiting, or `signal` aborts first.
 */
export function waitForTurn(meta: Meta, signal?: AbortSignal): Promise<AISlot> {
  const id = `ai${nextId++}`;
  const controller = new AbortController();
  let byUser = false;
  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    signal?.removeEventListener("abort", onAbort);
    remove(id);
  };
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort);
  const slot: AISlot = { signal: controller.signal, stoppedByUser: () => byUser, done };
  return new Promise<AISlot>((resolve, reject) => {
    const giveUp = () => {
      if (useAITasks.getState().tasks.find((t) => t.id === id)?.state !== "waiting") return;
      done();
      reject(new StoppedError());
    };
    controller.signal.addEventListener("abort", giveUp);
    waiters.set(id, () => {
      controller.signal.removeEventListener("abort", giveUp);
      resolve(slot);
    });
    const task: AITask = {
      id,
      label: meta.label,
      source: meta.source,
      state: "waiting",
      turn: true,
      interactive: !!meta.interactive,
      startedAt: null,
      stop: () => {
        byUser = true;
        controller.abort();
      },
    };
    // A click goes ahead of the background work that's waiting (after earlier clicks; never ahead of what runs).
    set((ts) => {
      const at = task.interactive ? ts.findIndex((t) => t.turn && t.state === "waiting" && !t.interactive) : -1;
      return at < 0 ? [...ts, task] : [...ts.slice(0, at), task, ...ts.slice(at)];
    });
    if (signal?.aborted) controller.abort();
    pump();
  });
}

/** Run `work` in its turn; the slot is released however it ends. */
export async function runInTurn<T>(meta: Meta, work: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const slot = await waitForTurn(meta, signal);
  try {
    let out: T;
    try {
      out = await work(slot.signal);
    } catch (e) {
      throw slot.signal.aborted ? new StoppedError() : e;
    }
    if (slot.signal.aborted) throw new StoppedError();
    return out;
  } finally {
    slot.done();
  }
}

/**
 * A stream (the writing tools' reply, a chat answer) that waits for its turn
 * first. Stopped from the list, it fails instead of ending early, so a
 * half-written reply isn't taken as the whole answer.
 */
export function streamInTurn(meta: Meta, signal: AbortSignal, start: (signal: AbortSignal) => AsyncIterable<string>): AsyncIterable<string> {
  return {
    async *[Symbol.asyncIterator]() {
      let slot: AISlot;
      try {
        slot = await waitForTurn(meta, signal);
      } catch (e) {
        if (signal.aborted) return;
        throw e;
      }
      try {
        yield* start(slot.signal);
        if (slot.stoppedByUser()) throw new StoppedError();
      } finally {
        slot.done();
      }
    },
  };
}

/** List work that runs on its own (no turn): returns how to take it off the list. */
export function track(meta: { label: string; source: string; stop?: () => void; open?: () => void; attention?: boolean; startedAt?: number }): () => void {
  const id = `ai${nextId++}`;
  set((ts) => [
    ...ts,
    { id, label: meta.label, source: meta.source, state: "running", turn: false, interactive: false, startedAt: meta.startedAt ?? Date.now(), stop: meta.stop, open: meta.open, attention: meta.attention },
  ]);
  return () => set((ts) => ts.filter((t) => t.id !== id));
}

/** Move a waiting task one place up (-1) or down (1) among the waiting ones. */
export function moveTask(id: string, by: -1 | 1) {
  set((ts) => {
    const waiting = ts.filter((t) => t.turn && t.state === "waiting");
    const i = waiting.findIndex((t) => t.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= waiting.length) return ts;
    const a = ts.indexOf(waiting[i]);
    const b = ts.indexOf(waiting[j]);
    const out = [...ts];
    [out[a], out[b]] = [out[b], out[a]];
    return out;
  });
}

/** Tests: forget everything. */
export function resetAITasks() {
  waiters.clear();
  useAITasks.setState({ tasks: [] });
}
