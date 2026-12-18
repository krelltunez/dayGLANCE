import { describe, it, expect } from 'vitest';
import { mergeSyncData } from '../mergeSync.js';
import { shredState, reassembleState, applyRemoteEntity } from '@glance-apps/dayglance-vault';
import { liveSeriesOffProjectIds } from '../utils/calendarFilter.js';

// A repeating project's switch "Show its repeating tasks on the calendar"
// (`hideSeriesOnCalendar`, utils/calendarFilter.js) rides the project row whole
// on both tiers, like its task order (projectTaskSortSync.test.js): the newer
// row wins and brings the setting, or its absence once it was turned back on.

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
  it('turned off later on one device, it reaches the other, whichever side merges', () => {
    const local = base([row(OLD)]);
    const remote = base([row(NEW, { hideSeriesOnCalendar: true })]);
    expect(mergeSyncData(local, remote).data.projects[0].hideSeriesOnCalendar).toBe(true);
    expect(mergeSyncData(remote, local).data.projects[0].hideSeriesOnCalendar).toBe(true);
  });

  it('turned back on later, the series show again', () => {
    const local = base([row(NEW)]);
    const remote = base([row(OLD, { hideSeriesOnCalendar: true })]);
    expect(mergeSyncData(local, remote).data.projects[0]).not.toHaveProperty('hideSeriesOnCalendar');
    expect(mergeSyncData(remote, local).data.projects[0]).not.toHaveProperty('hideSeriesOnCalendar');
  });
});

describe('vault tier', () => {
  it('shred → wire → reassemble brings the row back with the switch off', () => {
    const back = reassembleState(wire(shredState(base([row(NEW, { hideSeriesOnCalendar: true })]))));
    expect(back.projects[0].hideSeriesOnCalendar).toBe(true);
    expect([...liveSeriesOffProjectIds(back.projects)]).toEqual(['p1']);
  });

  // The form turns it on by writing `hideSeriesOnCalendar: undefined`, which
  // the wire drops, so "on" travels as a row without the field.
  it('turned on, the pushed row has no field, and applying it on another device shows the series there', () => {
    const [pushed] = wire(shredState(base([{ ...row(NEW, { hideSeriesOnCalendar: true }), hideSeriesOnCalendar: undefined }])));
    expect(pushed.entity.value).not.toHaveProperty('hideSeriesOnCalendar');
    const other = base([row(OLD, { hideSeriesOnCalendar: true })]);
    applyRemoteEntity(other, pushed.entity);
    expect(other.projects[0]).not.toHaveProperty('hideSeriesOnCalendar');
    expect(liveSeriesOffProjectIds(other.projects).size).toBe(0);
  });
});
