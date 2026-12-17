import { describe, it, expect } from 'vitest';
import { instanceEditChanges, applyRecurringInstanceEdit, seriesMoveRecurrence, applyRecurringSeriesMove } from './recurringInstanceEdit.js';
import { recurringTaskInstance } from './expandRecurringTasks.js';
import { getOccurrencesInRange } from './recurrenceEngine.js';

const DATE = '2026-10-14';
const NOW = '2026-10-11T12:00:00.000Z';

const template = (over = {}) => ({
  id: 't1',
  title: 'Standup',
  startTime: '09:00',
  duration: 15,
  isAllDay: false,
  color: 'bg-blue-500',
  recurrence: { type: 'daily', startDate: '2026-10-01' },
  completedDates: [],
  exceptions: {},
  ...over,
});

// The editor's save, as App.jsx normalizes it: the occurrence as shown, plus overrides.
const editOf = (tmpl, over = {}) => {
  const { title, startTime, duration, isAllDay, color, assignedUserSyncIds } = recurringTaskInstance(tmpl, DATE);
  return { title, startTime, duration, isAllDay, color, assignedUserSyncIds, ...over };
};

const save = (tmpl, edit, scope) => applyRecurringInstanceEdit(tmpl, {
  dateStr: DATE, edit, scope, projectId: tmpl.projectId, recurrence: tmpl.recurrence, now: NOW,
});

describe('instanceEditChanges', () => {
  it('reports nothing when the occurrence is saved unchanged', () => {
    const tmpl = template({ exceptions: { [DATE]: { startTime: '10:00' } } });
    expect(instanceEditChanges(tmpl, DATE, editOf(tmpl)).any).toBe(false);
  });

  it('reports only the changed fields', () => {
    const tmpl = template();
    const changes = instanceEditChanges(tmpl, DATE, editOf(tmpl, { color: 'bg-red-500' }));
    expect(changes.fields).toEqual({ color: 'bg-red-500' });
    expect(changes.assignmentChanged).toBe(false);
    expect(changes.any).toBe(true);
  });

  it('does not read the editor default colour as a change for a series with none', () => {
    const tmpl = template({ color: undefined });
    const edit = editOf(tmpl, { color: 'bg-blue-500' });
    expect(instanceEditChanges(tmpl, DATE, edit, { defaultColor: 'bg-blue-500' }).any).toBe(false);
  });

  it('ignores the start time of an occurrence that stays all-day', () => {
    const tmpl = template({ isAllDay: true, startTime: '09:00' });
    expect(instanceEditChanges(tmpl, DATE, editOf(tmpl, { startTime: '00:00' })).any).toBe(false);
  });

  it('compares assignment as a set', () => {
    const tmpl = template({ assignedUserSyncIds: ['a', 'b'] });
    expect(instanceEditChanges(tmpl, DATE, editOf(tmpl, { assignedUserSyncIds: ['b', 'a'] })).any).toBe(false);
    expect(instanceEditChanges(tmpl, DATE, editOf(tmpl, { assignedUserSyncIds: ['a'] })).assignmentChanged).toBe(true);
  });
});

