import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryObserver, focusManager } from "@tanstack/react-query";
import { noteAppFocus } from "./appFocus";

// TanStack doesn't run refetch timers without a `window` (it takes that for a server): a bare one, whose page never has focus.
vi.hoisted(() => {
  const noop = () => {};
  Object.assign(globalThis, { window: { closed: false, document: { hasFocus: () => false }, addEventListener: noop, removeEventListener: noop } });
});

describe("app focus", () => {
  afterEach(() => {
    vi.useRealTimers();
    focusManager.setFocused(undefined);
  });

  it("follows what presence says (no page has focus in a test)", () => {
    noteAppFocus(false);
    expect(focusManager.isFocused()).toBe(false);
    noteAppFocus(true);
    expect(focusManager.isFocused()).toBe(true);
  });

  it("pauses timed refetches while no Forgor window is focused, and refetches stale data on coming back", async () => {
    vi.useFakeTimers();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.mount();
    let calls = 0;
    const observer = new QueryObserver(client, {
      queryKey: ["remote"],
      queryFn: async () => ++calls,
      staleTime: 5 * 60_000,
      refetchInterval: 5 * 60_000,
      refetchOnWindowFocus: true,
    });
    const stop = observer.subscribe(() => {});
    noteAppFocus(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(calls).toBe(1);

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(calls).toBe(2);

    noteAppFocus(false);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(calls).toBe(2);

    noteAppFocus(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(calls).toBe(3);

    stop();
    client.unmount();
  });
});
