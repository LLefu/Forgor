import { create } from "zustand";
import { useUI, type Group } from "@/app/store";
import { codeMemory, reloadCodeView } from "@/platform/codeView";
import { useAgentCounts } from "./agents";

/**
 * T3's page grows heavy over days (its WebKit page process at ~1.6 GB after 3 days, Dec 2026) and a reload
 * frees all of it. Rust reads the page process's footprint (code_view.rs `code_view_memory`, macOS only;
 * elsewhere it's null and all of this stays off). Over `MEMORY_LIMIT` the Code bar shows a chip that
 * reloads, and while nobody looks Forgor reloads by itself (`shouldAutoReload`). T3 keeps half-typed
 * messages itself (localStorage `t3code:composer-drafts:v1`), so a reload loses no text.
 */

/** Above this footprint T3's page has grown (a fresh page uses a few hundred MB). */
export const MEMORY_LIMIT = 1.5 * 1024 ** 3;
/** How often the footprint is read. */
export const MEMORY_EVERY = 3 * 60_000;
/** How often the automatic reload is considered. */
export const AUTO_RELOAD_EVERY = 10 * 60_000;
/** How long the T3 tab must have been out of sight before Forgor reloads it by itself. */
export const HIDDEN_FOR = 10 * 60_000;

/** "Using 1.6 GB" (binary GB, as Activity Monitor counts memory). */
export function memoryLabel(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `Using ${gb.toFixed(1)} GB`;
  return `Using ${Math.round(bytes / 1024 ** 2)} MB`;
}

export const overLimit = (footprint: number | null, limit = MEMORY_LIMIT): footprint is number => footprint !== null && footprint > limit;

export interface AutoReloadState {
  /** The page process's footprint in bytes (null: unknown, or not macOS). */
  footprint: number | null;
  /** The T3 tab is the shown tab of a split view, in any window. */
  shown: boolean;
  /** Since when it hasn't been shown (null: shown, or never seen). */
  hiddenSince: number | null;
  /** The last read of T3's agents worked (else nothing is known about them). */
  agentsKnown: boolean;
  /** Agents working or waiting for the user. */
  agentsBusy: number;
  now: number;
  limit?: number;
}

/** Reload by itself only when it's heavy, nobody has looked for `HIDDEN_FOR`, and no agent works or waits. */
export function shouldAutoReload(s: AutoReloadState): boolean {
  if (!overLimit(s.footprint, s.limit)) return false;
  if (s.shown || s.hiddenSince === null || s.now - s.hiddenSince < HIDDEN_FOR) return false;
  return s.agentsKnown && s.agentsBusy === 0;
}

/** The T3 tab is the one shown in some split view (any window). */
export function codeShown(groups: Group[]): boolean {
  return groups.some((g) => {
    const v = g.tabs.find((t) => t.id === g.activeTab)?.view;
    return v?.kind === "plugin" && v.plugin === "code" && v.page === "main";
  });
}

/** The last footprint read (for the Code bar's chip). */
export const useCodeMemory = create<{ footprint: number | null }>(() => ({ footprint: null }));

async function readMemory() {
  const footprint = await codeMemory().catch(() => null);
  if (useCodeMemory.getState().footprint !== footprint) useCodeMemory.setState({ footprint });
  return footprint;
}

/** Reloads T3's page (the chip, and the automatic reload); the footprint is read again after. */
export async function reloadForMemory() {
  await reloadCodeView();
  useCodeMemory.setState({ footprint: null });
  setTimeout(() => void readMemory(), 15_000);
}

/** The plugin's `start`: reads the footprint every few minutes and reloads T3's page while nobody looks. */
export function startMemoryWatch(): () => void {
  let shown = codeShown(useUI.getState().groups);
  let hiddenSince: number | null = shown ? null : Date.now();
  const stopShown = useUI.subscribe((s) => {
    const now = codeShown(s.groups);
    if (now === shown) return;
    shown = now;
    hiddenSince = now ? null : Date.now();
  });
  const memory = setInterval(() => void readMemory(), MEMORY_EVERY);
  const auto = setInterval(() => {
    void (async () => {
      const footprint = await readMemory();
      const { working, needsYou, known } = useAgentCounts.getState();
      if (!shouldAutoReload({ footprint, shown, hiddenSince, agentsKnown: known, agentsBusy: working + needsYou, now: Date.now() })) return;
      console.info(`T3 Code: reloading its page to free memory (${memoryLabel(footprint!)}).`);
      await reloadForMemory();
    })().catch((e) => console.warn("T3 Code: reloading to free memory failed", e));
  }, AUTO_RELOAD_EVERY);
  void readMemory();
  return () => {
    stopShown();
    clearInterval(memory);
    clearInterval(auto);
    useCodeMemory.setState({ footprint: null });
  };
}
