import { describe, expect, it } from 'vitest';
import { summarizeJoboDayModel } from './dayStats.js';
import { daySkips, missedOneOffRows, missedRowsReader } from './missedRows.js';
import { buildJoboDayModel } from './viewModel.js';
import { skipOccurrence } from './skipOccurrence.js';

const DAY = '2026-12-08';
const AT = '2026-12-10T09:00:00.000Z';
const cutoff = '2025-12-24';
const one = (taskId, extra = {}) => ({
  [`${taskId}|${extra.date ?? DAY}`]: {
    taskId, date: DAY, title: 'Call the bank', color: 'bg-blue-600', projectId: 'p1',
    plan: { startTime: '14:00', duration: 15, isAllDay: false }, reason: 'no time', at: AT, updatedAt: AT, ...extra,
  },
});
const series = { id: 'run', title: 'Morning run', startTime: '07:00', duration: 30, recurrence: { type: 'daily', startDate: '2026-12-01' } };
const missedRun = skipOccurrence(series, DAY, { at: '2026-12-09T08:00:00', reason: 'overslept' });
const rows = (state, date = DAY) => missedRowsReader({ cutoff, ...state })(date);

describe('missedRowsReader', () => {
  it('gives one-off misses and skipped occurrences alike, by time, under ids no task has', () => {
    const [run, call] = rows({ missedTasks: one('c1'), recurringTasks: [missedRun] });
    expect(run).toMatchObject({
      id: `missed-recurring-run-${DAY}`, title: 'Morning run', startTime: '07:00', duration: 30,
      missed: true, missedKind: 'occurrence', missedReason: 'overslept', recurringTemplateId: 'run',
    });
    expect(call).toMatchObject({
      id: `missed-c1|${DAY}`, taskId: 'c1', title: 'Call the bank', startTime: '14:00', duration: 15, isAllDay: false,
      projectId: 'p1', missed: true, missedKind: 'task', missedReason: 'no time', missedAt: AT,
    });
    expect(rows({ missedTasks: one('c1') }, '2026-12-09')).toEqual([]);
  });

  it('a skip from before reasons were kept has none, and a move is not a miss', () => {
    expect(rows({ recurringTasks: [skipOccurrence(series, DAY, { at: AT })] })[0].missedReason).toBe('');
    expect(rows({ recurringTasks: [{ ...series, exceptions: { [DAY]: { skipped: true } } }] })).toEqual([]);
  });

  it('leaves out a miss whose task is in either list again, however old that copy is', () => {
    const back = [{ id: 'c1', lastModified: '2026-01-01T00:00:00.000Z' }];
    expect(rows({ missedTasks: one('c1'), tasks: back })).toEqual([]);
    expect(rows({ missedTasks: one('c1'), unscheduledTasks: back })).toEqual([]);
    // Ids that were numbers name the same task.
    expect(rows({ missedTasks: one('17'), tasks: [{ id: 17 }] })).toEqual([]);
  });

  it('leaves out a removed miss, an occurrence done or worked on after all, and what is past the window', () => {
    expect(rows({ missedTasks: one('c1', { deleted: true }) })).toEqual([]);
    expect(rows({ recurringTasks: [{ ...missedRun, completedDates: [DAY] }] })).toEqual([]);
    const work = { id: 'd', taskId: 'run', source: 'manual', planSnapshot: { date: DAY } };
    expect(rows({ recurringTasks: [missedRun], joboRecords: [work] })).toEqual([]);
    expect(rows({ missedTasks: one('c1'), recurringTasks: [missedRun], cutoff: '2026-12-09' })).toEqual([]);
  });

  it('leaves out another member\'s', () => {
    const isVisibleForUser = (row) => !row.assignedUserSyncIds?.includes('them');
    const theirs = { ...missedRun, assignedUserSyncIds: ['them'] };
    expect(rows({ missedTasks: one('c1', { assignedUserSyncIds: ['them'] }), recurringTasks: [theirs], isVisibleForUser })).toEqual([]);
  });

  it('puts all-day misses first, an Inbox task on its deadline day among them, with no time', () => {
    const plan = { startTime: null, duration: 30, isAllDay: true };
    const [first] = rows({ missedTasks: { ...one('c1'), ...one('i1', { title: 'Tax', plan, fromInbox: true }) } });
    expect(first).toMatchObject({ title: 'Tax', isAllDay: true, startTime: null, fromInbox: true });
  });
});

describe('the one-off half, for the figures', () => {
  it('is the reader\'s own rows over every day, without the occurrences', () => {
    const state = { cutoff, missedTasks: { ...one('late', { date: '2026-12-09' }), ...one('c1') }, recurringTasks: [missedRun] };
    expect(missedOneOffRows(state).map((row) => row.taskId)).toEqual(['c1', 'late']);
    expect(missedOneOffRows(state)[0]).toEqual(rows(state).find((row) => row.missedKind === 'task'));
    expect(missedOneOffRows({ ...state, tasks: [{ id: 'c1' }] }).map((row) => row.taskId)).toEqual(['late']);
    expect(missedOneOffRows({ ...state, isVisibleForUser: () => false })).toEqual([]);
  });

  it('daySkips lists both by time, and the day counts both as planned and not done', () => {
    const oneOffs = missedOneOffRows({ cutoff, missedTasks: { ...one('c1'), ...one('other', { date: '2026-12-09' }) } });
    const skips = daySkips([missedRun], DAY, { oneOffs });
    expect(skips.map((row) => [row.title, row.skipState, row.skipReason, row.missedKind])).toEqual([
      ['Morning run', 'skipped', 'overslept', undefined], ['Call the bank', 'skipped', 'no time', 'task'],
    ]);
    const model = buildJoboDayModel({ date: DAY, tasks: [], taskLookup: [], recurringTasks: [], records: [] });
    expect(summarizeJoboDayModel(model, { skips }).native).toEqual({ completed: 0, total: 2, plannedMinutes: 45, skipped: 2 });
  });
});
