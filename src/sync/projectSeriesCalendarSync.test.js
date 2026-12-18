import { describe, it, expect } from 'vitest';
import { mergeSyncData } from '../mergeSync.js';
import { shredState, reassembleState, applyRemoteEntity } from '@glance-apps/dayglance-vault';
import { liveSeriesModes } from '../utils/calendarFilter.js';

// A repeating project's setting "On the calendar" (`seriesOnCalendar`:
// 'summary' or 'hidden', utils/calendarFilter.js) rides the project row whole
// on both tiers, like its task order (projectTaskSortSync.test.js): the newer
// row wins and brings the setting, or its absence once it is back to each task.

const OLD = '2026-12-17T10:00:00.000Z';
const NEW = '2026-12-18T10:00:00.000Z';
const cadence = { type: 'daily', startDate: '2026-12-01' };
const base = (projects) => ({
  tasks: [], unscheduledTasks: [], recycleBin: [], recurringTasks: [],
  completedTaskUids: [], deletedTaskIds: {},
  goals: [], deletedGoalIds: {}, projects, deletedProjectIds: {},
});
const row = (updatedAt, extra = {}) => ({ id: 'p1', title: 'Chores', status: 'active', recurrence: cadence, updatedAt, ...extra });
const wire = (rows) => rows.map((r) => JSON.parse(JSON.stringify(r)));

describe('file tier (mergeSyncData)', () => {
  it('set to one chip a day later on one device, it reaches the other, whichever side merges', () => {
    const local = base([row(OLD)]);
    const remote = base([row(NEW, { seriesOnCalendar: 'summary' })]);
    expect(mergeSyncData(local, remote).data.projects[0].seriesOnCalendar).toBe('summary');
    expect(mergeSyncData(remote, local).data.projects[0].seriesOnCalendar).toBe('summary');
  });

  it('back to each task later, the series show again', () => {
    const local = base([row(NEW)]);
    const remote = base([row(OLD, { seriesOnCalendar: 'summary' })]);
    expect(mergeSyncData(local, remote).data.projects[0]).not.toHaveProperty('seriesOnCalendar');
    expect(mergeSyncData(remote, local).data.projects[0]).not.toHaveProperty('seriesOnCalendar');
  });
});

describe('vault tier', () => {
  it('shred → wire → reassemble brings the row back with its setting', () => {
    const back = reassembleState(wire(shredState(base([row(NEW, { seriesOnCalendar: 'summary' })]))));
    expect(back.projects[0].seriesOnCalendar).toBe('summary');
    expect([...liveSeriesModes(back.projects)]).toEqual([['p1', 'summary']]);
  });

  // The form sets each task by writing `seriesOnCalendar: undefined`, which
  // the wire drops, so "on" travels as a row without the field.
  it('back to each task, the pushed row has no field, and applying it on another device shows the series there', () => {
    const [pushed] = wire(shredState(base([{ ...row(NEW, { seriesOnCalendar: 'summary' }), seriesOnCalendar: undefined }])));
    expect(pushed.entity.value).not.toHaveProperty('seriesOnCalendar');
    const other = base([row(OLD, { seriesOnCalendar: 'summary' })]);
    applyRemoteEntity(other, pushed.entity);
    expect(other.projects[0]).not.toHaveProperty('seriesOnCalendar');
    expect(liveSeriesModes(other.projects).size).toBe(0);
  });
});
