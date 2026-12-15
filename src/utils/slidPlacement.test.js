import { describe, it, expect } from 'vitest';
import {
  slideNotice, taskPlacement, occurrencePlacement, findKept, keepInTasks, keepInRecurring, keptTaskId,
} from './slidPlacement.js';

// #2554: a slid placement says what it slid past and offers Keep.
const t = (key, vars = {}) => `${key}(${Object.entries(vars).map(([k, v]) => `${k}=${v}`).join(',')})`;
const DAY = '2026-12-15';
const polnisch = { start: 510, end: 600, label: 'Polnisch' };

describe('slideNotice', () => {
  it('names the obstacle, offers Undo, and Keep at the time asked for', () => {
    const toast = slideNotice({ obstacle: polnisch, requestedTime: '08:30', placedTime: '10:00', placement: taskPlacement('a', DAY) }, { t });
    expect(toast.message).toBe('timeline.slidPast(time=10:00,name=Polnisch)');
    expect(toast.actionable).toBe(true);
    expect(toast.keep).toEqual({ taskId: 'a', date: DAY, startTime: '08:30', placedTime: '10:00', timeLabel: '08:30' });
  });

  it('an obstacle with no name is a calendar event', () => {
    const toast = slideNotice({ obstacle: { start: 0, end: 30, label: ' ' }, requestedTime: '00:00', placedTime: '00:30', placement: taskPlacement('a', DAY) }, { t });
    expect(toast.message).toBe('timeline.slidPastUnnamed(time=00:30)');
  });

  it('times are shown in the user\'s clock, and the Keep step keeps the stored form', () => {
    const formatTime = (s) => `<${s}>`;
    const toast = slideNotice({ obstacle: polnisch, requestedTime: '08:30', placedTime: '10:00', placement: taskPlacement('a', DAY) }, { t, formatTime });
    expect(toast.message).toBe('timeline.slidPast(time=<10:00>,name=Polnisch)');
    expect(toast.keep).toMatchObject({ startTime: '08:30', placedTime: '10:00', timeLabel: '<08:30>' });
  });

  it('no Keep without a placement (a device calendar\'s event), or when nothing moved', () => {
    expect(slideNotice({ obstacle: polnisch, requestedTime: '08:30', placedTime: '10:00', placement: null }, { t }).keep).toBeUndefined();
    expect(slideNotice({ obstacle: polnisch, requestedTime: '10:00', placedTime: '10:00', placement: taskPlacement('a', DAY) }, { t }).keep).toBeUndefined();
  });
});

describe('Keep on a task row', () => {
  const keep = slideNotice({ obstacle: polnisch, requestedTime: '08:30', placedTime: '10:00', placement: taskPlacement('a', DAY) }, { t }).keep;
  const row = { id: 'a', title: 'Write', date: DAY, startTime: '10:00', duration: 60 };
  const other = { id: 'b', title: 'Other', date: DAY, startTime: '10:00', duration: 30 };

  it('moves the placed row to the time asked for, and nothing else', () => {
    const out = keepInTasks(keep)([row, other]);
    expect(out[0]).toMatchObject({ id: 'a', startTime: '08:30', date: DAY, duration: 60 });
    expect(out[1]).toBe(other);
    expect(findKept({ tasks: [row, other] }, keep)).toBe(row);
  });

  it('a row moved, made all-day or removed since is left as it is', () => {
    for (const since of [{ ...row, startTime: '11:00' }, { ...row, date: '2026-12-16' }, { ...row, isAllDay: true }]) {
      expect(findKept({ tasks: [since] }, keep)).toBeNull();
      expect(keepInTasks(keep)([since])[0]).toBe(since);
    }
    expect(findKept({ tasks: [] }, keep)).toBeNull();
  });

  it('does not touch the recurring series', () => {
    const series = [{ id: 'a', exceptions: { [DAY]: { startTime: '10:00' } } }];
    expect(keepInRecurring(keep)(series)).toBe(series);
    expect(keptTaskId(keep)).toBe('a');
  });
});

describe('Keep on a recurring occurrence', () => {
  const keep = slideNotice({ obstacle: polnisch, requestedTime: '08:30', placedTime: '10:00', placement: occurrencePlacement('s1', DAY) }, { t }).keep;
  const series = { id: 's1', title: 'Gym', exceptions: { [DAY]: { startTime: '10:00', isAllDay: false }, '2026-12-16': { startTime: '10:00' } }, lastModified: 'old' };

  it("moves that date's exception and stamps the series", () => {
    const [out] = keepInRecurring(keep, 'now')([series]);
    expect(out.exceptions[DAY]).toEqual({ startTime: '08:30', isAllDay: false });
    expect(out.exceptions['2026-12-16']).toBe(series.exceptions['2026-12-16']);
    expect(out.lastModified).toBe('now');
    expect(findKept({ recurringTasks: [series] }, keep)).toBe(series);
    expect(keptTaskId(keep)).toBe(`recurring-s1-${DAY}`);
  });

  it('an occurrence moved or deleted since is left as it is', () => {
    const moved = { ...series, exceptions: { [DAY]: { startTime: '11:00' } } };
    const deleted = { ...series, exceptions: { [DAY]: { startTime: '10:00', deleted: true } } };
    expect(findKept({ recurringTasks: [moved] }, keep)).toBeNull();
    expect(findKept({ recurringTasks: [deleted] }, keep)).toBeNull();
    expect(keepInRecurring(keep)([moved])[0]).toBe(moved);
  });

  it('does not touch task rows', () => {
    const tasks = [{ id: 's1', date: DAY, startTime: '10:00' }];
    expect(keepInTasks(keep)(tasks)).toBe(tasks);
  });
});
