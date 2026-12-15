import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SKIPPED_EVENTS_STORAGE_KEY } from '@glance-apps/dayglance-vault';

// Single-useState harness (the same as useDayWindows.test.js): the hook keeps
// its state in one useState, so a box that applies functional updates lets
// each call see the current state without a renderer.
let box;
let initialized;
vi.mock('react', () => ({
  useState: (init) => {
    if (!initialized) {
      box = typeof init === 'function' ? init() : init;
      initialized = true;
    }
    return [box, (up) => { box = typeof up === 'function' ? up(box) : up; }];
  },
  useCallback: (fn) => fn,
  useRef: (init) => ({ current: init }),
}));

const schedulePush = vi.fn();
vi.mock('../sync/dirtyTracker.js', () => ({
  schedulePush: (...args) => schedulePush(...args),
}));

const { default: useSkippedEvents, isSkippableEvent } = await import('./useSkippedEvents.js');

const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const event = (extra = {}) => ({ id: `ics-standup-${day(1)}`, imported: true, title: 'Standup', date: day(1), startTime: '09:30', duration: 30, ...extra });

describe('useSkippedEvents', () => {
  let store;

  beforeEach(() => {
    initialized = false;
    box = undefined;
    store = new Map();
    schedulePush.mockClear();
    globalThis.localStorage = {
      getItem: vi.fn((k) => (store.has(k) ? store.get(k) : null)),
      setItem: vi.fn((k, v) => store.set(k, v)),
      removeItem: vi.fn((k) => store.delete(k)),
    };
  });

  afterEach(() => {
    delete globalThis.localStorage;
  });

  it('marks an event, persists the mark, and pushes it to the vault', () => {
    useSkippedEvents().setEventSkipped(event(), true);
    expect(useSkippedEvents().isEventSkipped(event())).toBe(true);
    const stored = JSON.parse(store.get(SKIPPED_EVENTS_STORAGE_KEY));
    expect(Object.values(stored)).toEqual([{ skipped: true, at: expect.any(String) }]);
    expect(schedulePush).toHaveBeenCalledTimes(1);
  });

  it('marks one occurrence: the same event on another day, or moved, is not skipped', () => {
    useSkippedEvents().setEventSkipped(event(), true);
    const { isEventSkipped } = useSkippedEvents();
    expect(isEventSkipped(event({ date: day(2) }))).toBe(false);
    expect(isEventSkipped(event({ startTime: '10:00' }))).toBe(false);
  });

  it('the same occurrence read through the device calendar is skipped too', () => {
    useSkippedEvents().setEventSkipped(event(), true);
    expect(useSkippedEvents().isEventSkipped(event({ id: 'native-cal-9', nativeEventId: '9', icalUid: undefined }))).toBe(true);
  });

  it('unmarking keeps a stamped entry, so the un-skip travels', () => {
    useSkippedEvents().setEventSkipped(event(), true);
    useSkippedEvents().setEventSkipped(event(), false);
    expect(useSkippedEvents().isEventSkipped(event())).toBe(false);
    expect(Object.values(useSkippedEvents().skippedEvents)).toEqual([{ skipped: false, at: expect.any(String) }]);
  });

  it('skips only timed calendar events', () => {
    expect(isSkippableEvent(event())).toBe(true);
    expect(isSkippableEvent(event({ imported: false }))).toBe(false);
    expect(isSkippableEvent(event({ isTaskCalendar: true }))).toBe(false);
    expect(isSkippableEvent(event({ isAllDay: true }))).toBe(false);
    useSkippedEvents().setEventSkipped(event({ isTaskCalendar: true }), true);
    expect(store.has(SKIPPED_EVENTS_STORAGE_KEY)).toBe(false);
  });

  it('is per member under multi-user', () => {
    useSkippedEvents({ scopeId: 'me' }).setEventSkipped(event(), true);
    expect(useSkippedEvents({ scopeId: 'me' }).isEventSkipped(event())).toBe(true);
    expect(useSkippedEvents({ scopeId: 'partner' }).isEventSkipped(event())).toBe(false);
    expect(useSkippedEvents().isEventSkipped(event())).toBe(false);
  });

  it('merges a pulled map without pushing, and keeps a newer local mark', () => {
    useSkippedEvents().setEventSkipped(event(), true);
    schedulePush.mockClear();
    const [key] = Object.keys(useSkippedEvents().skippedEvents);
    const other = `${day(3)}|08:00|Gym`;
    useSkippedEvents().applyRemoteSkippedEvents({
      [key]: { skipped: false, at: '2020-01-01T00:00:00Z' },
      [other]: { skipped: true, at: new Date().toISOString() },
    });
    const { skippedEvents, isEventSkipped } = useSkippedEvents();
    expect(isEventSkipped(event())).toBe(true);
    expect(skippedEvents[other].skipped).toBe(true);
    expect(JSON.parse(store.get(SKIPPED_EVENTS_STORAGE_KEY))[other].skipped).toBe(true);
    expect(schedulePush).not.toHaveBeenCalled();
  });

  it('reads the stored map at start, dropping what is past the window', () => {
    store.set(SKIPPED_EVENTS_STORAGE_KEY, JSON.stringify({
      [`${day(1)}|09:30|Standup`]: { skipped: true, at: '2026-12-01T00:00:00Z' },
      '2001-01-01|09:30|Old': { skipped: true, at: '2001-01-01T00:00:00Z' },
    }));
    const { skippedEvents, isEventSkipped } = useSkippedEvents();
    expect(isEventSkipped(event())).toBe(true);
    expect(Object.keys(skippedEvents)).toHaveLength(1);
  });
});
