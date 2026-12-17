import { describe, expect, it } from "vitest";
import { HIDDEN_FOR, MEMORY_LIMIT, codeShown, memoryLabel, overLimit, shouldAutoReload, type AutoReloadState } from "./memory";
import type { Group } from "@/app/store";

const GB = 1024 ** 3;
const now = 1_000_000_000;
const heavy: AutoReloadState = { footprint: 1.6 * GB, shown: false, hiddenSince: now - HIDDEN_FOR, agentsKnown: true, agentsBusy: 0, now };

describe("T3 Code's memory", () => {
  it("labels the footprint like Activity Monitor", () => {
    expect(memoryLabel(1.6 * GB)).toBe("Using 1.6 GB");
    expect(memoryLabel(1.55 * GB)).toBe("Using 1.6 GB");
    expect(memoryLabel(2 * GB)).toBe("Using 2.0 GB");
    expect(memoryLabel(512 * 1024 ** 2)).toBe("Using 512 MB");
  });

  it("is over the limit only above it", () => {
    expect(overLimit(null)).toBe(false);
    expect(overLimit(MEMORY_LIMIT)).toBe(false);
    expect(overLimit(MEMORY_LIMIT + 1)).toBe(true);
    expect(overLimit(2 * GB, 3 * GB)).toBe(false);
  });

  it("reloads by itself only when heavy, out of sight for long enough and no agent works or waits", () => {
    expect(shouldAutoReload(heavy)).toBe(true);
    expect(shouldAutoReload({ ...heavy, footprint: 1.2 * GB })).toBe(false);
    expect(shouldAutoReload({ ...heavy, footprint: null })).toBe(false);
    expect(shouldAutoReload({ ...heavy, shown: true })).toBe(false);
    expect(shouldAutoReload({ ...heavy, hiddenSince: null })).toBe(false);
    expect(shouldAutoReload({ ...heavy, hiddenSince: now - HIDDEN_FOR + 1 })).toBe(false);
    expect(shouldAutoReload({ ...heavy, agentsBusy: 1 })).toBe(false);
    // Nothing known about the agents (T3's API changed): leave it alone.
    expect(shouldAutoReload({ ...heavy, agentsKnown: false })).toBe(false);
  });

  it("knows whether the T3 tab is shown in a split view", () => {
    const tab = (id: string, plugin: string) => ({ id, view: { kind: "plugin" as const, plugin, page: "main" } });
    const group = (active: string): Group => ({ id: "g", tabs: [tab("a", "code"), tab("b", "slack-forgor")], activeTab: active });
    expect(codeShown([group("a")])).toBe(true);
    expect(codeShown([group("b")])).toBe(false);
    expect(codeShown([group("b"), group("a")])).toBe(true);
    expect(codeShown([])).toBe(false);
  });
});
