import { beforeEach, describe, expect, it } from "vitest";
import { moveTask, resetAITasks, runInTurn, StoppedError, streamInTurn, track, useAITasks } from "./aiTasks";

const tasks = () => useAITasks.getState().tasks.map((t) => `${t.label}:${t.state}`);
const later = () => new Promise((r) => setTimeout(r, 0));

/** A task that runs until `finish` is called. */
function blocking(label: string) {
  let finish!: (v: string) => void;
  let seen!: AbortSignal;
  const result = runInTurn({ label, source: "test" }, (signal) => {
    seen = signal;
    return new Promise<string>((r) => (finish = r));
  });
  return { result, finish: (v = label) => finish(v), signal: () => seen };
}

describe("AI tasks", () => {
  beforeEach(resetAITasks);

  it("runs one at a time, first come first served", async () => {
    const a = blocking("a");
    const b = blocking("b");
    const c = blocking("c");
    await later();
    expect(tasks()).toEqual(["a:running", "b:waiting", "c:waiting"]);
    a.finish();
    expect(await a.result).toBe("a");
    await later();
    expect(tasks()).toEqual(["b:running", "c:waiting"]);
    b.finish();
    await b.result;
    await later();
    c.finish();
    await c.result;
    expect(tasks()).toEqual([]);
  });

  it("waiting tasks can be reordered and stopped", async () => {
    const a = blocking("a");
    const b = blocking("b");
    const c = blocking("c");
    await later();
    moveTask(useAITasks.getState().tasks[2].id, -1);
    expect(tasks()).toEqual(["a:running", "c:waiting", "b:waiting"]);
    useAITasks.getState().tasks.find((t) => t.label === "b")!.stop!();
    await expect(b.result).rejects.toBeInstanceOf(StoppedError);
    a.finish();
    await a.result;
    await later();
    expect(tasks()).toEqual(["c:running"]);
    c.finish();
    await c.result;
  });

  it("stopping a running task aborts its work and fails it", async () => {
    const a = blocking("a");
    const b = blocking("b");
    await later();
    useAITasks.getState().tasks[0].stop!();
    expect(a.signal().aborted).toBe(true);
    a.finish("partial");
    await expect(a.result).rejects.toBeInstanceOf(StoppedError);
    await later();
    expect(tasks()).toEqual(["b:running"]);
    b.finish();
    await b.result;
  });

  it("a stream waits for its turn; the caller aborting while it waits ends it quietly", async () => {
    const a = blocking("a");
    const ctrl = new AbortController();
    const stream = streamInTurn({ label: "s", source: "test" }, ctrl.signal, async function* () {
      yield "never";
    });
    const read = (async () => {
      const out: string[] = [];
      for await (const p of stream) out.push(p);
      return out;
    })();
    await later();
    expect(tasks()).toEqual(["a:running", "s:waiting"]);
    ctrl.abort();
    expect(await read).toEqual([]);
    expect(tasks()).toEqual(["a:running"]);
    a.finish();
    await a.result;
  });

  it("an interactive task goes ahead of waiting background ones, not ahead of the running one", async () => {
    const a = blocking("a");
    const b = blocking("b");
    const click = runInTurn({ label: "click", source: "test", interactive: true }, async () => "done");
    await later();
    expect(tasks()).toEqual(["a:running", "click:waiting", "b:waiting"]);
    a.finish();
    expect(await click).toBe("done");
    await later();
    b.finish();
    await b.result;
  });

  it("the caller's signal stops it with an AbortError", async () => {
    const ctrl = new AbortController();
    const r = runInTurn({ label: "x", source: "test" }, (s) => new Promise((_, rej) => s.addEventListener("abort", () => rej(new Error("native stop")))), ctrl.signal);
    await later();
    ctrl.abort();
    await expect(r).rejects.toMatchObject({ name: "AbortError" });
  });

  it("tracked work is listed but takes no turn", async () => {
    const untrack = track({ label: "meeting", source: "Meetings" });
    const a = blocking("a");
    await later();
    expect(tasks()).toEqual(["meeting:running", "a:running"]);
    untrack();
    a.finish();
    await a.result;
  });
});
