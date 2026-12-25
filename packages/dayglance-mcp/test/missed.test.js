import { describe, expect, it } from 'vitest';
import { buildDayBlocks, buildWeek } from '../src/readModel.js';
import { buildMcpReadState } from '../src/readState.js';

// #2261: what was missed on a day, beside its blocks.
const DAY = '2026-12-16'; // a Wednesday
const AT = '2026-12-16T12:00:00.000Z';
const plan = { startTime: '14:00', duration: 20, isAllDay: false };
const row = (taskId, date = DAY, extra = {}) => ({ [`${taskId}|${date}`]: { taskId, date, title: taskId, plan, at: AT, updatedAt: AT, ...extra } });
const run = {
  id: 'run', title: 'Run', startTime: '07:00', duration: 30, recurrence: { type: 'daily', startDate: '2026-12-15' },
  exceptions: { [DAY]: { skipped: true, skip: { at: AT, plan: { startTime: '07:00', duration: 45, isAllDay: false }, reason: 'overslept' } } },
};
const state = (data = {}, opts = {}) => buildMcpReadState({ tasks: [], recurringTasks: [], unscheduledTasks: [], ...data }, { now: new Date('2026-12-16T18:00:00Z'), timeZone: 'UTC', ...opts });
const ids = (day) => day.missed.map((m) => m.task_id);

describe("a day's missed list", () => {
  it('lists one-off tasks and skipped occurrences by time, with plan and reason, and no block for either', () => {
    const day = buildDayBlocks(state({ missedTasks: row('bank'), recurringTasks: [run] }), { date: DAY });
    expect(day.missed).toEqual([
      { task_id: 'run', title: 'Run', all_day: false, start_time: '07:00', duration_minutes: 45, recurring: true, reason: 'overslept', missed_at: AT },
      { task_id: 'bank', title: 'bank', all_day: false, start_time: '14:00', duration_minutes: 20, recurring: false, reason: null, missed_at: AT },
    ]);
    expect(day.blocks).toEqual([]);
  });

  it('an all-day one has no time and no length, and a day with none has an empty list', () => {
    const s = state({ missedTasks: row('form', DAY, { plan: { startTime: null, duration: 30, isAllDay: true } }) });
    expect(buildDayBlocks(s, { date: DAY }).missed[0]).toMatchObject({ all_day: true, start_time: null, duration_minutes: null });
    expect(buildDayBlocks(s, { date: '2026-12-15' }).missed).toEqual([]);
    expect(buildDayBlocks({}, { date: DAY }).missed).toEqual([]);
  });

  it("leaves out another member's, a task that is back, an occurrence worked on since, and anything past the year", () => {
    const mine = { multiUserEnabled: true, missedTasks: { ...row('mine'), ...row('theirs', DAY, { assignedUserSyncIds: ['you'] }) } };
    expect(ids(buildDayBlocks(state(mine, { userSyncId: 'me' }), { date: DAY }))).toEqual(['mine']);
    expect(ids(buildDayBlocks(state({ missedTasks: row('back'), unscheduledTasks: [{ id: 'back' }] }), { date: DAY }))).toEqual([]);
    // Known from the ledger, with JOBO switched off as with it on.
    const joboRecords = [{ id: 'do', taskId: 'run', source: 'manual', planSnapshot: { date: DAY } }];
    expect(ids(buildDayBlocks(state({ recurringTasks: [run], joboRecords }), { date: DAY }))).toEqual([]);
    expect(ids(buildDayBlocks(state({ missedTasks: row('old', '2025-12-10') }), { date: '2025-12-10' }))).toEqual([]);
  });

  it('is on each day of the week read', () => {
    const { days } = buildWeek(state({ missedTasks: { ...row('a', '2026-12-14'), ...row('b') } }), { date: DAY });
    expect(days.filter((d) => d.missed.length).map((d) => [d.date, ids(d)])).toEqual([['2026-12-14', ['a']], [DAY, ['b']]]);
  });
});