describe('applyRecurringInstanceEdit', () => {
  it("'this' writes the change to that date's exception only", () => {
    const tmpl = template();
    const next = save(tmpl, editOf(tmpl, { color: 'bg-red-500' }), 'this');
    expect(next.color).toBe('bg-blue-500');
    expect(next.exceptions[DATE]).toEqual({ color: 'bg-red-500' });
    expect(recurringTaskInstance(next, DATE).color).toBe('bg-red-500');
    expect(recurringTaskInstance(next, '2026-10-15').color).toBe('bg-blue-500');
    expect(next.lastModified).toBe(NOW);
  });

  it("'all' writes the change to the series, and every occurrence shows it (#2042)", () => {
    const tmpl = template({ exceptions: { '2026-10-20': { color: 'bg-green-500' } } });
    const next = save(tmpl, editOf(tmpl, { color: 'bg-red-500', title: 'Daily sync' }), 'all');
    expect(next.color).toBe('bg-red-500');
    expect(next.title).toBe('Daily sync');
    for (const d of [DATE, '2026-10-15', '2026-10-20']) {
      expect(recurringTaskInstance(next, d)).toMatchObject({ color: 'bg-red-500', title: 'Daily sync' });
    }
  });

  it("'all' leaves fields it did not change on other occurrences' exceptions", () => {
    const tmpl = template({ exceptions: { '2026-10-20': { startTime: '11:00', color: 'bg-green-500' } } });
    const next = save(tmpl, editOf(tmpl, { color: 'bg-red-500' }), 'all');
    expect(next.exceptions['2026-10-20']).toEqual({ startTime: '11:00' });
    expect(recurringTaskInstance(next, '2026-10-20').startTime).toBe('11:00');
  });

  it("'all' keeps an exception's key when clearing empties it", () => {
    const tmpl = template({ exceptions: { '2026-10-20': { color: 'bg-green-500' } } });
    const next = save(tmpl, editOf(tmpl, { color: 'bg-red-500' }), 'all');
    expect(Object.hasOwn(next.exceptions, '2026-10-20')).toBe(true);
    expect(next.exceptions['2026-10-20']).toEqual({});
  });

  it("'all' does not touch deletion and skip markers", () => {
    const tmpl = template({ exceptions: { '2026-10-20': { deleted: true }, '2026-10-21': { skipped: true, title: 'x' } } });
    const next = save(tmpl, editOf(tmpl, { title: 'Daily sync' }), 'all');
    expect(next.exceptions['2026-10-20']).toEqual({ deleted: true });
    expect(next.exceptions['2026-10-21']).toEqual({ skipped: true });
  });

  it("'all' from an occurrence that was moved applies the edited time to the series", () => {
    const tmpl = template({ exceptions: { [DATE]: { startTime: '10:00' } } });
    const next = save(tmpl, editOf(tmpl, { startTime: '08:30' }), 'all');
    expect(next.startTime).toBe('08:30');
    expect(next.exceptions[DATE]).toEqual({});
  });

  it("'all' from a moved occurrence keeps its own time when only the colour changed", () => {
    const tmpl = template({ exceptions: { [DATE]: { startTime: '10:00' } } });
    const next = save(tmpl, editOf(tmpl, { color: 'bg-red-500' }), 'all');
    expect(next.startTime).toBe('09:00');
    expect(next.exceptions[DATE]).toEqual({ startTime: '10:00' });
  });

  it('assignment follows the scope', () => {
    const tmpl = template({ assignedUserSyncIds: ['a'], exceptions: { '2026-10-20': { assignedUserSyncIds: ['c'] } } });
    const one = save(tmpl, editOf(tmpl, { assignedUserSyncIds: ['b'] }), 'this');
    expect(one.assignedUserSyncIds).toEqual(['a']);
    expect(one.exceptions[DATE]).toEqual({ assignedUserSyncIds: ['b'] });

    const all = save(tmpl, editOf(tmpl, { assignedUserSyncIds: ['b'] }), 'all');
    expect(all.assignedUserSyncIds).toEqual(['b']);
    expect(all.exceptions['2026-10-20']).toEqual({});
  });

  it('writes no exception when nothing scoped changed', () => {
    const tmpl = template();
    const next = save(tmpl, editOf(tmpl), 'this');
    expect(next.exceptions).toEqual({});
  });

  it('project and recurrence are series-level whatever the scope', () => {
    const tmpl = template();
    const next = applyRecurringInstanceEdit(tmpl, {
      dateStr: DATE, edit: editOf(tmpl), scope: 'this', projectId: 'p1',
      recurrence: { type: 'weekly', days: [1] }, now: NOW,
    });
    expect(next.projectId).toBe('p1');
    expect(next.recurrence).toEqual({ type: 'weekly', days: [1], startDate: '2026-10-01' });
  });

  it('a template with no start takes the edited date, never the 1st of its month', () => {
    const tmpl = template({ recurrence: { type: 'daily' } });
    const next = save(tmpl, editOf(tmpl), 'this');
    expect(next.recurrence.startDate).toBe(DATE);
  });

  // Yearly and biweekly take part of their pattern from startDate, so a
  // pattern change made here anchors on the edited occurrence (Wed Oct 14).
  const changePattern = (tmpl, recurrence) => applyRecurringInstanceEdit(tmpl, {
    dateStr: DATE, edit: editOf(tmpl), scope: 'this', projectId: tmpl.projectId, recurrence, now: NOW,
  });

  it('changing to yearly recurs on the edited date, not on the start date', () => {
    const next = changePattern(template(), { type: 'yearly' });
    expect(getOccurrencesInRange(next, '2026-01-01', '2027-12-31')).toEqual([DATE, '2027-10-14']);
  });

  it('changing to biweekly keeps the edited occurrence when the start week is off phase', () => {
    const tmpl = template({ recurrence: { type: 'daily', startDate: '2026-10-08' } });
    const next = changePattern(tmpl, { type: 'biweekly', daysOfWeek: [3] });
    expect(getOccurrencesInRange(next, '2026-10-01', '2026-11-30')).toEqual([DATE, '2026-10-28', '2026-11-11', '2026-11-25']);
  });

  it('an ordinary save of a biweekly occurrence leaves the start alone', () => {
    const tmpl = template({ recurrence: { type: 'biweekly', daysOfWeek: [3], startDate: '2026-09-30' } });
    expect(save(tmpl, editOf(tmpl, { title: 'Retro' }), 'this').recurrence.startDate).toBe('2026-09-30');
  });

  it('an ordinary save of a 29 February series\' 1 March occurrence keeps it on its leap day', () => {
    // The engine shows a 29 February yearly series on 1 March in other years.
    const tmpl = template({ recurrence: { type: 'yearly', startDate: '2024-02-29' } });
    const dateStr = '2025-03-01';
    expect(getOccurrencesInRange(tmpl, '2025-01-01', '2025-12-31')).toEqual([dateStr]);
    const { title, startTime, duration, isAllDay, color } = recurringTaskInstance(tmpl, dateStr);
    const next = applyRecurringInstanceEdit(tmpl, {
      dateStr, edit: { title, startTime: '10:00', duration, isAllDay, color }, scope: 'this',
      projectId: tmpl.projectId, recurrence: tmpl.recurrence, now: NOW,
    });
    expect(next.recurrence.startDate).toBe('2024-02-29');
    expect(getOccurrencesInRange(next, '2024-01-01', '2024-12-31')).toEqual(['2024-02-29']);
  });
});

