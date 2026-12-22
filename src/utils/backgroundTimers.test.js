import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdTimersAwake, openHolds } from './backgroundTimers.js';

let calls;
beforeEach(() => {
  calls = [];
  vi.stubGlobal('window', { electronAPI: { setBackgroundThrottling: (allowed) => calls.push(allowed) } });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('holdTimersAwake (#2623)', () => {
  it('turns throttling off at the first hold and back on at the last release', () => {
    const a = holdTimersAwake();
    const b = holdTimersAwake();
    expect(calls).toEqual([false]);
    a();
    expect(calls).toEqual([false]);
    b();
    expect(calls).toEqual([false, true]);
    expect(openHolds()).toBe(0);
  });

  it('a release called twice counts once', () => {
    const a = holdTimersAwake();
    const b = holdTimersAwake();
    a(); a();
    expect(openHolds()).toBe(1);
    b();
    expect(openHolds()).toBe(0);
  });

  it('does nothing without the desktop bridge', () => {
    vi.stubGlobal('window', {});
    const release = holdTimersAwake();
    release();
    expect(openHolds()).toBe(0);
  });
});
