import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The countdown with React's state and effect slots driven by hand, as in
// useFocusMode.test.js: each render() is one render plus its effects.
let slots, cursor, effects, queued;
vi.mock('react', () => ({
  useRef: init => { const i = cursor++; return slots[i] ??= { current: init }; },
  useEffect: (fn, deps) => {
    const i = cursor++, previous = effects[i];
    if (!previous || deps.some((value, index) => value !== previous.deps[index])) {
      queued.push(() => { previous?.cleanup?.(); effects[i] = { deps, cleanup: fn() }; });
    }
  },
}));
const { default: useEndTimeCountdown, secondsLeft, TICK_MS } = await import('./useEndTimeCountdown.js');
const { openHolds } = await import('../utils/backgroundTimers.js');

let seconds, running, throttling;
const setSeconds = (n) => { seconds = n; };
function useRender() {
  cursor = 0; queued = [];
  useEndTimeCountdown(seconds, setSeconds, running && seconds > 0);
  queued.forEach((effect) => effect());
}
const at = (iso) => vi.setSystemTime(new Date(iso));

beforeEach(() => {
  vi.useFakeTimers(); at('2026-12-22T09:00:00Z');
  slots = []; effects = []; seconds = 1500; running = false; throttling = [];
  vi.stubGlobal('window', { electronAPI: { setBackgroundThrottling: (allowed) => throttling.push(allowed) } });
  useRender();
});
afterEach(() => { effects.forEach((effect) => effect?.cleanup?.()); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('secondsLeft', () => {
  it('rounds up to whole seconds and stops at 0', () => {
    expect(secondsLeft(10_000, 0)).toBe(10);
    expect(secondsLeft(10_000, 1)).toBe(10);
    expect(secondsLeft(10_000, 1_000)).toBe(9);
    expect(secondsLeft(10_000, 10_000)).toBe(0);
    expect(secondsLeft(10_000, 99_000)).toBe(0);
  });
});

describe('useEndTimeCountdown', () => {
  it('counts down by the clock', async () => {
    running = true; useRender();
    await vi.advanceTimersByTimeAsync(1_000); useRender();
    expect(seconds).toBe(1499);
    await vi.advanceTimersByTimeAsync(60_000); useRender();
    expect(seconds).toBe(1439);
  });

  it('a slowed window loses no time: one late tick shows what is left (#2623)', async () => {
    running = true; useRender();
    // Hidden behind other apps: ninety seconds pass with no tick at all.
    at('2026-12-22T09:01:30Z');
    await vi.advanceTimersByTimeAsync(TICK_MS); useRender();
    expect(seconds).toBe(1410);
  });

  it('a pause keeps what was left at that moment, and resuming counts on from it', async () => {
    running = true; useRender();
    at('2026-12-22T09:01:00Z');
    running = false; useRender();
    expect(seconds).toBe(1440);
    at('2026-12-22T09:30:00Z');
    await vi.advanceTimersByTimeAsync(5_000); useRender();
    expect(seconds).toBe(1440);
    running = true; useRender();
    await vi.advanceTimersByTimeAsync(10_000); useRender();
    expect(seconds).toBe(1430);
  });

  it('a value set by anyone else while it runs moves the end to match', async () => {
    running = true; useRender();
    await vi.advanceTimersByTimeAsync(5_000); useRender();
    seconds = 300; useRender();
    await vi.advanceTimersByTimeAsync(1_000); useRender();
    expect(seconds).toBe(299);
  });

  it('reaches 0 and stops', async () => {
    seconds = 3; running = true; useRender();
    await vi.advanceTimersByTimeAsync(10_000); useRender();
    expect(seconds).toBe(0);
    expect(openHolds()).toBe(0);
  });

  it('holds full-speed timers in the desktop app only while it runs', async () => {
    expect(openHolds()).toBe(0);
    running = true; useRender();
    expect(openHolds()).toBe(1);
    expect(throttling).toEqual([false]);
    running = false; useRender();
    expect(openHolds()).toBe(0);
    expect(throttling).toEqual([false, true]);
  });
});
