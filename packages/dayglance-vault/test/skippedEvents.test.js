// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  skippedEventKey, skippedEventCutoff, normalizeSkippedEvents, pruneSkippedEvents,
  mergeSkippedEvents, skippedEventsEqual, isSkippedKey, markSkippedEvent,
  SKIPPED_EVENT_RETENTION_DAYS,
} from '../src/skippedEvents.js';

const CUTOFF = '2026-10-01';
const on = (at) => ({ skipped: true, at });
const off = (at) => ({ skipped: false, at });
const K = '2026-12-15|09:30|Standup';

describe('skippedEventKey', () => {
  it('is the date, start and title, whatever device and transport read the event', () => {
    const feed = { id: 'ics-abc-2026-12-15', icalUid: 'abc', date: '2026-12-15', startTime: '09:30', title: 'Standup', imported: true };
    const native = { id: 'native-cal-77-2026-12-15', nativeEventId: '77', date: '2026-12-15', startTime: '09:30', title: '  Standup ', imported: true };
    expect(skippedEventKey(feed)).toBe(K);
    expect(skippedEventKey(native)).toBe(K);
  });

  it('collapses runs of white space in the title', () => {
    expect(skippedEventKey({ date: '2026-12-15', startTime: '09:30', title: 'Team   standup\n' })).toBe('2026-12-15|09:30|Team standup');
  });

  it('ends with the member under multi-user', () => {
    expect(skippedEventKey({ date: '2026-12-15', startTime: '09:30', title: 'Standup' }, 'u1')).toBe(`${K}|@u1`);
  });

  it('is null for what cannot be skipped', () => {
    expect(skippedEventKey({ date: '2026-12-15', startTime: '09:30', title: 'x', isAllDay: true })).toBeNull();
    expect(skippedEventKey({ date: '2026-12-15', title: 'x' })).toBeNull();
    expect(skippedEventKey({ date: 'soon', startTime: '09:30', title: 'x' })).toBeNull();
    expect(skippedEventKey(null)).toBeNull();
  });
});

describe('mergeSkippedEvents', () => {
  it('keeps the newer stamp per key and unions different keys', () => {
    const local = { [K]: on('2026-12-14T10:00:00Z'), '2026-12-16|10:00|A': on('2026-12-14T09:00:00Z') };
    const remote = { [K]: off('2026-12-14T11:00:00Z'), '2026-12-17|10:00|B': on('2026-12-14T09:00:00Z') };
    const merged = mergeSkippedEvents(local, remote, CUTOFF);
    expect(merged[K]).toEqual(off('2026-12-14T11:00:00Z'));
    expect(Object.keys(merged).sort()).toEqual([K, '2026-12-16|10:00|A', '2026-12-17|10:00|B'].sort());
  });

  it('an un-skip propagates: it is an entry, not a deletion', () => {
    const merged = mergeSkippedEvents({ [K]: on('2026-12-14T10:00:00Z') }, { [K]: off('2026-12-14T10:05:00Z') }, CUTOFF);
    expect(isSkippedKey(merged, K)).toBe(false);
  });

  it('is order-independent, a skip winning an equal stamp', () => {
    const a = { [K]: on('2026-12-14T10:00:00Z') };
    const b = { [K]: off('2026-12-14T10:00:00Z') };
    expect(mergeSkippedEvents(a, b, CUTOFF)).toEqual(mergeSkippedEvents(b, a, CUTOFF));
    expect(isSkippedKey(mergeSkippedEvents(b, a, CUTOFF), K)).toBe(true);
  });

  it('is idempotent', () => {
    const a = { [K]: on('2026-12-14T10:00:00Z') };
    const b = { '2026-12-16|10:00|A': off('2026-12-14T10:00:00Z') };
    const once = mergeSkippedEvents(a, b, CUTOFF);
    expect(mergeSkippedEvents(once, b, CUTOFF)).toEqual(once);
    expect(mergeSkippedEvents(once, once, CUTOFF)).toEqual(once);
  });

  it('returns the local map itself when nothing changes', () => {
    const local = { [K]: on('2026-12-14T10:00:00Z') };
    expect(mergeSkippedEvents(local, { [K]: on('2026-12-14T09:00:00Z') }, CUTOFF)).toBe(local);
    expect(mergeSkippedEvents(local, {}, CUTOFF)).toBe(local);
  });

  it('drops entries older than the cutoff on both sides', () => {
    const old = '2026-09-30|09:00|Old';
    const merged = mergeSkippedEvents({ [old]: on('2026-09-29T00:00:00Z') }, { [K]: on('2026-12-14T10:00:00Z'), '2026-09-01|08:00|Older': on('2026-09-01T00:00:00Z') }, CUTOFF);
    expect(Object.keys(merged)).toEqual([K]);
  });

  it('reads garbage as nothing', () => {
    expect(mergeSkippedEvents(null, 'x', CUTOFF)).toEqual({});
    expect(normalizeSkippedEvents({ nodate: on('x'), [K]: { skipped: 'yes' } })).toEqual({});
  });
});

describe('markSkippedEvent and the window', () => {
  it('marks and unmarks with a stamp', () => {
    const m1 = markSkippedEvent({}, K, true, '2026-12-14T10:00:00Z', CUTOFF);
    expect(isSkippedKey(m1, K)).toBe(true);
    const m2 = markSkippedEvent(m1, K, false, '2026-12-14T10:01:00Z', CUTOFF);
    expect(m2[K]).toEqual(off('2026-12-14T10:01:00Z'));
  });

  it('cuts off at the UTC day the retention window starts', () => {
    const now = Date.parse('2026-12-15T23:59:00Z');
    const d = new Date(Date.parse('2026-12-15T00:00:00Z') - SKIPPED_EVENT_RETENTION_DAYS * 86400000).toISOString().slice(0, 10);
    expect(skippedEventCutoff(now)).toBe(d);
    expect(pruneSkippedEvents({ [`${d}|09:00|x`]: on('z') }, d)).toEqual({ [`${d}|09:00|x`]: on('z') });
  });

  it('compares maps by entry', () => {
    expect(skippedEventsEqual({ [K]: on('2026-12-14T10:00:00Z') }, { [K]: on('2026-12-14T10:00:00.000Z') })).toBe(true);
    expect(skippedEventsEqual({ [K]: on('2026-12-14T10:00:00Z') }, { [K]: off('2026-12-14T10:00:00Z') })).toBe(false);
  });
});
