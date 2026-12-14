/**
 * How often the page's background polls run. Each poll is a request someone serves (the operator, the LSP, a CKB
 * node), so they run fast only while something is on its way (a payment, a trade, the screen that shows it), slowly
 * otherwise, and more slowly still in a tab nobody is looking at. A tab that comes back into view polls at once.
 */
export const FAST_MS = 4_000;
export const IDLE_MS = 30_000;
export const HIDDEN_MS = 60_000;

const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

/** The wait before the next poll. */
export function pace(busy: boolean): number {
  return hidden() ? HIDDEN_MS : busy ? FAST_MS : IDLE_MS;
}

/**
 * Runs `tick` over and over, waiting `delay()` after each run (read again every time, so a poll speeds up as soon
 * as something starts). One run at a time; `wake()` runs it now (an action that started something, a screen that
 * shows it), as does the tab coming back into view.
 */
/**
 * The timer the loops run on: the page's own (window.setTimeout), as the page's other timers. Where there is a
 * `window` without one (a test that stubs the window to keep background timers from firing), the loops stay idle and
 * run only when woken. Without any `window` (a plain script, a unit test), the global timer.
 */
function defaultSchedule(): ((f: () => void, ms: number) => unknown) | null {
  if (typeof window === "undefined") return (f, ms) => setTimeout(f, ms);
  const w = window as unknown as { setTimeout?: (f: () => void, ms: number) => unknown };
  return typeof w.setTimeout === "function" ? (f, ms) => w.setTimeout!(f, ms) : null;
}

export function loop(tick: () => Promise<unknown>, delay: () => number, schedule = defaultSchedule()) {
  let timer: unknown;
  const later = (f: () => void, ms: number) => {
    timer = schedule ? schedule(f, ms) : undefined;
  };
  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer as ReturnType<typeof setTimeout>);
  };
  let running = false;
  let again = false;
  const run = async () => {
    cancel();
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await tick();
    } catch {
      // A failed poll is tried again at the next one.
    } finally {
      running = false;
      if (again) {
        again = false;
        void run();
      } else later(() => void run(), delay());
    }
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => !hidden() && void run());
  later(() => void run(), delay());
  return { wake: () => void run() };
}
