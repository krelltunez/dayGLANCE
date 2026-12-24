import { describe, it, expect } from 'vitest';
import {
  normalizeProjectRecurrence, projectRecurrenceOf, followsCadence, firstCadenceDate,
  seriesRecurrenceFor, repeatingProjectSeries, retimedProjectSeries,
} from './repeatingProject.js';
import { getOccurrencesInRange } from './recurrenceEngine.js';
import { draftWithProjectDefaults } from './projectTaskDefaults.js';

// 2026-12-16 is a Wednesday, 12-18 a Friday, 12-04 a Friday two weeks before.
const TODAY = '2026-12-16';
const NOW = '2026-12-16T09:00:00.000Z';
const weeklyFri = { type: 'weekly', daysOfWeek: [5], startDate: '2026-12-04' };
const project = (recurrence, extra = {}) => ({ id: 'p1', title: 'Weekly review', recurrence, ...extra });

describe('normalizeProjectRecurrence', () => {
  it('keeps a cadence and drops what is not one', () => {
    expect(normalizeProjectRecurrence({ type: 'weekly', daysOfWeek: [5, 1, 5, 9], startDate: '2026-12-04', endDate: 'x' }))
      .toEqual({ type: 'weekly', daysOfWeek: [1, 5], startDate: '2026-12-04' });
    expect(normalizeProjectRecurrence({ type: 'monthly', monthDay: 5, monthWeekday: null }))
      .toEqual({ type: 'monthly', monthDay: 5 });
    expect(normalizeProjectRecurrence({ type: 'hourly' })).toBeUndefined();
    expect(normalizeProjectRecurrence(null)).toBeUndefined();
    expect(projectRecurrenceOf({ title: 'one-off' })).toBeNull();
  });
});

describe('firstCadenceDate', () => {
  it('is the first day the cadence produces on or after the date', () => {
    expect(firstCadenceDate(weeklyFri, TODAY)).toBe('2026-12-18');
    expect(firstCadenceDate({ type: 'daily', startDate: '2026-12-01' }, TODAY)).toBe(TODAY);
  });

  it('keeps an every-2-weeks project in its own phase', () => {
    // From 12-04, the Fridays are 12-04, 12-18, 01-01: 12-18 from a Wednesday.
    expect(firstCadenceDate({ ...weeklyFri, type: 'biweekly' }, TODAY)).toBe('2026-12-18');
    // From 12-11 they are 12-11, 12-25: the 18th is off phase.
    expect(firstCadenceDate({ type: 'biweekly', daysOfWeek: [5], startDate: '2026-12-11' }, TODAY)).toBe('2026-12-25');
  });

  it('starts a cadence anchored in the future on its anchor', () => {
    expect(firstCadenceDate({ type: 'daily', startDate: '2027-01-04' }, TODAY)).toBe('2027-01-04');
  });
});

describe('repeatingProjectSeries', () => {
  const fields = { title: 'Inbox zero #review', color: 'bg-blue-500', duration: 20, notes: '', subtasks: [], completed: false, priority: 0, projectOrder: -10 };

  it('makes an all-day series on the project cadence, from its first day', () => {
    const series = repeatingProjectSeries(project(weeklyFri), fields, { todayStr: TODAY, newId: () => 's1', now: NOW });
    expect(series).toEqual({
      id: 's1', title: 'Inbox zero #review', color: 'bg-blue-500', duration: 20, notes: '', subtasks: [],
      startTime: '00:00', isAllDay: true,
      recurrence: { type: 'weekly', daysOfWeek: [5], startDate: '2026-12-18' },
      completedDates: [], exceptions: {}, projectId: 'p1', lastModified: NOW,
    });
    // Its first occurrence is the project's next Friday, nothing before it.
    expect(getOccurrencesInRange(series, '2026-12-01', '2026-12-31')).toEqual(['2026-12-18', '2026-12-25']);
  });

  it('is null for a project that does not repeat', () => {
    expect(repeatingProjectSeries(project(undefined), fields, { todayStr: TODAY })).toBeNull();
  });
});

describe('followsCadence', () => {
  // A cadence carries no spacing, so a spaced series is the user's own.
  // MUTATION: leave the spacing out of patternKey and a cadence change
  // rewrites a quarterly series as a monthly one.
  it('a series every N periods is never on the cadence', () => {
    const monthly = { type: 'monthly', monthDay: 5, startDate: '2026-12-05' };
    expect(followsCadence({ type: 'monthly', monthDay: 5, startDate: '2026-12-05' }, monthly)).toBe(true);
    expect(followsCadence({ type: 'monthly', interval: 3, monthDay: 5, startDate: '2026-12-05' }, monthly)).toBe(false);
  });

  it('matches the same days, and for every 2 weeks the same phase', () => {
    expect(followsCadence({ type: 'weekly', daysOfWeek: [5], startDate: '2026-12-18' }, weeklyFri)).toBe(true);
    expect(followsCadence({ type: 'weekly', daysOfWeek: [1], startDate: '2026-12-14' }, weeklyFri)).toBe(false);
    expect(followsCadence({ type: 'daily', startDate: '2026-12-18' }, weeklyFri)).toBe(false);
    const biweekly = { ...weeklyFri, type: 'biweekly' };
    expect(followsCadence({ type: 'biweekly', daysOfWeek: [5], startDate: '2026-12-18' }, biweekly)).toBe(true);
    expect(followsCadence({ type: 'biweekly', daysOfWeek: [5], startDate: '2026-12-11' }, biweekly)).toBe(false);
  });

  it('reads the phase of a series that started before the project first day', () => {
    const later = { type: 'biweekly', daysOfWeek: [5], startDate: '2026-12-18' };
    expect(followsCadence({ type: 'biweekly', daysOfWeek: [5], startDate: '2026-12-04' }, later)).toBe(true);
    expect(followsCadence({ type: 'biweekly', daysOfWeek: [5], startDate: '2026-12-11' }, later)).toBe(false);
  });
});

