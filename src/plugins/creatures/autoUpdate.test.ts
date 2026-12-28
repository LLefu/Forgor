import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";

interface State { game: { busy?: () => boolean } | null; update: { status: string; version?: string; asks?: boolean; error?: string }; updating: boolean }
const game = vi.hoisted(() => ({ useGame: null as unknown, downloadGameUpdate: vi.fn(), swapGame: vi.fn() }));
vi.mock("./game", () => game);
const useGame = create<State>(() => ({ game: null, update: { status: "idle" }, updating: false }));
game.useGame = useGame;
vi.stubGlobal("window", Object.assign(new EventTarget(), { setInterval: (f: () => void, ms: number) => setInterval(f, ms), clearInterval: (n: number) => clearInterval(n), setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (n: number) => clearTimeout(n) }));
vi.stubGlobal("document", { activeElement: null });
vi.stubGlobal("HTMLElement", class {});
const { QUIET, startAutoUpdate } = await import("./autoUpdate");

describe("the game updates by itself in Forgor", () => {
  let busy = false;
  let stop: () => void;
  const update = (status: string, more = {}) => useGame.setState({ update: { status, version: "9.0.0", ...more } });
  beforeEach(() => {
    vi.useFakeTimers();
    busy = false;
    game.swapGame.mockReset().mockImplementation(() => useGame.setState({ update: { status: "idle" }, updating: false }));
    game.downloadGameUpdate.mockReset().mockImplementation(() => update("ready"));
    useGame.setState({ game: { busy: () => busy }, update: { status: "idle" }, updating: false });
    stop = startAutoUpdate();
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it("downloads and swaps when nothing is going on", () => {
    update("available");
    vi.advanceTimersByTime(2000);
    expect(game.swapGame).toHaveBeenCalledTimes(1);
  });
  it("waits for the end of a battle and a quiet moment", () => {
    busy = true;
    update("available");
    expect(game.downloadGameUpdate).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    busy = false;
    window.dispatchEvent(new Event("keydown"));
    vi.advanceTimersByTime(QUIET - 1000);
    expect(game.swapGame).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3000);
    expect(game.swapGame).toHaveBeenCalledTimes(1);
  });
  it("leaves the game when a duel is asked for in the last moment", () => {
    update("ready");
    expect(useGame.getState().updating).toBe(true);
    busy = true;
    vi.advanceTimersByTime(1000);
    expect(game.swapGame).not.toHaveBeenCalled();
    expect(useGame.getState().updating).toBe(false);
  });
  it("a failed download three times, then it's asked; a game that can't tell is left alone", () => {
    game.downloadGameUpdate.mockImplementation((asks: boolean) => update("available", { asks }));
    update("available");
    vi.advanceTimersByTime(10 * 60_000);
    expect(game.downloadGameUpdate.mock.calls.map((c) => c[0] as boolean)).toEqual([false, false, true]);
    useGame.setState({ game: {} });
    update("ready");
    vi.advanceTimersByTime(60_000);
    expect(game.swapGame).not.toHaveBeenCalled();
  });
});
