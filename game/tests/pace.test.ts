// Background polls (pace.ts): fast while something moves, slow when idle, slower in a hidden tab, one run at a time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FAST_MS, HIDDEN_MS, IDLE_MS, loop, pace } from "../src/pace";

let visibility: "visible" | "hidden" = "visible";
const listeners: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  listeners.length = 0;
  vi.stubGlobal("document", {
    get visibilityState() {
      return visibility;
    },
    addEventListener: (_: string, f: () => void) => listeners.push(f),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("pace", () => {
  it("is fast while busy, slow when idle, slowest when hidden", () => {
    expect(pace(true)).toBe(FAST_MS);
    expect(pace(false)).toBe(IDLE_MS);
    visibility = "hidden";
    expect(pace(true)).toBe(HIDDEN_MS);
    expect(IDLE_MS).toBeGreaterThan(FAST_MS);
  });

  it("an idle loop polls 2 times a minute instead of 15, and speeds up as soon as something starts", async () => {
    let busy = false;
    const tick = vi.fn(async () => undefined);
    loop(tick, () => pace(busy));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tick).toHaveBeenCalledTimes(2);
    busy = true;
    await vi.advanceTimersByTimeAsync(IDLE_MS); // the wait already running ends, then fast
    tick.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tick.mock.calls.length).toBeGreaterThanOrEqual(14);
  });

  it("a hidden tab polls once a minute, and at once when it comes back into view", async () => {
    visibility = "hidden";
    const tick = vi.fn(async () => undefined);
    loop(tick, () => pace(true));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(tick).toHaveBeenCalledTimes(2);
    visibility = "visible";
    listeners.forEach((f) => f());
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(3);
  });

  it("wake() runs it now; never two runs at once (a wake during a run runs once more after it)", async () => {
    let active = 0;
    let most = 0;
    const tick = vi.fn(async () => {
      most = Math.max(most, ++active);
      await new Promise((r) => setTimeout(r, 1000));
      active--;
    });
    const l = loop(tick, () => IDLE_MS);
    l.wake();
    l.wake();
    l.wake();
    await vi.advanceTimersByTimeAsync(2500);
    expect(most).toBe(1);
    expect(tick).toHaveBeenCalledTimes(2);
  });

  it("a tick that throws does not stop the loop", async () => {
    const tick = vi.fn(async () => {
      throw new Error("RPC hiccup");
    });
    loop(tick, () => FAST_MS);
    await vi.advanceTimersByTimeAsync(FAST_MS * 3 + 10);
    expect(tick).toHaveBeenCalledTimes(3);
  });
});
