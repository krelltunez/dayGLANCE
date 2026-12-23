import { describe, it, expect } from 'vitest';
import { buildFan, NO_WISH } from './aspireFan.js';
import { fanRangeDates, fanTime, threadWidth, THREAD } from './aspireTime.js';
import { buildPastDayIndex } from '../jobo/pastDay.js';
import { createDoRecord } from '../jobo/core.js';

const TODAY = '2026-12-23';
const AT = '2026-12-01T00:00:00.000Z';
const wishes = [{ id: 'w1', text: 'Write' }, { id: 'w2', text: 'Walk' }];
const goals = [
  { id: 'book', title: 'Book', status: 'active', wishId: 'w1', targetDate: '2027-06-01' },
  { id: 'walk', title: 'Walk', status: 'active', wishId: 'w2', targetDate: '2027-06-01' },
  { id: 'loose', title: 'Loose', status: 'active' },
  { id: 'old', title: 'Old', status: 'archived', wishId: 'w1' },
];
const projects = [
  { id: 'draft', goalId: 'book', status: 'active' },
  { id: 'edit', goalId: 'book', status: 'active' },
  { id: 'train', goalId: 'walk', status: 'active' },
  { id: 'misc', goalId: 'loose', status: 'active' },
  { id: 'alone', status: 'active' },
  { id: 'shelved', goalId: 'old', status: 'active' },
];
const task = (id, projectId, extra = {}) => ({ id, title: id, projectId, date: '2026-12-20', startTime: '09:00', duration: 60, ...extra });
const tasks = [
  task('t-draft', 'draft'), task('t-edit', 'edit'), task('t-train', 'train'), task('t-misc', 'misc'),
  task('t-alone', 'alone'), task('t-none', undefined), task('t-shelved', 'shelved'), task('t-theirs', 'draft', { theirs: true }),
];
let n = 0;
const rec = (taskId, date, startTime, endTime, extra = {}) => createDoRecord({
  id: `do:${taskId}:${n++}`, taskId, timing: 'timed', date, startTime, endDate: extra.endDate || date, endTime,
  title: String(taskId), planSnapshot: null, source: 'manual', progress: 'completed',
  createdAt: AT, updatedAt: AT, observedAt: AT, deleted: false, ...extra,
});
const fan = buildFan({ wishes, goals, projects, todayStr: TODAY });
const time = (records, range = { from: '2026-11-26', to: TODAY }, isVisibleForUser) => fanTime({
  index: buildPastDayIndex({ records, taskLookup: tasks }), fan, ...range, isVisibleForUser,
});

describe('fanRangeDates', () => {
  it('is the last 28 days, today inside, or this calendar year so far', () => {
    expect(fanRangeDates('weeks4', TODAY)).toEqual({ from: '2026-11-26', to: TODAY });
    expect(fanRangeDates('year', TODAY)).toEqual({ from: '2026-01-01', to: TODAY });
    expect(fanRangeDates('weeks4', '2027-01-10')).toEqual({ from: '2026-12-14', to: '2027-01-10' });
  });
});

