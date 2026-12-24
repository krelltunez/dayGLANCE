import { describe, expect, it } from 'vitest';
import {
  MISSED_TASK_RETENTION_DAYS, MISSED_TEXT_MAX, mergeMissedTasks, missedTaskCutoff, missedTaskKey, missedTasksEqual,
  normalizeMissedTasks, overtakenMissedTasks, pruneMissedTasks, recordMissedTask, removeMissedTask,
} from '../src/missedTasks.js';

const DAY = '2026-12-08';
const CUTOFF = '2025-12-24';
const T1 = '2026-12-10T09:00:00.000Z';
const T2 = '2026-12-10T10:00:00.000Z';
const T3 = '2026-12-10T11:00:00.000Z';
const row = (extra = {}) => ({
  taskId: 'c1', date: DAY, title: 'Call the bank', color: 'bg-blue-600', projectId: null,
  plan: { startTime: '14:00', duration: 15, isAllDay: false }, at: T1, updatedAt: T1, ...extra,
});
const KEY = missedTaskKey('c1', DAY);
const one = (extra) => ({ [KEY]: row(extra) });
const merge = (a, b) => mergeMissedTasks(a, b, CUTOFF);

describe('a row', () => {
  it('is recorded under its task and day, its id as text', () => {
    const map = recordMissedTask({}, row({ taskId: 17, reason: '  no time ', updatedAt: undefined }), CUTOFF);
    expect(map).toEqual({ [`17|${DAY}`]: { ...row({ taskId: '17' }), reason: 'no time' } });
  });

  it('with no start is an all-day row; text too long for a label is cut', () => {
    const [r] = Object.values(recordMissedTask({}, row({ plan: { duration: 30 }, title: 'x'.repeat(900) }), CUTOFF));
    expect(r.plan).toEqual({ startTime: null, duration: 30, isAllDay: true });
    expect(r.title).toHaveLength(MISSED_TEXT_MAX);
  });

  it('that is not one, or sits under another key, is dropped', () => {
    expect(normalizeMissedTasks({ x: 1, [KEY]: { taskId: 'c1' }, [`c2|${DAY}`]: row() })).toEqual({});
    expect(normalizeMissedTasks([row()])).toEqual({});
    expect(mergeMissedTasks(null, 'x', CUTOFF)).toEqual({});
  });

  it('removed is a tombstone without its text, and recorded again outranks it on a clock that runs behind', () => {
    const removed = removeMissedTask(one({ reason: 'private' }), KEY, T2, CUTOFF);
    expect(removed[KEY]).toEqual({ taskId: 'c1', date: DAY, at: T1, updatedAt: T2, deleted: true });
    expect(removeMissedTask(removed, KEY, T3, CUTOFF)).toBe(removed);
    const again = recordMissedTask(removed, row(), CUTOFF);
    expect(again[KEY].deleted).toBeUndefined();
    expect(merge(removed, again)[KEY].title).toBe('Call the bank');
  });

  it('removed on a clock that runs behind still outranks the row', () => {
    const removed = removeMissedTask(one({ updatedAt: T3 }), KEY, T1, CUTOFF);
    expect(merge(one({ updatedAt: T3 }), removed)[KEY].deleted).toBe(true);
  });
});

describe('the merge', () => {
  it('keeps both devices\' misses, and the newer copy of one, in either order', () => {
    const other = { [`c2|${DAY}`]: row({ taskId: 'c2' }) };
    expect(Object.keys(merge(one(), other)).sort()).toEqual([KEY, `c2|${DAY}`]);
    const newer = one({ title: 'Ring the bank', updatedAt: T2 });
    expect(merge(one(), newer)).toEqual(newer);
    expect(merge(newer, one())).toEqual(newer);
  });

  it('on equal stamps a removal wins, and otherwise the same copy wins from both sides', () => {
    const gone = { [KEY]: { taskId: 'c1', date: DAY, at: T1, updatedAt: T1, deleted: true } };
    expect(merge(one(), gone)[KEY].deleted).toBe(true);
    expect(merge(gone, one())[KEY].deleted).toBe(true);
    const a = one({ reason: 'overslept' });
    const b = one({ reason: 'no time' });
    expect(merge(a, b)).toEqual(merge(b, a));
    expect(merge(merge(a, b), b)).toEqual(merge(a, b));
  });

  it('returns the local map itself when nothing changes, whatever order the fields are in', () => {
    const local = one();
    expect(merge(local, one())).toBe(local);
    expect(merge(local, {})).toBe(local);
    const { title, ...rest } = row();
    expect(missedTasksEqual(local, { [KEY]: { ...rest, title } })).toBe(true);
    expect(missedTasksEqual(local, one({ reason: 'x' }))).toBe(false);
  });

  it('drops rows past the window from both sides, removed ones included', () => {
    const old = (deleted) => ({ [`o|2025-12-23`]: row({ taskId: 'o', date: '2025-12-23', deleted }) });
    expect(merge(old(false), one())).toEqual(one());
    expect(merge(one(), old(true))).toEqual(one());
    expect(recordMissedTask({}, row({ date: '2025-12-23' }), CUTOFF)).toEqual({});
    expect(pruneMissedTasks({ [`c1|${CUTOFF}`]: row({ date: CUTOFF }) }, CUTOFF)).toHaveProperty(`c1|${CUTOFF}`);
  });

  it('prunes at a UTC day, so two devices cut at the same one', () => {
    expect(MISSED_TASK_RETENTION_DAYS).toBe(365);
    expect(missedTaskCutoff(Date.parse('2026-12-24T00:00:01Z'))).toBe('2025-12-24');
    expect(missedTaskCutoff(Date.parse('2026-12-24T23:59:59Z'))).toBe('2025-12-24');
  });
});

describe('a miss overtaken by its own task', () => {
  it('goes when the task is back and newer, and stays while the copy here is only behind', () => {
    expect(overtakenMissedTasks(one(), [{ id: 'c1', lastModified: T2 }])).toEqual([KEY]);
    expect(overtakenMissedTasks(one(), [{ id: 'c1', lastModified: '2026-12-08T10:00:00.000Z' }])).toEqual([]);
    expect(overtakenMissedTasks(one(), [{ id: 'c1' }, { id: 'c2', lastModified: T3 }])).toEqual([]);
    expect(overtakenMissedTasks(removeMissedTask(one(), KEY, T1, CUTOFF), [{ id: 'c1', lastModified: T3 }])).toEqual([]);
  });
});
