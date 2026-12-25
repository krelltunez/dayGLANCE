import { describe, expect, it } from 'vitest';
import { missForAi, pastWeekStats } from './pastWeekStats.js';

const DATES = ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'];
const at = '2026-12-23T09:00:00.000Z';
const task = (id, date, extra = {}) => ({ id, title: id, date, startTime: '09:00', duration: 60, ...extra });
const skip = (reason) => ({ skipped: true, skip: { at, plan: { startTime: '07:00', duration: 45, isAllDay: false }, ...(reason ? { reason } : {}) } });
const run = (extra = {}) => ({ id: 'run', title: 'Run', startTime: '07:00', duration: 30, recurrence: { type: 'daily', startDate: '2026-12-22', endDate: '2026-12-23' }, ...extra });
const miss = (id, date, extra = {}) => ({ id: `missed-${id}`, taskId: id, title: id, date, startTime: '10:00', duration: 20, missed: true, missedKind: 'task', missedReason: 'no time', ...extra });
const week = (input) => pastWeekStats({ dates: DATES, todayStr: '2026-12-24', nowMinutes: 600, ...input });

describe('pastWeekStats', () => {
  it('counts tasks and occurrences, never events, other weeks, or what of today has not started', () => {
    const s = week({
      tasks: [
        task('done', '2026-12-20', { completed: true, focusMinutes: 25 }), task('open', '2026-12-21'), task('event', '2026-12-21', { imported: true }),
        task('before', '2026-12-17'), task('later', '2026-12-24', { startTime: '11:00' }), task('allday', '2026-12-24', { startTime: null, isAllDay: true, duration: 0 }),
      ],
      recurringTasks: [run({ completedDates: ['2026-12-22'] })],
      unscheduledTasks: [{ completed: true, completedAt: '2026-12-24T09:00:00', focusMinutes: 10 }],
    });
    expect(s).toMatchObject({
      scheduled: 5, completed: 2, completionRate: 40, recurringScheduled: 2, recurringCompleted: 1,
      timeSpent: 90, timePlanned: 180, focusMinutes: 35, bestDay: '2026-12-20', bestDayCount: 1, missed: [], offDay: [],
    });
    expect(s.incomplete.map((t) => t.title)).toEqual(['open', 'Run', 'allday']);
  });

  // MUTATION: leave out either kind and the rate rises when a miss is logged.
  it('logging a miss never changes the rate, the count or the time planned', () => {
    const before = week({ tasks: [task('done', '2026-12-22', { completed: true }), task('bank', '2026-12-22', { startTime: '10:00', duration: 20 })], recurringTasks: [run()] });
    const after = week({
      tasks: [task('done', '2026-12-22', { completed: true })],
      recurringTasks: [run({ exceptions: { '2026-12-23': { ...skip('overslept'), skip: { ...skip().skip, plan: { startTime: '07:00', duration: 30, isAllDay: false }, reason: 'overslept' } } } })],
      missedOneOffs: [miss('bank', '2026-12-22')],
    });
    for (const key of ['scheduled', 'completed', 'completionRate', 'timePlanned', 'timeSpent', 'recurringScheduled']) expect(after[key], key).toBe(before[key]);
    // Told apart from what is still open, by day, with the reasons.
    expect(before.incomplete).toHaveLength(3);
    expect(after.incomplete.map((t) => [t.title, t.date])).toEqual([['Run', '2026-12-22']]);
    expect(after.missed.map((t) => [t.title, t.date, t.missedReason])).toEqual([['bank', '2026-12-22', 'no time'], ['Run', '2026-12-23', 'overslept']]);
    expect(after.offDay.map((t) => t.title)).toEqual(['bank', 'Run']);
  });

  it('a skip completed after all is done, and one worked on is incomplete: neither is missed', () => {
    const skipped = run({ exceptions: { '2026-12-22': skip(), '2026-12-23': skip() }, completedDates: ['2026-12-22'] });
    const work = { id: 'do', taskId: 'run', source: 'manual', planSnapshot: { date: '2026-12-23' } };
    const s = week({ recurringTasks: [skipped], joboRecords: [work] });
    expect(s).toMatchObject({ scheduled: 2, completed: 1, timeSpent: 45, timePlanned: 90, bestDay: '2026-12-22', missed: [] });
    expect(s.incomplete.map((t) => t.date)).toEqual(['2026-12-23']);
  });

  it('an Inbox task missed on its deadline day is listed and not counted', () => {
    const s = week({ tasks: [task('done', '2026-12-20', { completed: true })], missedOneOffs: [miss('form', '2026-12-21', { fromInbox: true, isAllDay: true, startTime: null })] });
    expect(s).toMatchObject({ scheduled: 1, completionRate: 100, offDay: [] });
    expect(s.missed.map((t) => t.title)).toEqual(['form']);
  });

  it('counts a missed task under its tags', () => {
    const s = week({ tasks: [task('a #work', '2026-12-20', { completed: true })], missedOneOffs: [miss('b #work', '2026-12-21')] });
    expect(s.tagBreakdown).toEqual([{ tag: 'work', total: 2, completed: 1 }]);
  });

  it('missForAi says what, when and why on one line, with no time for an all-day one', () => {
    expect(missForAi(miss('x', '2026-12-21', { missedReason: ' too\n late ' }), 'X')).toEqual({ title: 'X', date: '2026-12-21', time: '10:00', recurring: false, reason: 'too late' });
    expect(missForAi(miss('x', '2026-12-21', { isAllDay: true, missedKind: 'occurrence', missedReason: undefined }), 'X')).toMatchObject({ time: null, recurring: true, reason: '' });
  });
});
