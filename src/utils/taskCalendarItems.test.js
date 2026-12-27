import { describe, expect, it } from 'vitest';
import { clearsTaskCalendarUrl, isHeldByTaskCalendar, isSyncedTaskCalendarItem, taskCalendarRemoval } from './taskCalendarItems.js';
import { mergeTaskArrays } from '../mergeSync.js';
import { stampTimestamps } from './stampTimestamps.js';

const feedTask = (id, extra = {}) => ({ id, title: id, date: '2026-12-21', startTime: '09:00', duration: 15, isTaskCalendar: true, imported: true, importSource: 'sync', ...extra });
const fileTask = { id: 'file-1', title: 'From a file', isTaskCalendar: true, imported: true, importSource: 'file' };
const event = { id: 'evt-1', title: 'Standup', imported: true, importSource: 'sync' };
const mine = { id: 'mine-1', title: 'Write report' };

describe('isSyncedTaskCalendarItem', () => {
  it('is a task the task calendar feed imported, and nothing else', () => {
    expect(isSyncedTaskCalendarItem(feedTask('a'))).toBe(true);
    expect(isSyncedTaskCalendarItem(feedTask('b', { importSource: undefined }))).toBe(true);
    expect(isSyncedTaskCalendarItem(fileTask)).toBe(false);
    expect(isSyncedTaskCalendarItem(event)).toBe(false);
    expect(isSyncedTaskCalendarItem(mine)).toBe(false);
    expect(isSyncedTaskCalendarItem(undefined)).toBe(false);
  });
});

describe('isHeldByTaskCalendar (#2661)', () => {
  it("is the feed's own task: not a file's, nor a device calendar's row", () => {
    expect(isHeldByTaskCalendar(feedTask('a'))).toBe(true);
    expect(isHeldByTaskCalendar(fileTask)).toBe(false);
    expect(isHeldByTaskCalendar(feedTask('n', { importSource: undefined, nativeEventId: 'task-7' }))).toBe(false);
    expect(isHeldByTaskCalendar(event)).toBe(false);
    expect(isHeldByTaskCalendar(mine)).toBe(false);
  });
});

describe('taskCalendarRemoval', () => {
  it("tombstones the feed's tasks and keeps the tombstones already there", () => {
    const { removedIds, tombstones } = taskCalendarRemoval(
      [feedTask('a'), fileTask, event, mine, feedTask(7)],
      { old: '2026-12-01T00:00:00.000Z' },
      '2026-12-21T15:00:00.000Z',
    );
    expect(removedIds).toEqual(['a', '7']);
    expect(tombstones).toEqual({ old: '2026-12-01T00:00:00.000Z', a: '2026-12-21T15:00:00.000Z', 7: '2026-12-21T15:00:00.000Z' });
  });

  it('removes nothing when the feed imported nothing', () => {
    const before = { old: 'x' };
    const { removedIds, tombstones } = taskCalendarRemoval([mine, event], before, 'now');
    expect(removedIds).toEqual([]);
    expect(tombstones).toEqual(before);
    expect(tombstones).not.toBe(before);
  });
});

describe('clearsTaskCalendarUrl', () => {
  it('is true only when the field goes from an address to empty', () => {
    expect(clearsTaskCalendarUrl('https://calendar.google.com/x', '')).toBe(true);
    expect(clearsTaskCalendarUrl('https://calendar.google.com/x', '   ')).toBe(true);
    expect(clearsTaskCalendarUrl('https://calendar.google.com/x', 'https://calendar.google.com/')).toBe(false);
    expect(clearsTaskCalendarUrl('', '')).toBe(false);
    expect(clearsTaskCalendarUrl(undefined, '')).toBe(false);
    expect(clearsTaskCalendarUrl('', 'https://a.example')).toBe(false);
  });
});

// The two halves of the cloud merge that decide what happens next.
describe('after the URL is cleared, through the cloud merge', () => {
  const T0 = '2026-12-21T15:00:00.000Z'; // the tasks were cleared
  const T1 = '2026-12-21T16:00:00.000Z'; // the URL was added again

  it('the copy still on the server does not come back', () => {
    const remote = [{ ...feedTask('a'), lastModified: '2026-12-20T09:00:00.000Z' }];
    const { tombstones } = taskCalendarRemoval(remote, {}, T0);
    expect(mergeTaskArrays([], remote, tombstones).merged).toEqual([]);
  });

  it('adding the URL again brings the tasks back: their save stamp is newer than the tombstone', () => {
    const { tombstones } = taskCalendarRemoval([feedTask('a')], {}, T0);
    const reimported = stampTimestamps([feedTask('a')], [], T1);
    expect(reimported[0].lastModified).toBe(T1);
    expect(mergeTaskArrays(reimported, [], tombstones).merged.map((t) => t.id)).toEqual(['a']);
  });
});
