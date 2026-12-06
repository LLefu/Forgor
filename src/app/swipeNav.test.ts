import { describe, expect, it } from "vitest";
import { COOLDOWN, GESTURE_GAP, SWIPE_DISTANCE, idle, swipeStep, type SwipeState, type WheelInput } from "./swipeNav";

const base: Omit<WheelInput, "dx" | "dy" | "time"> = { modified: false, scrollsSideways: false, canBack: true, canForward: true };

/** Runs wheel events (dx, dy) 16 ms apart; returns the last result and every place it went. */
function run(events: [number, number][], opts: Partial<WheelInput> = {}, start = 1000) {
  let state: SwipeState = idle();
  const went: string[] = [];
  let progress = 0;
  events.forEach(([dx, dy], i) => {
    const r = swipeStep(state, { ...base, ...opts, dx, dy, time: start + i * 16 });
    state = r.state;
    progress = r.progress;
    if (r.go) went.push(r.go);
  });
  return { state, went, progress };
}

const swipe = (dx: number, n: number) => Array.from({ length: n }, () => [dx, 0] as [number, number]);

describe("swipeStep", () => {
  it("goes back on a swipe to the right (negative dx) past the distance, once", () => {
    // Momentum keeps coming after it went: the same gesture, nothing more.
    expect(run(swipe(-20, 30)).went).toEqual(["back"]);
  });

  it("goes forward the other way", () => {
    expect(run(swipe(20, 10)).went).toEqual(["forward"]);
  });

  it("only builds up below the distance", () => {
    const r = run(swipe(-10, 5));
    expect(r.went).toEqual([]);
    expect(r.progress).toBeCloseTo(-50 / SWIPE_DISTANCE);
  });

  it("ignores vertical scrolling, also when it drifts sideways later", () => {
    expect(run([[1, -12], ...swipe(-30, 10)]).went).toEqual([]);
  });

  it("leaves sideways scrollers, pinch zoom and Shift+wheel alone", () => {
    expect(run(swipe(-30, 10), { scrollsSideways: true }).went).toEqual([]);
    expect(run(swipe(-30, 10), { modified: true }).went).toEqual([]);
  });

  it("does nothing where there is nowhere to go", () => {
    expect(run(swipe(-30, 10), { canBack: false }).went).toEqual([]);
    expect(run(swipe(30, 10), { canForward: false }).went).toEqual([]);
  });

  it("momentum that stalls past the gap right after going doesn't go again", () => {
    let state = idle();
    const went: string[] = [];
    for (const time of [0, 16, 32, 48, 48 + GESTURE_GAP + 50, 64 + GESTURE_GAP + 50, 80 + GESTURE_GAP + 50, 96 + GESTURE_GAP + 50]) {
      const r = swipeStep(state, { ...base, dx: -40, dy: 0, time: time + 1000 });
      state = r.state;
      if (r.go) went.push(r.go);
    }
    expect(went).toEqual(["back"]);
  });

  it("a pause after the cooldown starts a new gesture", () => {
    let state = idle();
    const went: string[] = [];
    const later = 48 + COOLDOWN + 1;
    for (const time of [0, 16, 32, 48, later, later + 16, later + 32, later + 48]) {
      const r = swipeStep(state, { ...base, dx: -40, dy: 0, time: time + 1000 });
      state = r.state;
      if (r.go) went.push(r.go);
    }
    expect(went).toEqual(["back", "back"]);
  });
});
