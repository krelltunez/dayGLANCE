import { describe, expect, it } from 'vitest';
import { seriesDate, seriesInstance } from './seriesInstance.js';
import { applyRecurringInstanceEdit } from './recurringInstanceEdit.js';
import { recurringTaskInstance } from './expandRecurringTasks.js';

// The day a list that shows a series once shows it on, and the occurrence it
// hands the editor (#2565 follow-up). The owner's case: a project task made
// to repeat every year on 1 January, assigned to Jason, opened from the
// project card on 16 December.
const TODAY = '2026-12-16';
const yearly = {
  id: 'y', title: 'Update financial planning spreadsheet', projectId: 'p', isAllDay: true, startTime: '00:00', duration: 60,
  color: 'bg-pink-500', recurrence: { type: 'yearly', startDate: '2026-01-01' }, completedDates: [], exceptions: {},
  notes: '', subtasks: [], assignedUserSyncIds: ['jason'], createdAt: '2026-12-16T18:14:00.000Z',
};
const daily = { ...yearly, id: 'd', recurrence: { type: 'daily', startDate: '2026-12-01' }, completedDates: [TODAY] };

describe('seriesDate', () => {
  it('is today when the series occurs today', () => {
    expect(seriesDate(daily, TODAY)).toBe(TODAY);
  });

  it('is the next day it occurs when it does not occur today', () => {
    expect(seriesDate(yearly, TODAY)).toBe('2027-01-01');
  });

  it('passes over a skipped occurrence', () => {
    const skipped = { ...yearly, exceptions: { '2027-01-01': { skipped: true } } };
    expect(seriesDate(skipped, TODAY)).toBe('2028-01-01');
  });

  it('is today for a series with nothing ahead', () => {
    const ended = { ...yearly, recurrence: { ...yearly.recurrence, endDate: '2026-06-30' } };
    expect(seriesDate(ended, TODAY)).toBe(TODAY);
  });
});

describe('seriesInstance', () => {
  // MUTATION: build the instance by hand again, without the assignment, and this fails.
  it('is the timeline\'s instance: the assignment, its creation and an occurrence\'s own override', () => {
    const { instance, occurs } = seriesInstance(yearly, '2027-01-01');
    expect(occurs).toBe(true);
    expect(instance).toEqual(recurringTaskInstance(yearly, '2027-01-01'));
    expect(instance).toMatchObject({ id: 'recurring-y-2027-01-01', date: '2027-01-01', assignedUserSyncIds: ['jason'], createdAt: yearly.createdAt });
    const own = { ...yearly, exceptions: { '2027-01-01': { assignedUserSyncIds: ['maggie'] } } };
    expect(seriesInstance(own, '2027-01-01').instance.assignedUserSyncIds).toEqual(['maggie']);
  });

  it('is completed only on a day it occurs', () => {
    expect(seriesInstance(daily, TODAY).instance.completed).toBe(true);
    const stray = { ...yearly, completedDates: [TODAY] };
    expect(seriesInstance(stray, TODAY)).toMatchObject({ occurs: false, instance: { completed: false } });
  });
});

// The save the editor makes of the occurrence it was opened on, unchanged
// (saveMobileEditTaskFrom's occurrence branch, which passes the pattern back).
const saveUnchanged = (template, dateStr) => applyRecurringInstanceEdit(template, {
  dateStr,
  edit: { title: template.title, startTime: '00:00', duration: template.duration, isAllDay: true, color: template.color, assignedUserSyncIds: template.assignedUserSyncIds },
  scope: 'this', projectId: template.projectId, recurrence: { ...template.recurrence }, now: '2026-12-16T19:00:00.000Z', defaultColor: 'bg-blue-500',
});

describe('opening the series from its row and saving it unchanged', () => {
  it('leaves it on 1 January, assigned as it was', () => {
    const saved = saveUnchanged(yearly, seriesDate(yearly, TODAY));
    expect(saved.recurrence.startDate).toBe('2026-01-01');
    expect(saved.assignedUserSyncIds).toEqual(['jason']);
    expect(saved.exceptions).toEqual({});
  });

  // What the row did: saved from today, a yearly series is anchored there.
  it('from today instead, it moved the series to 16 December', () => {
    expect(saveUnchanged(yearly, TODAY).recurrence.startDate).toBe(TODAY);
  });
});