// "All occurrences" on a changed date: the series moves with the occurrence.
describe('seriesMoveRecurrence and applyRecurringSeriesMove', () => {
  const yearly = {
    id: 'y', title: 'Update the spreadsheet', isAllDay: true, startTime: '00:00', duration: 60, color: 'bg-pink-500',
    recurrence: { type: 'yearly', startDate: '2026-01-01' }, completedDates: ['2026-01-01'], exceptions: {},
    projectId: 'p', assignedUserSyncIds: ['jason'],
  };
  const edit = { title: 'Update the spreadsheet', startTime: '00:00', duration: 60, isAllDay: true, color: 'bg-pink-500', assignedUserSyncIds: ['jason'] };

  it('moves the pattern with the occurrence', () => {
    const rec = seriesMoveRecurrence(yearly, { fromDate: '2027-01-01', toDate: '2027-02-01', recurrence: { ...yearly.recurrence } });
    expect(rec).toEqual({ type: 'yearly', startDate: '2026-02-01' });
  });

  // MUTATION: always move the old pattern (drop the picked branch) and this fails.
  it('places a pattern picked in the same save on the new date', () => {
    const picked = { type: 'monthly', monthDay: 3, monthWeekday: null, startDate: '2026-01-01' };
    const rec = seriesMoveRecurrence(yearly, { fromDate: '2027-01-01', toDate: '2027-02-03', recurrence: picked });
    expect(rec).toMatchObject({ type: 'monthly', monthDay: 3 });
    expect(getOccurrencesInRange({ recurrence: rec }, '2027-02-01', '2027-03-31')).toEqual(['2027-02-03', '2027-03-03']);
  });

  // The picked pattern is the user's: it is placed on the new date, never
  // moved again. On the 10th of each month, it does not fall on the 3rd, so
  // there is no series move to offer (moving it would have made it the 3rd).
  it('does not move a picked pattern again', () => {
    const picked = { type: 'monthly', monthDay: 10, monthWeekday: null, startDate: '2026-01-01' };
    expect(seriesMoveRecurrence(yearly, { fromDate: '2027-01-01', toDate: '2027-02-03', recurrence: picked })).toBeNull();
  });

  it('keeps the editor\'s end conditions', () => {
    const rec = seriesMoveRecurrence(yearly, { fromDate: '2027-01-01', toDate: '2027-02-01', recurrence: { ...yearly.recurrence, maxOccurrences: 5 } });
    expect(rec.maxOccurrences).toBe(5);
  });

  // MUTATION: drop the landing check and these fail.
  it('offers no move the series could not make', () => {
    const args = { fromDate: '2027-01-01', toDate: '2027-02-01' };
    // Daily: its date cannot be changed.
    expect(seriesMoveRecurrence({ ...yearly, recurrence: { type: 'daily', startDate: '2026-01-01' } }, args)).toBeNull();
    // Past the series' end.
    expect(seriesMoveRecurrence({ ...yearly, recurrence: { type: 'yearly', startDate: '2026-01-01', endDate: '2027-01-15' } }, args)).toBeNull();
    // A date the series skips.
    expect(seriesMoveRecurrence({ ...yearly, exceptions: { '2027-02-01': { skipped: true } } }, args)).toBeNull();
    // The same date.
    expect(seriesMoveRecurrence(yearly, { fromDate: '2027-01-01', toDate: '2027-01-01' })).toBeNull();
  });

  it('writes the move and the edit\'s other changes to the whole series, and leaves history alone', () => {
    const recurrence = seriesMoveRecurrence(yearly, { fromDate: '2027-01-01', toDate: '2027-02-01' });
    const next = applyRecurringSeriesMove({ ...yearly, exceptions: { '2026-06-01': { title: 'Old' } } }, {
      fromDate: '2027-01-01', recurrence, edit: { ...edit, title: 'Update the planner' }, projectId: 'p', now: NOW, defaultColor: 'bg-blue-500',
    });
    expect(next.recurrence).toEqual({ type: 'yearly', startDate: '2026-02-01' });
    expect(next.title).toBe('Update the planner');
    expect(next.exceptions['2026-06-01']).toEqual({});
    expect(next.completedDates).toEqual(['2026-01-01']);
    expect(next.assignedUserSyncIds).toEqual(['jason']);
    expect(next.projectId).toBe('p');
    expect(next.lastModified).toBe(NOW);
  });
});