describe('fanTime', () => {
  it('has no figures with no ledger, which is not zero', () => {
    expect(fanTime({ index: null, fan, from: '2026-11-26', to: TODAY })).toBeNull();
  });

  it('sums a project\'s minutes up to its goal and that goal\'s wish', () => {
    const t = time([
      rec('t-draft', '2026-12-20', '09:00', '10:30'),
      rec('t-draft', '2026-12-21', '09:00', '09:30'),
      rec('t-edit', '2026-12-21', '14:00', '15:00'),
      rec('t-train', '2026-12-22', '07:00', '07:45'),
      rec('t-misc', '2026-12-22', '10:00', '10:20'),
    ]);
    expect(t.projects).toEqual({ draft: 120, edit: 60, train: 45, misc: 20 });
    expect(t.goals).toEqual({ book: 180, walk: 45, loose: 20 });
    expect(t.wishes).toEqual({ w1: 180, w2: 45, [NO_WISH]: 20 });
    expect(t.outside).toBe(0);
    expect(t.total).toBe(245);
    expect(t.max).toBe(180);
  });

  // MUTATION: share unattributed time among the goals, or drop it, and the
  // total no longer says what was recorded.
  it('counts time on no drawn goal as outside, never shared out', () => {
    const t = time([
      rec('t-draft', '2026-12-20', '09:00', '10:00'),
      rec('t-alone', '2026-12-20', '11:00', '11:30'),    // a project with no goal
      rec('t-none', '2026-12-20', '12:00', '12:10'),     // a task with no project
      rec('t-shelved', '2026-12-20', '13:00', '13:20'),  // an archived goal's project
      rec('t-gone', '2026-12-20', '14:00', '14:05'),     // a task that no longer exists
      rec(null, '2026-12-20', '15:00', '15:15'),         // a manual Do with no task
    ]);
    expect(t.goals).toEqual({ book: 60 });
    expect(t.outside).toBe(30 + 10 + 20 + 5 + 15);
    expect(t.total).toBe(140);
  });

  it('reads only the days in the range, an overnight record cut at midnight', () => {
    const t = time([
      rec('t-draft', '2026-11-25', '09:00', '10:00'),                              // the day before the range
      rec('t-draft', '2026-11-25', '23:30', '00:45', { endDate: '2026-11-26' }),   // 45 of its 75 minutes inside
      rec('t-draft', TODAY, '08:00', '08:30'),
    ]);
    expect(t.projects).toEqual({ draft: 75 });
  });

  it('counts only measured time: not an interval taken from the plan, not an untimed completion, not a removed record', () => {
    const t = time([
      rec('t-draft', '2026-12-20', '09:00', '10:00', { timingBasis: 'planDuration' }),
      createDoRecord({ id: 'do:u', taskId: 't-draft', timing: 'untimed', date: '2026-12-20', startTime: null, endDate: null, endTime: null, title: 'x', planSnapshot: null, source: 'completion', progress: 'completed', createdAt: AT, updatedAt: AT, observedAt: AT, deleted: false }),
      rec('t-draft', '2026-12-20', '11:00', '12:00', { deleted: true }),
      rec('t-draft', '2026-12-20', '13:00', '13:10'),
    ]);
    expect(t.projects).toEqual({ draft: 10 });
    expect(t.total).toBe(10);
  });

  it('counts overlapping records of one task once', () => {
    const t = time([
      rec('t-draft', '2026-12-20', '09:00', '11:00'),
      rec('t-draft', '2026-12-20', '09:30', '10:00', { source: 'focus' }),
      rec('t-draft', '2026-12-20', '10:30', '11:30'),
    ]);
    expect(t.projects).toEqual({ draft: 150 });
  });

  it('leaves out another member\'s task\'s time whole', () => {
    const t = time([
      rec('t-draft', '2026-12-20', '09:00', '10:00'),
      rec('t-theirs', '2026-12-20', '11:00', '12:00'),
    ], undefined, (taskRow) => !taskRow.theirs);
    expect(t.projects).toEqual({ draft: 60 });
    expect(t.total).toBe(60);
  });
});

describe('threadWidth', () => {
  it('is the plain width with no figures', () => {
    expect(threadWidth(null, 0, 'wish')).toBe(THREAD.plain);
    expect(threadWidth(undefined, 0, 'project')).toBe(THREAD.plainProject);
  });

  it('is a hairline with no time, and grows in proportion to the largest goal', () => {
    expect(threadWidth(0, 180)).toBe(THREAD.none);
    expect(threadWidth(180, 180)).toBe(THREAD.max);
    expect(threadWidth(90, 180)).toBe(8.3);
    expect(threadWidth(1, 180)).toBeGreaterThanOrEqual(THREAD.min);
    expect(threadWidth(30, 0)).toBe(THREAD.none);
  });
});