describe('retimedProjectSeries', () => {
  const follows = { id: 's1', projectId: 'p1', recurrence: { type: 'weekly', daysOfWeek: [5], startDate: '2026-12-04', maxOccurrences: 20 }, completedDates: ['2026-12-04', '2026-12-11'] };
  const own = { id: 's2', projectId: 'p1', recurrence: { type: 'daily', startDate: '2026-12-04' } };
  const other = { id: 's3', projectId: 'p2', recurrence: { type: 'weekly', daysOfWeek: [5], startDate: '2026-12-04' } };
  const archived = { ...follows, id: 's4', archived: true };
  const list = [follows, own, other, archived];
  const toMonday = { type: 'weekly', daysOfWeek: [1], startDate: '2026-12-14' };

  it('moves the series that follow the cadence, and only those', () => {
    const out = retimedProjectSeries(list, 'p1', weeklyFri, toMonday, { todayStr: TODAY, now: NOW });
    expect(out[0]).toEqual({
      ...follows,
      // The start never moves earlier, and the series keeps its own end.
      recurrence: { type: 'weekly', daysOfWeek: [1], maxOccurrences: 20, startDate: '2026-12-04' },
      lastModified: NOW,
    });
    expect(out[1]).toBe(own);
    expect(out[2]).toBe(other);
    expect(out[3]).toBe(archived);
  });

  it('moves an every-2-weeks series into the new phase', () => {
    const series = { id: 's1', projectId: 'p1', recurrence: { type: 'biweekly', daysOfWeek: [5], startDate: '2026-12-04' } };
    const next = { type: 'biweekly', daysOfWeek: [5], startDate: '2026-12-11' };
    const [moved] = retimedProjectSeries([series], 'p1', { ...weeklyFri, type: 'biweekly' }, next, { todayStr: TODAY, now: NOW });
    expect(getOccurrencesInRange(moved, TODAY, '2027-01-10')).toEqual(['2026-12-25', '2027-01-08']);
  });

  it('moves nothing when repeat is turned on or off, or the cadence is the same', () => {
    expect(retimedProjectSeries(list, 'p1', weeklyFri, undefined, { todayStr: TODAY })).toBe(list);
    expect(retimedProjectSeries(list, 'p1', undefined, toMonday, { todayStr: TODAY })).toBe(list);
    expect(retimedProjectSeries(list, 'p1', weeklyFri, { ...weeklyFri }, { todayStr: TODAY })).toBe(list);
  });
});

describe('the task form takes the cadence (draftWithProjectDefaults)', () => {
  const plain = { id: 'p0' };
  const draft = { title: 'Inbox zero', duration: 30, recurrence: null, isAllDay: false, keepUnscheduled: true };

  it('makes the draft an all-day series from the cadence first day', () => {
    const out = draftWithProjectDefaults(draft, null, project(weeklyFri), { dateStr: TODAY });
    expect(out).toMatchObject({ recurrence: { type: 'weekly', daysOfWeek: [5] }, isAllDay: true, keepUnscheduled: false, date: '2026-12-18' });
    expect(out.recurrence.startDate).toBeUndefined();
  });

  it('takes it back when the draft leaves the project, and follows the next one', () => {
    const inProject = draftWithProjectDefaults(draft, null, project(weeklyFri), { dateStr: TODAY });
    expect(draftWithProjectDefaults(inProject, project(weeklyFri), plain, { dateStr: TODAY }))
      .toMatchObject({ recurrence: null, isAllDay: false });
    const daily = project({ type: 'daily', startDate: '2026-12-01' }, { id: 'p2' });
    expect(draftWithProjectDefaults(inProject, project(weeklyFri), daily, { dateStr: TODAY }).recurrence).toEqual({ type: 'daily' });
  });

  it('leaves a Repeat the user chose', () => {
    const mine = { ...draft, recurrence: { type: 'daily' } };
    expect(draftWithProjectDefaults(mine, null, project(weeklyFri), { dateStr: TODAY }).recurrence).toEqual({ type: 'daily' });
    expect(draftWithProjectDefaults(draft, null, plain, { dateStr: TODAY })).toEqual(draft);
  });
});

describe('seriesRecurrenceFor', () => {
  it('carries no anchor of the project into the series beyond its first day', () => {
    expect(seriesRecurrenceFor(project({ type: 'yearly', startDate: '2026-03-01' }), TODAY))
      .toEqual({ type: 'yearly', startDate: '2027-03-01' });
  });
});
