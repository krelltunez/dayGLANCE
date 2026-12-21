import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create } from 'react-test-renderer';
import useHabits from './useHabits.js';

// Node 25 defines a localStorage of its own that has no getItem without
// --localstorage-file, so stub unless a working one is already there.
if (typeof globalThis.localStorage?.getItem !== 'function') {
  delete globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear(), key: () => null, length: 0 };
}

// No DOM here: the hook's effects only look for the native health bridge on
// window and listen for keys on document.
if (typeof globalThis.window === 'undefined') globalThis.window = new EventTarget();
if (typeof globalThis.document === 'undefined') globalThis.document = new EventTarget();

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

let api;
function Harness() {
  api = useHabits({ playUISound: vi.fn(), hrOwnerRef: { current: null } });
  return null;
}
const mount = () => { act(() => { create(<Harness />); }); };
const stamps = () => JSON.parse(localStorage.getItem('day-planner-habit-log-timestamps') || '{}');

beforeEach(() => {
  localStorage.clear();
  mount();
});

describe('useHabits: a past day (#2608)', () => {
  it("sets a past day's count and stamps that day for the sync merge", () => {
    act(() => api.setHabitLogs({ '2026-12-20': { water: 3 } }));
    act(() => api.setHabitCountOn('2026-12-20', 'read', 1));
    expect(api.habitLogs['2026-12-20']).toEqual({ water: 3, read: 1 });
    expect(stamps()).toHaveProperty(['2026-12-20:read']);
  });

  it('never stores a count below zero', () => {
    act(() => api.setHabitCountOn('2026-12-20', 'read', -1));
    expect(api.habitLogs['2026-12-20'].read).toBe(0);
  });

  it("leaves today's count alone, and setHabitCount still writes today", () => {
    const today = ymd(new Date());
    act(() => api.setHabitCountOn('2026-12-20', 'read', 1));
    expect(api.habitLogs[today]).toBeUndefined();
    act(() => api.setHabitCount('read', 2));
    expect(api.habitLogs[today]).toEqual({ read: 2 });
    expect(api.habitLogs['2026-12-20']).toEqual({ read: 1 });
    expect(stamps()).toHaveProperty([`${today}:read`]);
  });
});
